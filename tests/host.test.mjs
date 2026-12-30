import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  GEARS,
  normalizeGear,
  normalizeSettings,
  createSessionState,
  displayGearOf,
  effectiveWindowOf,
  autoGearForTokens,
  fitCompletionTokens,
  nextOverflowPatch,
  apply,
  isTrustedRequest,
  API_BASE,
} from '../lib/index.js';

test('normalizeGear accepts 300K/600K/1M and rejects other values', () => {
  assert.equal(normalizeGear('300K'), 300000);
  assert.equal(normalizeGear('600k'), 600000);
  assert.equal(normalizeGear('1M'), 1000000);
  assert.equal(normalizeGear(300000), 300000);
  assert.equal(normalizeGear(600000), 600000);
  assert.equal(normalizeGear(1000000), 1000000);
  assert.equal(normalizeGear('400K'), null);
  assert.equal(normalizeGear(500000), null);
  assert.deepEqual(GEARS, [300000, 600000, 1000000]);
});

test('session state defaults and effective window follow auto/manual mode cleanly', () => {
  const s = normalizeSettings({});
  const st = createSessionState(s);
  assert.equal(st.auto, true);
  assert.equal(st.gear, 300000);
  assert.equal(st.autoGear, 300000);
  assert.equal(displayGearOf(st), 300000);
  assert.equal(effectiveWindowOf(st), 300000);

  // Auto mode uses autoGear and safetyWindow, ignores manual gear.
  st.gear = 1000000;
  st.autoGear = 600000;
  assert.equal(displayGearOf(st), 600000);
  assert.equal(effectiveWindowOf(st), 600000);

  // Manual mode strictly uses manual gear and ignores Auto safetyWindow.
  st.auto = false;
  st.safetyWindow = 150000;
  assert.equal(displayGearOf(st), 1000000);
  assert.equal(effectiveWindowOf(st), 1000000);

  // Override off never touches host window.
  st.overrideEnabled = false;
  assert.equal(effectiveWindowOf(st), undefined);
});

test('Auto pressure policy has hysteresis and respects learned ceiling', () => {
  assert.equal(autoGearForTokens(50000, 300000), 300000);
  assert.equal(autoGearForTokens(180000, 300000), 600000); // upshift >170K
  assert.equal(autoGearForTokens(150000, 600000), 600000); // deadband 130K..170K no flap
  assert.equal(autoGearForTokens(120000, 600000), 300000); // downshift <130K
  assert.equal(autoGearForTokens(400000, 300000), 1000000); // big context jumps straight to 1M
  assert.equal(autoGearForTokens(300000, 1000000), 1000000); // 1M deadband 275K..350K
  assert.equal(autoGearForTokens(260000, 1000000), 600000);
});

test('overflow ladder: 1M -> 600K -> 300K -> 240K -> 192K -> 150K -> 128K, monotone ceiling', () => {
  const settings = normalizeSettings({});
  let st = { gear: 1000000, autoGear: 1000000, autoCeiling: 1000000, overrideEnabled: true, auto: true, safetyWindow: undefined };
  const seq = [];
  for (let i = 0; i < 12; i++) {
    const patch = nextOverflowPatch(st, settings);
    if (!patch) break;
    st = { ...st, ...patch };
    seq.push([effectiveWindowOf(st), displayGearOf(st)]);
  }
  assert.deepEqual(seq, [
    [600000, 600000],
    [300000, 300000],
    [240000, 300000],
    [192000, 300000],
    [150000, 300000],
    [128000, 300000],
  ]);
  assert.equal(st.autoCeiling, 300000); // never returns above 300K after 300K overflow
});

test('fitCompletionTokens never increases budget and leaves headroom', () => {
  assert.equal(fitCompletionTokens(300000, 64000, 0.25), 64000);
  assert.equal(fitCompletionTokens(300000, 128000, 0.25), 75000);
  assert.equal(fitCompletionTokens(600000, 128000, 0.25), 128000);
  assert.equal(fitCompletionTokens(300000, undefined), undefined);
  assert.equal(fitCompletionTokens(1000, 100, 0.25), 100);
});

