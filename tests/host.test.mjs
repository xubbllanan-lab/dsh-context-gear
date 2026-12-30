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
  autoGearPatch,
  relaxAutoCeilingPatch,
  AUTO_RULES,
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

test('Auto pressure policy: 90K/220K upshifts with 60K/170K hysteresis deadbands', () => {
  // At 300K: <90K -> 300K; 90K..219.99K -> 600K; >=220K -> 1M
  assert.equal(AUTO_RULES.up300To600, 90000);
  assert.equal(AUTO_RULES.upTo1M, 220000);
  assert.equal(AUTO_RULES.down600To300, 60000);
  assert.equal(AUTO_RULES.down1MTo600, 170000);
  assert.equal(AUTO_RULES.cleanRoundsToRelax, 5);

  assert.equal(autoGearForTokens(0, 300000), 300000);
  assert.equal(autoGearForTokens(89999, 300000), 300000);
  assert.equal(autoGearForTokens(90000, 300000), 600000);
  assert.equal(autoGearForTokens(120000, 300000), 600000); // 120K click -> 600K (proposal example)
  assert.equal(autoGearForTokens(219999, 300000), 600000);
  assert.equal(autoGearForTokens(220000, 300000), 1000000);

  // At 600K: <60K -> 300K; >220K -> 1M; 60K..220K keeps 600K (no flapping on small dips)
  assert.equal(autoGearForTokens(59999, 600000), 300000);
  assert.equal(autoGearForTokens(60000, 600000), 600000);
  assert.equal(autoGearForTokens(120000, 600000), 600000);
  assert.equal(autoGearForTokens(220000, 600000), 600000);
  assert.equal(autoGearForTokens(220001, 600000), 1000000);

  // At 1M: <60K -> 300K; 60K..169.99K -> 600K; >=170K keeps 1M
  assert.equal(autoGearForTokens(59999, 1000000), 300000);
  assert.equal(autoGearForTokens(60000, 1000000), 600000);
  assert.equal(autoGearForTokens(169999, 1000000), 600000);
  assert.equal(autoGearForTokens(170000, 1000000), 1000000);
  assert.equal(autoGearForTokens(420000, 1000000), 1000000);

  // autoGearPatch respects ceiling cap without exceeding it
  assert.equal(autoGearPatch({ usedTokens: 400000, autoGear: 1000000, autoCeiling: 300000 }).autoGear, 300000);
  assert.equal(autoGearPatch({ usedTokens: 400000, autoGear: 1000000, autoCeiling: 600000 }).autoGear, 600000);
  assert.equal(autoGearPatch({ usedTokens: 400000, autoGear: 1000000, autoCeiling: 1000000 }).autoGear, 1000000);
});

