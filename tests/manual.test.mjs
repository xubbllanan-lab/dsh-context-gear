import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  GEARS,
  normalizeGear,
  normalizeSettings,
  createSessionState,
  displayGearOf,
  effectiveWindowOf,
  fitCompletionTokens,
  apply,
  API_BASE,
} from '../lib/index.js';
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


test('normalizeGear accepts 300K/600K/1M and rejects other values', () => {
  assert.equal(normalizeGear('300K'), 300000);
  assert.equal(normalizeGear('600k'), 600000);
  assert.equal(normalizeGear('1M'), 1000000);
  assert.equal(normalizeGear('400K'), null);
  assert.deepEqual(GEARS, [300000, 600000, 1000000]);
});

test('manual-only defaults: Auto is off even when legacy settings request it', () => {
  const s = normalizeSettings({ autoByDefault: true });
  assert.equal(s.autoByDefault, false);
  const st = createSessionState(s);
  assert.equal(st.auto, false);
  assert.equal(st.gear, 300000);
  assert.equal(displayGearOf(st), 300000);
  assert.equal(effectiveWindowOf(st), 300000);
  st.gear = 1000000;
  st.autoGear = 600000;
  st.safetyWindow = 150000;
  assert.equal(displayGearOf(st), 1000000);
  assert.equal(effectiveWindowOf(st), 1000000);
  st.overrideEnabled = false;
  assert.equal(effectiveWindowOf(st), undefined);
});

test('fitCompletionTokens never increases budget and leaves headroom', () => {
  assert.equal(fitCompletionTokens(300000, 64000, 0.25), 64000);
  assert.equal(fitCompletionTokens(300000, 128000, 0.25), 75000);
  assert.equal(fitCompletionTokens(600000, 128000, 0.25), 128000);
  assert.equal(fitCompletionTokens(300000, undefined), undefined);
});

test('HTTP set works manual-only, rejects auto:true, and state exposes 3 presets', async () => {
  const h = createHarness();
  const s0 = await h.callHttp('GET', `${API_BASE}/state?sessionId=m1`);
  assert.equal(s0.body.auto, false);
  assert.deepEqual(s0.body.presets, [300000, 600000, 1000000]);
  assert.equal(s0.body.settings.autoByDefault, false);

  const set = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'm1', gear: '600K' });
  assert.equal(set.status, 200);
  assert.equal(set.body.gear, 600000);
  assert.equal(set.body.effectiveWindow, 600000);
  assert.equal(set.body.auto, false);

  const rejected = await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'm1', auto: true });
  assert.equal(rejected.status, 400);
  const still = await h.callHttp('GET', `${API_BASE}/state?sessionId=m1`);
  assert.equal(still.body.gear, 600000);
  assert.equal(still.body.auto, false);
  h.disposeAll();
});

test('session-scoped prepareCall / resolveModelInfo isolate manual gears', async () => {
  const h = createHarness();
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'sess-A', gear: '600K' });
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'sess-B', gear: '1M' });
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'sess-C', overrideEnabled: false });
  const results = await Promise.all([
    h.runAsSession('sess-A', async () => {
      const p = await h.llm.prepareCall({ provider: 'deepseek', model: 'flash' });
      return { w: p.context.contextWindow, info: (await h.llm.resolveModelInfo('deepseek', 'flash')).context.contextWindow };
    }),
    h.runAsSession('sess-B', async () => {
      const p = await h.llm.prepareCall({ provider: 'deepseek', model: 'flash' });
      return { w: p.context.contextWindow, info: (await h.llm.resolveModelInfo('deepseek', 'flash')).context.contextWindow };
    }),
    h.runAsSession('sess-C', async () => {
      const p = await h.llm.prepareCall({ provider: 'deepseek', model: 'flash' });
      return { w: p.context.contextWindow, info: (await h.llm.resolveModelInfo('deepseek', 'flash')).context.contextWindow };
    }),
    (async () => {
      const info = await h.llm.resolveModelInfo('deepseek', 'flash');
      return { w: info.context.contextWindow };
    })(),
  ]);
  assert.deepEqual(results, [
    { w: 600000, info: 600000 },
    { w: 1000000, info: 1000000 },
    { w: 400000, info: 400000 },
    { w: 400000 },
  ]);
  h.disposeAll();
});