// ---------------------------------------------------------------- helpers

function makeMockReqRes(method, url, body) {
  const payload = body !== undefined ? [Buffer.from(JSON.stringify(body))] : [];
  const req = Readable.from(payload);
  req.method = method;
  req.url = url;
  req.headers = { host: '127.0.0.1:6866', origin: 'dsh-app://app' };
  req.socket = { remoteAddress: '127.0.0.1' };

  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });
  const res = {
    statusCode: 200,
    headers: {},
    bodyText: '',
    writableEnded: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(text) {
      if (this.writableEnded) return;
      this.writableEnded = true;
      this.bodyText = text ?? '';
      resolveDone({ status: this.statusCode, body: this.bodyText ? JSON.parse(this.bodyText) : null });
    },
  };
  return { req, res, done };
}

function createHarness(opts = {}) {
  const initiatorAls = new AsyncLocalStorage();
  const effects = [];
  const listeners = new Map();
  const routes = new Map();

  const catalogWindow = opts.catalogWindow ?? 400000;
  const defaultMaxTokens = opts.defaultMaxTokens ?? 65536;

  class MockLlmRuntime {
    async _adapterPrepareCall(provider, model) {
      return Object.freeze({
        id: model,
        provider,
        context: Object.freeze({ contextWindow: catalogWindow }),
        defaultMaxTokens,
      });
    }

    async resolveModelInfo(provider, model) {
      return this._adapterPrepareCall(provider, model);
    }

    async prepareCall(config, signal, configure) {
      const { provider, model, ...controls } = config;
      const modelInfo = await this._adapterPrepareCall(provider, model);
      const proposed = configure === undefined ? config : {
        ...configure(controls, modelInfo),
        provider,
        model,
      };
      const resolvedConfig = Object.freeze({ maxTokens: defaultMaxTokens, ...proposed });
      const context = modelInfo.context;
      const resolvedModelInfo = modelInfo;
      let dispatched = false;
      return Object.freeze({
        config: resolvedConfig,
        context,
        stream: (options) => {
          if (dispatched) throw Object.assign(new Error('already dispatched'), { code: 'INVALID_PREPARED_CALL' });
          for (const k of ['provider', 'model', 'maxTokens']) {
            if (options[k] !== resolvedConfig[k]) {
              throw Object.assign(new Error('config mismatch'), { code: 'INVALID_PREPARED_CALL' });
            }
          }
          dispatched = true;
          return Promise.resolve({
            received: { ...options },
            physicalWindow: resolvedModelInfo.context.contextWindow,
          });
        },
      });
    }
  }

  const llm = new MockLlmRuntime();
  const agents = {
    currentInitiator: () => initiatorAls.getStore(),
    list: () => [],
  };

  const ctx = {
    llm,
    agents,
    tokenMeter: {
      measure(session) {
        return { totalTokens: session.fakeTokens ?? 0 };
      },
    },
    logger: { info() {}, warn() {} },
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') effects.push(dispose);
      return dispose;
    },
    on(event, handler, options) {
      if (!listeners.has(event)) listeners.set(event, []);
      const list = listeners.get(event);
      const entry = { handler, prepend: options?.prepend === true };
      if (entry.prepend) list.unshift(entry);
      else list.push(entry);
      return () => {
        const idx = list.indexOf(entry);
        if (idx >= 0) list.splice(idx, 1);
      };
    },
    inject(deps, cb) {
      if (deps.includes('webServer')) {
        const scope = {
          webServer: {
            register({ path, handler }) {
              routes.set(path, handler);
              return () => routes.delete(path);
            },
          },
          effect(fn) {
            const d = fn();
            if (typeof d === 'function') effects.push(d);
            return d;
          },
        };
        cb(scope);
      }
    },
    emitWaterfall(event, payload, terminal) {
      const list = (listeners.get(event) || []).slice();
      let i = 0;
      const next = () => {
        if (i >= list.length) {
          return typeof terminal === 'function' ? Promise.resolve(terminal()) : Promise.resolve(undefined);
        }
        const entry = list[i++];
        return Promise.resolve(entry.handler(payload, next));
      };
      return next();
    },
  };

  const llmProto = Object.getPrototypeOf(llm);
  const originalPrepareDesc = Object.getOwnPropertyDescriptor(llmProto, 'prepareCall');
  const originalResolveDesc = Object.getOwnPropertyDescriptor(llmProto, 'resolveModelInfo');

  apply(ctx, opts.config || {});

  async function callHttp(method, endpoint, body) {
    const key = endpoint.split('?')[0];
    const handler = routes.get(key);
    assert.ok(handler, `route ${key} must be registered`);
    const { req, res, done } = makeMockReqRes(method, endpoint, body);
    handler(req, res, undefined);
    return done;
  }

  function runAsSession(sessionId, fn) {
    return initiatorAls.run({ session: { id: sessionId } }, fn);
  }

  function disposeAll() {
    for (const d of effects.splice(0).reverse()) {
      try { d(); } catch { /* ignore */ }
    }
  }

  return {
    ctx, llm, routes, callHttp, runAsSession, disposeAll, catalogWindow,
    llmProto, originalPrepareDesc, originalResolveDesc,
  };
}