test('relaxAutoCeilingPatch steps intra-300K safety window UP then lifts ceiling one level', () => {
  assert.equal(relaxAutoCeilingPatch({ autoCeiling: 1000000, safetyWindow: undefined }), null);
  assert.equal(relaxAutoCeilingPatch({ autoCeiling: 300000, safetyWindow: 128000 }).safetyWindow, 150000);
  assert.equal(relaxAutoCeilingPatch({ autoCeiling: 300000, safetyWindow: 150000 }).safetyWindow, 192000);
  assert.equal(relaxAutoCeilingPatch({ autoCeiling: 300000, safetyWindow: 192000 }).safetyWindow, 240000);
  assert.equal(relaxAutoCeilingPatch({ autoCeiling: 300000, safetyWindow: 240000 }).safetyWindow, undefined);
  assert.equal(relaxAutoCeilingPatch({ autoCeiling: 300000 }).autoCeiling, 600000);
  assert.equal(relaxAutoCeilingPatch({ autoCeiling: 600000 }).autoCeiling, 1000000);
  // Small native caps are enforced separately by effectiveWindowOf(); the
  // overflow safety ladder still relaxes normally without ever exceeding 128K.
  const relaxedSmall = relaxAutoCeilingPatch({ autoCeiling: 1000000, safetyWindow: 128000, catalogWindow: 128000 });
  assert.equal(relaxedSmall.safetyWindow, 150000);
  assert.equal(effectiveWindowOf({
    auto: true, overrideEnabled: true, autoGear: 300000, safetyWindow: 150000, catalogWindow: 128000,
  }), 128000);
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
  const catalogFor = (provider, model) => (
    opts.catalogByModel && Object.prototype.hasOwnProperty.call(opts.catalogByModel, model)
      ? opts.catalogByModel[model]
      : catalogWindow
  );
  const defaultMaxTokens = opts.defaultMaxTokens ?? 65536;

  class MockLlmRuntime {
    async _adapterPrepareCall(provider, model) {
      return Object.freeze({
        id: model,
        provider,
        context: Object.freeze({ contextWindow: catalogFor(provider, model) }),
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
  const liveAgents = new Map();
  const agents = {
    currentInitiator: () => initiatorAls.getStore(),
    get: (id) => liveAgents.get(id),
    list: () => Array.from(liveAgents.values()),
  };

  const ctx = {
    llm,
    agents,
    tokenMeter: {
      measure(session) {
        return { totalTokens: session.fakeTokens ?? 0 };
      },
      estimateMessage(message) {
        return typeof message?.fakeTokens === 'number' ? message.fakeTokens : 0;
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
    ctx, llm, routes, callHttp, runAsSession, disposeAll, catalogWindow, liveAgents,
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

  // Back to Auto (now a first-class leftmost gear): evaluates current pressure immediately
  // (usedTokens is 50K here -> 300K) without inheriting manual 1M; manual preference stays 1M;
  // passive GET polls never shift gear, and next pre-step keeps consistent pressure band.
  const backAuto = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'lockA', auto: true });
  assert.equal(backAuto.body.auto, true);
  assert.equal(backAuto.body.gear, 300000);
  assert.equal(backAuto.body.effectiveWindow, 300000);
  assert.equal(backAuto.body.manualGear, 1000000);
  const pollAfterAuto = await h.callHttp('GET', `${API_BASE}/state?sessionId=lockA`);
  assert.equal(pollAfterAuto.body.gear, 300000);
  assert.equal(pollAfterAuto.body.effectiveWindow, 300000);
  await h.ctx.emitWaterfall('agent/pre-step', { agent: { session: { id: 'lockA', fakeTokens: 50000 } } });
  const afterPreStep = await h.callHttp('GET', `${API_BASE}/state?sessionId=lockA`);
  assert.equal(afterPreStep.body.gear, 300000);
  assert.equal(afterPreStep.body.effectiveWindow, 300000);

  // With known high pressure, selecting Auto lands on the pressure-appropriate gear immediately;
  // with unknown pressure (never measured), selecting Auto starts at defaultGear (300K).
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'lockA', auto: false });
  await h.ctx.emitWaterfall('agent/pre-step', { agent: { session: { id: 'lockA', fakeTokens: 200000 } } });
  const midPAuto = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'lockA', auto: true });
  assert.equal(midPAuto.body.gear, 600000);
  await h.ctx.emitWaterfall('agent/pre-step', { agent: { session: { id: 'lockA', fakeTokens: 400000 } } });
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'lockA', auto: false });
  const highPAuto = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'lockA', auto: true });
  assert.equal(highPAuto.body.gear, 1000000);

  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'unknownP', auto: false });
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'unknownP', gear: '600K' });
  const onUnknown = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'unknownP', auto: true });
  assert.equal(onUnknown.body.gear, 300000);
  assert.equal(onUnknown.body.effectiveWindow, 300000);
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
  const h = createHarness({ catalogWindow: 1000000 });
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

test('Clicking Auto measures live tokens immediately (120K -> 600K on the spot), never forces 300K', async () => {
  const h = createHarness();
  const session = { id: 'liveSess', fakeTokens: 120000 };
  h.liveAgents.set('liveSess', { session });

  // Fresh Auto click lands straight on 600K even without any pre-step having run yet.
  const r1 = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'liveSess', auto: true, overrideEnabled: true });
  assert.equal(r1.body.auto, true);
  assert.equal(r1.body.gear, 600000);
  assert.equal(r1.body.gearLabel, '600K');
  assert.equal(r1.body.effectiveWindow, 600000);
  assert.equal(r1.body.usedTokens, 120000);

  // Already in Auto: re-clicking Auto re-measures LIVE token change (120K -> 230K) and lands on 1M immediately.
  session.fakeTokens = 230000;
  const r2 = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'liveSess', auto: true });
  assert.equal(r2.body.gear, 1000000);
  assert.equal(r2.body.usedTokens, 230000);

  // Re-click again at 40K -> lands immediately on 300K.
  session.fakeTokens = 40000;
  const r3 = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'liveSess', auto: true });
  assert.equal(r3.body.gear, 300000);
  assert.equal(r3.body.usedTokens, 40000);

  // Passive GET /state refreshes displayed usedTokens WITHOUT shifting gear mid-turn.
  session.fakeTokens = 160000; // now >=90K, would be 600K from 300K on pre-step, but GET must NOT shift gear
  const g1 = await h.callHttp('GET', `${API_BASE}/state?sessionId=liveSess`);
  assert.equal(g1.body.usedTokens, 160000);
  assert.equal(g1.body.gear, 300000);
  h.disposeAll();
});