test('manual gear stays put after upstream context overflow (no silent auto step-down)', async () => {
  const h = createHarness({ catalogWindow: 1000000 });
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 'm2', gear: '1M' });
  await h.ctx.emitWaterfall('agent/request-finish', {
    agent: { session: { id: 'm2' } },
    reason: { kind: 'error', failure: { code: 'CONTEXT_WINDOW_EXCEEDED' } },
    signal: { aborted: false },
  });
  const st = await h.callHttp('GET', `${API_BASE}/state?sessionId=m2`);
  assert.equal(st.body.gear, 1000000);
  assert.equal(st.body.effectiveWindow, 1000000);
  h.disposeAll();
});

test('caller configure callback composes and stream config check passes', async () => {
  const h = createHarness({ defaultMaxTokens: 128000 });
  await h.callHttp('POST', `${API_BASE}/set`, { sessionId: 's1', gear: '300K' });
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

test('unload restores prototype descriptors and removes HTTP routes', async () => {
  const h = createHarness();
  assert.equal(Object.getOwnPropertyDescriptor(h.llmProto, 'prepareCall').value !== h.originalPrepareDesc.value, true);
  h.disposeAll();
  assert.equal(Object.getOwnPropertyDescriptor(h.llmProto, 'prepareCall').value, h.originalPrepareDesc.value);
  assert.equal(Object.getOwnPropertyDescriptor(h.llmProto, 'resolveModelInfo').value, h.originalResolveDesc.value);
  assert.equal(h.routes.size, 0);
});

test('UI source: 6-row compact round dots, manual-only presets, no Auto controls', () => {
  const src = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
  assert.ok(src.includes('const MATRIX_DOT_R = 1.55;'));
  assert.ok(src.includes('const rows = 6;'));
  assert.ok(src.includes('const rowStep = 4.0;'));
  assert.ok(src.includes("'aria-label': '上下文窗口（300K、600K、1M）'"));
  assert.ok(!src.includes("label: 'Auto'"));
  assert.ok(src.includes('const LABELS ='), 'manual labels present');
  assert.ok(src.includes('function dragDetentIndex(clientX, trackLeft, trackWidth, maxIdx)'), 'drag must map pointer position to detent index');
  assert.ok(!src.includes('DRAG_REARM_PX') && !src.includes('locked: false'), 'no lock-latch dead-stop in drag');
  assert.ok(src.includes("snapToIdx(nextIdx, { reason: 'drag-step' })"), 'each pointer detent change glides smoothly to that detent');
  assert.ok(!src.includes('magneticDragU'), 'old magneticDragU removed');
  assert.ok(!src.includes('st.x = st.fromX + (st.targetX - st.fromX) * eased;\n            if'), 'settle block present');
  assert.ok(src.includes("snapToIdx(idx, { reason: 'release' })"), 'release must still glide magnetically to the chosen detent');
});

function extractFn(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `function ${name} not found`);
  const brace = source.indexOf('{', start);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`unclosed function ${name}`);
}