// ------------------------------------------------------------------ tests

test('Auto mode locks gear on server; turning Auto off unlocks seamlessly at current autoGear', async () => {
  const h = createHarness();
  // Default: auto ON -> gear in POST is ignored (server-side lock).
  const s0 = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'lockA', gear: '600K' });
  assert.equal(s0.body.auto, true);
  assert.equal(s0.body.gearLocked, true);
  assert.equal(s0.body.gear, 300000);
  assert.equal(s0.body.effectiveWindow, 300000);

  // Drive Auto to 600K with real pre-step measurement (200K used tokens).
  await h.ctx.emitWaterfall('agent/pre-step', { agent: { session: { id: 'lockA', fakeTokens: 200000 } } });
  const autoState = await h.callHttp('GET', `${API_BASE}/state?sessionId=lockA`);
  assert.equal(autoState.body.gear, 600000);
  assert.equal(autoState.body.effectiveWindow, 600000);
  assert.equal(autoState.body.usedTokens, 200000);

  // Manual gear still ignored while auto=true.
  const ignored = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'lockA', gear: '300K' });
  assert.equal(ignored.body.gear, 600000);

  // Turn Auto off -> unlocks AT 600K (no window jump!), then manual 1M works.
  const manual = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'lockA', auto: false });
  assert.equal(manual.body.auto, false);
  assert.equal(manual.body.gearLocked, false);
  assert.equal(manual.body.gear, 600000);

  const set1M = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'lockA', gear: '1M' });
  assert.equal(set1M.body.gear, 1000000);
  assert.equal(set1M.body.effectiveWindow, 1000000);

  // Manual mode: overflow never changes user's manual gear, nor pre-step pressure.
  await h.ctx.emitWaterfall('agent/pre-step', { agent: { session: { id: 'lockA', fakeTokens: 50000 } } });
  await h.ctx.emitWaterfall('agent/request-finish', {
    agent: { session: { id: 'lockA' } },
    reason: { kind: 'error', failure: { code: 'CONTEXT_WINDOW_EXCEEDED' } },
    signal: { aborted: false },
  });
  const still1M = await h.callHttp('GET', `${API_BASE}/state?sessionId=lockA`);
  assert.equal(still1M.body.gear, 1000000);
  assert.equal(still1M.body.effectiveWindow, 1000000);

  // Back to Auto: locks in place at current manual 1M (zero UI jump); passive GET polls never shift gear;
  // next agent/pre-step with freshly measured low pressure (50K) steps down to 300K by hysteresis.
  const backAuto = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'lockA', auto: true });
  assert.equal(backAuto.body.auto, true);
  assert.equal(backAuto.body.gear, 1000000);
  assert.equal(backAuto.body.effectiveWindow, 1000000);
  const pollAfterAuto = await h.callHttp('GET', `${API_BASE}/state?sessionId=lockA`);
  assert.equal(pollAfterAuto.body.gear, 1000000);
  assert.equal(pollAfterAuto.body.effectiveWindow, 1000000);
  await h.ctx.emitWaterfall('agent/pre-step', { agent: { session: { id: 'lockA', fakeTokens: 50000 } } });
  const afterPreStep = await h.callHttp('GET', `${API_BASE}/state?sessionId=lockA`);
  assert.equal(afterPreStep.body.gear, 300000);
  assert.equal(afterPreStep.body.effectiveWindow, 300000);

  // Also with unknown pressure (never measured): enabling Auto from manual 600K holds 600K in place.
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'unknownP', auto: false });
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'unknownP', gear: '600K' });
  const onUnknown = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'unknownP', auto: true });
  assert.equal(onUnknown.body.gear, 600000);
  assert.equal(onUnknown.body.effectiveWindow, 600000);
  h.disposeAll();
});