test('Re-clicking Auto clears learned autoCeiling and safetyWindow even when already in Auto', async () => {
  const h = createHarness({ catalogWindow: 1000000 });
  const session = { id: 'ceilS', fakeTokens: 400000 };
  h.liveAgents.set('ceilS', { session });
  const overflow = () => h.ctx.emitWaterfall('agent/request-finish', {
    agent: { session },
    reason: { kind: 'error', failure: { code: 'CONTEXT_WINDOW_EXCEEDED' } },
    signal: { aborted: false },
  });

  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'ceilS', auto: true });
  let st = (await h.callHttp('GET', `${API_BASE}/state?sessionId=ceilS`)).body;
  assert.equal(st.gear, 1000000);

  await overflow(); // 1M -> 600K ceiling
  st = (await h.callHttp('GET', `${API_BASE}/state?sessionId=ceilS`)).body;
  assert.equal(st.autoCeiling, 600000);

  // Pre-step still wants 1M (400K used) but ceiling caps at 600K.
  await h.ctx.emitWaterfall('agent/pre-step', { agent: { session } });
  st = (await h.callHttp('GET', `${API_BASE}/state?sessionId=ceilS`)).body;
  assert.equal(st.gear, 600000);

  // Re-click Auto while ALREADY in Auto: resets ceiling to 1M and lands on 1M on the spot.
  const clicked = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'ceilS', auto: true });
  assert.equal(clicked.body.autoCeiling, 1000000);
  assert.equal(clicked.body.gear, 1000000);
  assert.equal(clicked.body.safetyWindow, null);

  // Now test intra-300K safetyWindow cleared on re-click too.
  await overflow(); // 1M -> 600K
  await overflow(); // 600K -> 300K
  await overflow(); // 300K -> safetyWindow 240K
  st = (await h.callHttp('GET', `${API_BASE}/state?sessionId=ceilS`)).body;
  assert.equal(st.safetyWindow, 240000);
  assert.equal(st.effectiveWindow, 240000);
  const clicked2 = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'ceilS', auto: true });
  assert.equal(clicked2.body.safetyWindow, null);
  assert.equal(clicked2.body.autoCeiling, 1000000);
  assert.equal(clicked2.body.effectiveWindow, 1000000);
  h.disposeAll();
});