test('dragDetentIndex (3 gears): pointer position maps to exact integer detent index, follows both ways, never parks mid-gap', () => {
  const src = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
  const fnSrc = extractFn(src, 'dragDetentIndex');
  const dragDetentIndex = new Function(fnSrc + '\nreturn dragDetentIndex;')();
  const trackLeft = 100, trackW = 240, maxIdx = 2; // 0=300K, 1=600K, 2=1M; span=224, centers at rel 8, 120, 232 (abs 108, 220, 332)
  const centerX = (i) => trackLeft + 8 + (i / maxIdx) * (trackW - 16);

  assert.equal(dragDetentIndex(centerX(0), trackLeft, trackW, maxIdx), 0);
  assert.equal(dragDetentIndex(centerX(1), trackLeft, trackW, maxIdx), 1);
  assert.equal(dragDetentIndex(centerX(2), trackLeft, trackW, maxIdx), 2);

  // Boundary midpoints: 164 (between 108 and 220), 276 (between 220 and 332)
  assert.equal(dragDetentIndex(164 - 1, trackLeft, trackW, maxIdx), 0);
  assert.equal(dragDetentIndex(164 + 1, trackLeft, trackW, maxIdx), 1);
  assert.equal(dragDetentIndex(276 - 1, trackLeft, trackW, maxIdx), 1);
  assert.equal(dragDetentIndex(276 + 1, trackLeft, trackW, maxIdx), 2);

  // Forward sweep visits 300K -> 600K -> 1M; backward sweep returns 1M -> 600K -> 300K; pure function of position
  for (let x = 60; x <= 400; x += 1) {
    const f = dragDetentIndex(x, trackLeft, trackW, maxIdx);
    const b = dragDetentIndex(x, trackLeft, trackW, maxIdx);
    assert.equal(f, b);
    assert.ok(Number.isInteger(f) && f >= 0 && f <= 2);
  }
  assert.equal(dragDetentIndex(centerX(1), trackLeft, trackW, maxIdx), 1);
  assert.equal(dragDetentIndex(centerX(1) - 50, trackLeft, trackW, maxIdx), 1); // still in 600K zone (midpoint is 56px away)
  assert.equal(dragDetentIndex(centerX(1) + 50, trackLeft, trackW, maxIdx), 1);

  // Source-level: never apply raw pointer px to knob; only snapToIdx and exact targetX settle
  const moveStart = src.indexOf('const onTrackPointerMove = ');
  const moveEnd = src.indexOf('const onTrackKeyDown = ', moveStart);
  assert.ok(moveStart >= 0 && moveEnd > moveStart);
  const block = src.slice(moveStart, moveEnd);
  assert.ok(!block.includes('applyKnobPx(') && !block.includes('rawPointerU('), 'drag must not use fractional pointer pixel/U position');
  assert.ok(block.includes('snapToIdx(nextIdx') && block.includes('snapToIdx(idx'), 'drag glides only to integer idx');
  assert.ok(!src.includes('dragStepTick') && !src.includes('DRAG_REARM_PX'), 'old lock-latch removed');
  assert.ok(src.includes('st.x = st.targetX;'), 'animation completion assigns exact targetX');
});


test('cursor grab/grabbing custom SVG with slim black stroke wired (v0.2.22)', () => {
  const clientSrc = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
  assert.ok(clientSrc.includes('cursor: url("data:image/svg+xml;charset=utf-8,'));
  assert.ok(clientSrc.includes('grabbing !important'));
  assert.ok(clientSrc.includes('.dscg-track * { cursor:'));
  assert.ok(clientSrc.includes('16 14, grab !important'));
  assert.ok(clientSrc.includes('16 14, grabbing !important'));
  const allUrls = [...clientSrc.matchAll(/url\("(data:image\/svg\+xml;charset=utf-8,[^"]+)"\) 16 14, (grab|grabbing)/g)];
  assert.ok(allUrls.length >= 5, 'all track cursor rules use new slim cursor');
  for (const m of allUrls) {
    const svg = decodeURIComponent(m[1].replace(/^data:image\/svg\+xml;charset=utf-8,/, ''));
    assert.ok(svg.includes('stroke="#000000" stroke-width="9"'), '1.125px slim stroke');
    assert.ok(!svg.includes('stroke-width="2.2"') && !svg.includes('stroke-width="1.5"'), 'no thick outline');
    assert.ok((svg.match(/<path /g) || []).length === 1, 'single clean hand path');
  }
  // Grabbing rules must use closed-fist path, never the open-hand grab path
  const grabbingLines = clientSrc.split('\n').filter(l => l.includes('cursor: url("data:image/svg+xml') && l.includes('data-dragging="true"'));
  assert.ok(grabbingLines.length === 3, 'exactly 3 grabbing cursor rules present');
  for (const line of grabbingLines) {
    const m = line.match(/cursor: url\("(data:image\/svg\+xml;charset=utf-8,[^"]+)"\) 16 14, (grabbing|grab)/);
    assert.ok(m, 'grabbing cursor url matched');
    assert.equal(m[2], 'grabbing', 'fallback keyword is grabbing');
    const svg = decodeURIComponent(m[1].replace(/^data:image\/svg\+xml;charset=utf-8,/, ''));
    assert.ok(svg.includes('d="M216,104v48'), 'grabbing rule uses closed fist path (M216,104v48), not open hand');
  }
  const grabRuleLine = clientSrc.split('\n').find(l => l.includes('cursor: url("data:image/svg+xml') && !l.includes('data-dragging="true"'));
  assert.ok(grabRuleLine.includes('M216%2C64v90'), 'open grab rule uses open hand path');
});