test('Auto pre-step pressure policy + overflow memory: never bounces back into rejected window', async () => {
  const h = createHarness();
  const preStep = (tokens) => h.ctx.emitWaterfall('agent/pre-step', { agent: { session: { id: 'autoX', fakeTokens: tokens } } });
  const overflow = () => h.ctx.emitWaterfall('agent/request-finish', {
    agent: { session: { id: 'autoX' } },
    reason: { kind: 'error', failure: { code: 'CONTEXT_WINDOW_EXCEEDED' } },
    signal: { aborted: false },
  });

  // Context 400K -> Auto jumps straight to 1M.
  await preStep(400000);
  let st = await h.callHttp('GET', `${API_BASE}/state?sessionId=autoX`);
  assert.equal(st.body.gear, 1000000);
  assert.equal(st.body.effectiveWindow, 1000000);

  // Upstream rejects 1M (physical cap 400K, say) -> Auto steps to 600K and remembers.
  await overflow();
  st = await h.callHttp('GET', `${API_BASE}/state?sessionId=autoX`);
  assert.equal(st.body.gear, 600000);
  assert.equal(st.body.effectiveWindow, 600000);
  assert.equal(st.body.autoCeiling, 600000);
  assert.ok(st.body.autoNote);

  // Context still 400K on next turn -> must stay 600K (learned ceiling caps Auto).
  await preStep(400000);
  st = await h.callHttp('GET', `${API_BASE}/state?sessionId=autoX`);
  assert.equal(st.body.gear, 600000);

  // Rejects 600K too -> steps to 300K and remembers ceiling 300K.
  await overflow();
  st = await h.callHttp('GET', `${API_BASE}/state?sessionId=autoX`);
  assert.equal(st.body.gear, 300000);
  assert.equal(st.body.autoCeiling, 300000);

  // Context still 400K -> stays 300K (not 600K!).
  await preStep(400000);
  st = await h.callHttp('GET', `${API_BASE}/state?sessionId=autoX`);
  assert.equal(st.body.gear, 300000);
  assert.equal(st.body.effectiveWindow, 300000);

  // Even 300K rejected -> tightens inside 300K while button label stays 300K.
  await overflow();
  st = await h.callHttp('GET', `${API_BASE}/state?sessionId=autoX`);
  assert.equal(st.body.gearLabel, '300K');
  assert.equal(st.body.effectiveWindow, 240000);
  assert.equal(st.body.safetyWindow, 240000);
  h.disposeAll();
});

test('Auto respects small native catalog window (<300K) without exceeding it', async () => {
  const h = createHarness({ catalogWindow: 128000 });
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'smallM', auto: true, reset: true });
  // Seed catalogWindow via describeSession catalog lookup (mock agents list empty -> use resolveModelInfo).
  await h.runAsSession('smallM', () => h.llm.resolveModelInfo('p', 'm'));
  await h.ctx.emitWaterfall('agent/pre-step', { agent: { session: { id: 'smallM', fakeTokens: 400000 } } });
  const p = await h.runAsSession('smallM', () => h.llm.prepareCall({ provider: 'p', model: 'm' }));
  assert.equal(p.context.contextWindow, 128000); // never overrides 128K model to 300K+ in Auto
  h.disposeAll();
});