test('Five consecutive clean Auto rounds relax one safety step; any error/abort resets streak', async () => {
  const h = createHarness({ catalogWindow: 1000000 });
  const session = { id: 'relaxS', fakeTokens: 400000 };
  h.liveAgents.set('relaxS', { session });
  const overflow = () => h.ctx.emitWaterfall('agent/request-finish', {
    agent: { session }, reason: { kind: 'error', failure: { code: 'CONTEXT_WINDOW_EXCEEDED' } }, signal: { aborted: false },
  });
  const clean = () => h.ctx.emitWaterfall('agent/request-finish', {
    agent: { session }, reason: { kind: 'stop' }, signal: { aborted: false },
  });
  const getSt = async () => (await h.callHttp('GET', `${API_BASE}/state?sessionId=relaxS`)).body;

  // Get to deepest intra-300K safetyWindow 128K, autoCeiling 300K via 6 overflows.
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'relaxS', auto: true });
  for (let i = 0; i < 6; i++) await overflow(); // 1M->600K->300K->240K->192K->150K->128K
  let st = await getSt();
  assert.equal(st.safetyWindow, 128000);
  assert.equal(st.autoCeiling, 300000);

  // 4 clean rounds -> nothing relaxes yet.
  for (let i = 0; i < 4; i++) await clean();
  st = await getSt();
  assert.equal(st.safetyWindow, 128000);
  assert.equal(st.autoOkStreak, 4);

  // 5th round is a non-overflow error -> streak resets to 0, nothing relaxes.
  await h.ctx.emitWaterfall('agent/request-finish', {
    agent: { session }, reason: { kind: 'error', failure: { code: 'RATE_LIMIT' } }, signal: { aborted: false },
  });
  st = await getSt();
  assert.equal(st.autoOkStreak, 0);
  assert.equal(st.safetyWindow, 128000);

  // 4 clean rounds then an abort -> resets to 0.
  for (let i = 0; i < 4; i++) await clean();
  await h.ctx.emitWaterfall('agent/request-finish', {
    agent: { session }, reason: { kind: 'aborted' }, signal: { aborted: true },
  });
  assert.equal((await getSt()).autoOkStreak, 0);

  // Walk full UP relaxation ladder: 128K->150K->192K->240K->full 300K -> ceiling 600K -> ceiling 1M (then stable).
  const expectedSafety = [150000, 192000, 240000, null, null, null, null];
  const expectedCeiling = [300000, 300000, 300000, 300000, 600000, 1000000, 1000000];
  for (let step = 0; step < expectedSafety.length; step++) {
    for (let i = 0; i < 5; i++) await clean();
    st = await getSt();
    assert.equal(st.safetyWindow, expectedSafety[step], `step ${step} safetyWindow`);
    assert.equal(st.autoCeiling, expectedCeiling[step], `step ${step} autoCeiling`);
    assert.equal(st.autoOkStreak, 0);
  }

  // Manual mode rounds never touch or relax ceiling: switch to manual, inject overflow? Manual never overflows-steps.
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'relaxS', auto: false, gear: '300K' });
  for (let i = 0; i < 10; i++) await clean();
  st = await getSt();
  assert.equal(st.auto, false);
  assert.equal(st.gear, 300000);
  h.disposeAll();
});

test('Hysteresis prevents flapping on pre-step around 90K and 60K boundaries', async () => {
  const h = createHarness({ catalogWindow: 1000000 });
  const session = { id: 'hystS', fakeTokens: 0 };
  h.liveAgents.set('hystS', { session });
  const pre = async (tokens) => {
    session.fakeTokens = tokens;
    await h.ctx.emitWaterfall('agent/pre-step', { agent: { session } });
    return (await h.callHttp('GET', `${API_BASE}/state?sessionId=hystS`)).body.gear;
  };

  assert.equal(await pre(100000), 600000); // 100K >= 90K -> upshift 600K
  assert.equal(await pre(80000), 600000); // 80K in [60K..90K] deadband -> stays 600K
  assert.equal(await pre(59000), 300000); // <60K -> drops 300K
  assert.equal(await pre(89000), 300000); // back above 60K but <90K -> stays 300K
  assert.equal(await pre(90000), 600000); // >=90K -> 600K
  assert.equal(await pre(230000), 1000000); // >220K -> 1M
  assert.equal(await pre(180000), 1000000); // in [170K..220K] deadband -> stays 1M
  assert.equal(await pre(169000), 600000); // <170K -> drops 600K
  assert.equal(await pre(60000), 600000); // >=60K -> stays 600K
  assert.equal(await pre(59999), 300000); // <60K -> drops 300K
  h.disposeAll();
});