test('session-scoped prepareCall & resolveModelInfo override without cross-session bleed (manual + default auto)', async () => {
  const h = createHarness();

  // Manual 600K for session A.
  const setA = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'sess-A', auto: false, gear: '600K' });
  assert.equal(setA.body.gear, 600000);

  // Session B stays default (Auto ON -> 300K).
  // Session C explicitly turns override off -> catalog 400K.
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'sess-C', overrideEnabled: false });

  const results = await Promise.all([
    h.runAsSession('sess-A', async () => {
      const p = await h.llm.prepareCall({ provider: 'deepseek', model: 'flash' });
      return { w: p.context.contextWindow, max: p.config.maxTokens, info: (await h.llm.resolveModelInfo('deepseek', 'flash')).context.contextWindow };
    }),
    h.runAsSession('sess-B', async () => {
      const p = await h.llm.prepareCall({ provider: 'deepseek', model: 'flash' });
      return { w: p.context.contextWindow, max: p.config.maxTokens };
    }),
    h.runAsSession('sess-C', async () => {
      const p = await h.llm.prepareCall({ provider: 'deepseek', model: 'flash' });
      return { w: p.context.contextWindow, max: p.config.maxTokens };
    }),
    (async () => {
      const info = await h.llm.resolveModelInfo('deepseek', 'flash');
      return { w: info.context.contextWindow };
    })(),
  ]);

  assert.deepEqual(results, [
    { w: 600000, max: 65536, info: 600000 },
    { w: 300000, max: 65536 },
    { w: 400000, max: 65536 },
    { w: 400000 },
  ]);

  const out = await h.runAsSession('sess-B', async () => {
    const p = await h.llm.prepareCall({ provider: 'deepseek', model: 'flash', maxTokens: 100000 });
    assert.equal(p.config.maxTokens, 75000);
    return p.stream({ ...p.config, messages: [] });
  });
  assert.equal(out.received.maxTokens, 75000);
  assert.equal(out.physicalWindow, 400000); // adapter physical window untouched
  h.disposeAll();
  assert.notEqual(Object.getPrototypeOf(h.llm).prepareCall === undefined, true);
});

test('caller configure callback is composed and stream config check passes on shrink', async () => {
  const h = createHarness({ defaultMaxTokens: 128000 });
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 's1', auto: false, gear: '300K' });

  const result = await h.runAsSession('s1', async () => {
    const prepared = await h.llm.prepareCall(
      { provider: 'p', model: 'm', temperature: 0.2 },
      undefined,
      (controls) => ({ ...controls, temperature: 0.7 }),
    );
    assert.equal(prepared.config.temperature, 0.7);
    assert.equal(prepared.config.maxTokens, 75000);
    return prepared.stream({ ...prepared.config });
  });
  assert.equal(result.received.maxTokens, 75000);
  h.disposeAll();
});

test('overflow step-down happens before next() retry and only in Auto mode', async () => {
  const h = createHarness();
  // Start session in Auto at 1M via pre-step pressure.
  await h.ctx.emitWaterfall('agent/pre-step', { agent: { session: { id: 'auto1', fakeTokens: 400000 } } });

  const seenWindows = [];
  h.ctx.on('agent/request-finish', async (payload, next) => {
    const p = await h.runAsSession(payload.agent.session.id, () =>
      h.llm.prepareCall({ provider: 'p', model: 'm' }),
    );
    seenWindows.push(p.context.contextWindow);
    return next();
  });

  const initial = await h.runAsSession('auto1', () => h.llm.prepareCall({ provider: 'p', model: 'm' }));
  assert.equal(initial.context.contextWindow, 1000000);

  await h.ctx.emitWaterfall('agent/request-finish', {
    agent: { session: { id: 'auto1' } },
    reason: { kind: 'error', failure: { code: 'CONTEXT_WINDOW_EXCEEDED' } },
    signal: { aborted: false },
  });
  assert.deepEqual(seenWindows, [600000]);

  await h.ctx.emitWaterfall('agent/request-finish', {
    agent: { session: { id: 'auto1' } },
    reason: { kind: 'error', failure: { code: 'CONTEXT_WINDOW_EXCEEDED' } },
    signal: { aborted: false },
  });
  assert.deepEqual(seenWindows, [600000, 300000]);

  // Manual mode: no more step-down, manual 600K stays 600K on overflow.
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'auto1', auto: false, gear: '600K' });
  await h.ctx.emitWaterfall('agent/request-finish', {
    agent: { session: { id: 'auto1' } },
    reason: { kind: 'error', failure: { code: 'CONTEXT_WINDOW_EXCEEDED' } },
    signal: { aborted: false },
  });
  assert.deepEqual(seenWindows, [600000, 300000, 600000]);

  // Non-context-window errors never step down even in Auto.
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'auto2', auto: true, reset: true });
  await h.ctx.emitWaterfall('agent/pre-step', { agent: { session: { id: 'auto2', fakeTokens: 200000 } } });
  await h.ctx.emitWaterfall('agent/request-finish', {
    agent: { session: { id: 'auto2' } },
    reason: { kind: 'error', failure: { code: 'RATE_LIMIT' } },
    signal: { aborted: false },
  });
  const unchanged = await h.callHttp('GET', `${API_BASE}/state?sessionId=auto2`);
  assert.equal(unchanged.body.gear, 600000);
  h.disposeAll();
});

test('agent/pre-step ALS scope binds compaction-time resolveModelInfo to the right session under concurrency', async () => {
  const h = createHarness();
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'sA', auto: false, gear: '600K' });
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'sB', auto: false, gear: '1M' });

  const runOne = (sessionId, delayMs, count) =>
    h.ctx.emitWaterfall('agent/pre-step', { agent: { session: { id: sessionId } } }, async () => {
      const seen = [];
      for (let i = 0; i < count; i++) {
        await new Promise((r) => setTimeout(r, delayMs));
        const info = await h.llm.resolveModelInfo('p', 'm');
        seen.push(info.context.contextWindow);
      }
      return seen;
    });

  const [wA, wB] = await Promise.all([runOne('sA', 7, 5), runOne('sB', 11, 4)]);
  assert.deepEqual(wA, [600000, 600000, 600000, 600000, 600000]);
  assert.deepEqual(wB, [1000000, 1000000, 1000000, 1000000]);
  h.disposeAll();
});

test('unload restores exact prototype property descriptors and removes routes', async () => {
  const h = createHarness();
  assert.notEqual(h.llmProto.prepareCall, h.originalPrepareDesc.value);
  assert.notEqual(h.llmProto.resolveModelInfo, h.originalResolveDesc.value);

  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'x', auto: false, gear: '600K' });
  const beforeDispose = await h.runAsSession('x', () => h.llm.prepareCall({ provider: 'p', model: 'm' }));
  assert.equal(beforeDispose.context.contextWindow, 600000);

  h.disposeAll();

  assert.equal(h.llmProto.prepareCall, h.originalPrepareDesc.value);
  assert.equal(h.llmProto.resolveModelInfo, h.originalResolveDesc.value);
  assert.deepEqual(
    { ...Object.getOwnPropertyDescriptor(h.llmProto, 'prepareCall') },
    { ...h.originalPrepareDesc },
  );
  assert.equal(h.routes.size, 0);
  const after = await h.runAsSession('x', () => h.llm.prepareCall({ provider: 'p', model: 'm' }));
  assert.equal(after.context.contextWindow, 400000);
});

test('trust fence blocks cross-site, spoofed host from remote IP, and foreign origin', () => {
  const base = {
    headers: { host: '127.0.0.1:6866', origin: 'dsh-app://app' },
    socket: { remoteAddress: '127.0.0.1' },
  };
  assert.equal(isTrustedRequest(base), true);
  assert.equal(isTrustedRequest({ ...base, headers: { ...base.headers, 'sec-fetch-site': 'cross-site' } }), false);
  assert.equal(isTrustedRequest({ ...base, headers: { ...base.headers, origin: 'https://evil.example.com' } }), false);
  assert.equal(isTrustedRequest({ ...base, socket: { remoteAddress: '192.168.1.50' } }), false);
  assert.equal(isTrustedRequest({ headers: { host: 'evil.example.com' }, socket: { remoteAddress: '127.0.0.1' } }), false);
});