test('Auto never exceeds any native model window, including first call and model switches', async () => {
  const h = createHarness({ catalogByModel: { small: 262144, mid: 512000, big: 1048576 } });
  const pre = (sessionId, tokens) => h.ctx.emitWaterfall('agent/pre-step', {
    agent: { session: { id: sessionId, fakeTokens: tokens } },
  });

  // First call discovers the real native window only inside prepareCall: 600K gear
  // is still capped to 262K instead of overriding the model beyond its catalog.
  await pre('switchS', 150000);
  const small1 = await h.runAsSession('switchS', () => h.llm.prepareCall({ provider: 'p', model: 'small' }));
  assert.equal(small1.context.contextWindow, 262144);
  assert.equal(small1.config.maxTokens, 65536);

  // Switching to a 1M model immediately replaces the old 262K catalog; Auto 600K is legal again.
  const big1 = await h.runAsSession('switchS', () => h.llm.prepareCall({ provider: 'p', model: 'big' }));
  assert.equal(big1.context.contextWindow, 600000);
  // And switching back down immediately clamps again.
  const small2 = await h.runAsSession('switchS', () => h.llm.prepareCall({ provider: 'p', model: 'small' }));
  assert.equal(small2.context.contextWindow, 262144);

  let st = (await h.callHttp('GET', `${API_BASE}/state?sessionId=switchS`)).body;
  assert.equal(st.catalogWindow, 262144);
  assert.equal(st.effectiveWindow, 262144);
  assert.equal(st.gear, 600000);

  // Intermediate native windows (512K model, Auto picks 600K) are clamped to 512K
  // through both prepareCall and resolveModelInfo.
  await pre('midS', 150000);
  const midInfo = await h.runAsSession('midS', () => h.llm.resolveModelInfo('p', 'mid'));
  assert.equal(midInfo.context.contextWindow, 512000);
  const mid = await h.runAsSession('midS', () => h.llm.prepareCall({ provider: 'p', model: 'mid' }));
  assert.equal(mid.context.contextWindow, 512000);
  st = (await h.callHttp('GET', `${API_BASE}/state?sessionId=midS`)).body;
  assert.equal(st.catalogWindow, 512000);
  assert.equal(st.effectiveWindow, 512000);

  // Overflow step-down on a 262K model tightens below the ACTUAL failed 262K
  // window in one step (240K), instead of merely relabeling 600K -> 300K and
  // retrying the same 262K window again.
  await h.ctx.emitWaterfall('agent/request-finish', {
    agent: { session: { id: 'switchS' } },
    reason: { kind: 'error', failure: { code: 'CONTEXT_WINDOW_EXCEEDED' } },
    signal: { aborted: false },
  });
  st = (await h.callHttp('GET', `${API_BASE}/state?sessionId=switchS`)).body;
  assert.equal(st.gear, 300000);
  assert.equal(st.autoCeiling, 300000);
  assert.equal(st.safetyWindow, 240000);
  assert.equal(st.effectiveWindow, 240000);
  const small3 = await h.runAsSession('switchS', () => h.llm.prepareCall({ provider: 'p', model: 'small' }));
  assert.equal(small3.context.contextWindow, 240000);
  h.disposeAll();
});

test('Auto counts claimed pre-step user messages that are not committed to history yet', async () => {
  const h = createHarness({ catalogWindow: 1000000 });
  const session = { id: 'pendingS', fakeTokens: 20000 };
  await h.ctx.emitWaterfall('agent/pre-step', {
    agent: { session },
    messages: [{ fakeTokens: 80000 }],
  });
  let st = (await h.callHttp('GET', `${API_BASE}/state?sessionId=pendingS`)).body;
  assert.equal(st.usedTokens, 100000);
  assert.equal(st.gear, 600000);

  await h.ctx.emitWaterfall('agent/pre-step', { agent: { session: { id: 'pendingSmall', fakeTokens: 10000 } } });
  st = (await h.callHttp('GET', `${API_BASE}/state?sessionId=pendingSmall`)).body;
  assert.equal(st.usedTokens, 10000);
  assert.equal(st.gear, 300000);
  h.disposeAll();
});

test('Session status prefers the current model selection over a stale logged request header', async () => {
  const h = createHarness({ catalogByModel: { old: 1048576, fresh: 262144 } });
  const session = {
    id: 'switchUI',
    requestHeader: () => ({ config: { provider: 'p', model: 'old' } }),
    requestContext: () => ({ provider: 'p', model: 'old', contextWindow: 1048576 }),
  };
  h.liveAgents.set('switchUI', {
    session,
    model: { current: () => ({ provider: 'p', model: 'fresh' }) },
  });
  const st = (await h.callHttp('GET', `${API_BASE}/state?sessionId=switchUI`)).body;
  assert.equal(st.catalogWindow, 262144);
  assert.equal(st.model, 'fresh');
  assert.equal(st.effectiveWindow, 262144);
  h.disposeAll();
});

test('effectiveWindowOf clamps Auto to catalog while manual mode can still force above it', () => {
  const base = {
    ...createSessionState(normalizeSettings({})),
    auto: true,
    overrideEnabled: true,
    autoGear: 1000000,
    catalogWindow: 512000,
  };
  assert.equal(effectiveWindowOf(base), 512000);
  assert.equal(effectiveWindowOf({ ...base, safetyWindow: 400000 }), 400000);
  assert.equal(effectiveWindowOf({ ...base, auto: false, gear: 1000000 }), 1000000);
});

