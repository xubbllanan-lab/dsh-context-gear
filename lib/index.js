/**
 * dsh-context-gear — host half.
 *
 * Session-scoped context window gears (300K / 600K / 1M) with automatic budget
 * matching and upstream context-overflow step-down.
 *
 * Design rules for coexistence:
 *  - Never writes Profile files, never edits global model catalog settings, never
 *    touches compaction engine config objects or methods (so engines from
 *    dsh-token-optimizer or compaction tuners keep their own thresholdRatio,
 *    headroomTokens and subclass behavior).
 *  - Only wraps `llm.prepareCall` and `llm.resolveModelInfo` on the LlmRuntime
 *    prototype, restoring exact property descriptors on unload.
 *  - Only adjusts `maxTokens` through the official `configure` callback so
 *    `prepared.config` and `prepared.stream` stay internally consistent; never
 *    mutates the frozen prepared call or its `stream` function.
 *  - Only reports the session's chosen `contextWindow` inside that session's
 *    turn/compaction context. Catalog UI queries outside an agent run see the
 *    original model metadata untouched.
 *  - Never throws into host pipelines: any unexpected shape degrades to the
 *    unmodified host call.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'dsh-context-gear';
export const inject = ['llm', 'agents'];

export const PLUGIN_VERSION = '0.2.14';
export const API_BASE = '/dsh-context-gear/api';
export const GEARS = Object.freeze([300000, 600000, 1000000]);
export const GEAR_LABELS = Object.freeze({
  300000: '300K',
  600000: '600K',
  1000000: '1M',
});

const CONTEXT_WINDOW_EXCEEDED_CODE = 'CONTEXT_WINDOW_EXCEEDED';
const MAX_TRACKED_SESSIONS = 512;
const MAX_BODY_BYTES = 32 * 1024;
const CATALOG_TTL_MS = 60 * 1000;
const CATALOG_CACHE_LIMIT = 128;
const SESSION_ID_RE = /^[A-Za-z0-9_.:@-]{1,200}$/;

const DEFAULT_SETTINGS = Object.freeze({
  defaultGear: 300000,
  enabledByDefault: true,
  autoByDefault: true,
  completionRatio: 0.25,
  minimumWindow: 128000,
});

/** Normalize "300K" / "600K" / "1M" (case-insensitive) or integer tokens to a gear. */
export function normalizeGear(value, fallback = null) {
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase();
    if (text === '300k') return 300000;
    if (text === '600k') return 600000;
    if (text === '1m' || text === '1000k') return 1000000;
    if (/^\d+$/.test(text)) value = Number(text);
  }
  if (typeof value === 'number' && GEARS.includes(value)) return value;
  return fallback;
}

export function gearLabel(gear) {
  return GEAR_LABELS[gear] ?? `${Math.round(gear / 1000)}K`;
}

export function normalizeSettings(input) {
  const src = input !== null && typeof input === 'object' ? input : {};
  return {
    defaultGear: normalizeGear(src.defaultGear, DEFAULT_SETTINGS.defaultGear),
    enabledByDefault: typeof src.enabledByDefault === 'boolean' ? src.enabledByDefault : DEFAULT_SETTINGS.enabledByDefault,
    autoByDefault: typeof src.autoByDefault === 'boolean' ? src.autoByDefault : DEFAULT_SETTINGS.autoByDefault,
    completionRatio: clampNumber(src.completionRatio, 0.05, 0.6, DEFAULT_SETTINGS.completionRatio),
    minimumWindow: Math.round(clampNumber(src.minimumWindow, 32768, 262144, DEFAULT_SETTINGS.minimumWindow)),
  };
}

function clampNumber(value, min, max, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export const AUTO_RULES = Object.freeze({
  up300To600: 90000, // at 300K: >=90K -> 600K
  upTo1M: 220000, // at 300K: >=220K -> 1M; at 600K: >220K -> 1M
  down600To300: 60000, // at 600K: <60K -> 300K (also at 1M: <60K -> 300K)
  down1MTo600: 170000, // at 1M: <170K -> 600K (and >=60K)
  cleanRoundsToRelax: 5, // consecutive non-error, non-aborted rounds to relax one safety step
});

export function createSessionState(settings) {
  return {
    gear: settings.defaultGear, // last manual gear (used when auto === false)
    autoGear: settings.defaultGear, // gear currently selected by Auto (used when auto === true)
    overrideEnabled: settings.enabledByDefault,
    auto: settings.autoByDefault,
    autoCeiling: 1000000, // learned upstream-safe gear cap in Auto mode
    safetyWindow: undefined, // Auto-only intra-300K safety budget after overflow
    autoOkStreak: 0, // consecutive normal rounds in Auto toward ceiling relaxation
    autoNote: undefined,
    usedTokens: undefined, // last measured session context tokens (tokenMeter)
    updatedAt: Date.now(),
  };
}

/** Gear currently shown in the bottom button and highlighted on the track. */
export function displayGearOf(state) {
  const raw = state && state.auto === true ? state.autoGear : state?.gear;
  return normalizeGear(raw, 300000);
}

/** Effective session window in tokens; undefined means "do not override host". */
export function effectiveWindowOf(state) {
  if (!state || state.overrideEnabled !== true) return undefined;
  let base = displayGearOf(state);
  if (state.auto === true) {
    // Auto never sends more than the model's actual native window, even when
    // the selected gear (300K/600K/1M) is larger than a 262K/400K/512K model.
    if (Number.isInteger(state.safetyWindow) && state.safetyWindow > 0) {
      base = Math.min(base, state.safetyWindow);
    }
    if (Number.isInteger(state.catalogWindow) && state.catalogWindow > 0) {
      base = Math.min(base, state.catalogWindow);
    }
  }
  return Math.max(1, base);
}

/**
 * Pure Auto gear policy from current context usage (hysteresis so it never
 * flaps around a boundary):
 *  - At 300K: >=90K -> 600K, >=220K -> 1M, otherwise 300K
 *  - At 600K: <60K -> 300K, >220K -> 1M, otherwise keep 600K
 *  - At 1M:   <60K -> 300K, <170K -> 600K, otherwise keep 1M
 * Learned `autoCeiling` from upstream overflow always caps the result in
 * `autoGearPatch` until relaxed by 5 clean rounds or a fresh Auto click.
 */
export function autoGearForTokens(usedTokens, prevGear = 300000) {
  const u = typeof usedTokens === 'number' && Number.isFinite(usedTokens) && usedTokens > 0
    ? usedTokens
    : 0;
  const prev = normalizeGear(prevGear, 300000);
  if (prev === 1000000) {
    if (u < AUTO_RULES.down600To300) return 300000;
    if (u < AUTO_RULES.down1MTo600) return 600000;
    return 1000000;
  }
  if (prev === 600000) {
    if (u < AUTO_RULES.down600To300) return 300000;
    if (u > AUTO_RULES.upTo1M) return 1000000;
    return 600000;
  }
  if (u >= AUTO_RULES.upTo1M) return 1000000;
  if (u >= AUTO_RULES.up300To600) return 600000;
  return 300000;
}

/**
 * Pure one-step relaxation of learned Auto safety limits (after 5 clean rounds):
 *  1. Intra-300K safetyWindow steps up (128K->150K->192K->240K->full 300K) first;
 *  2. Then autoCeiling lifts one gear (300K -> 600K -> 1000000 unrestricted).
 * Native model caps (262K/400K/512K/etc.) stay enforced live by effectiveWindowOf()
 * even as the learned overflow ladder relaxes; the actual window never exceeds them.
 * Returns null when there is no learned cap left to relax.
 */
export function relaxAutoCeilingPatch(state) {
  const ceiling = Number.isInteger(state?.autoCeiling) && state.autoCeiling > 0
    ? state.autoCeiling
    : 1000000;
  if (Number.isInteger(state?.safetyWindow) && state.safetyWindow < 300000) {
    const steps = [128000, 150000, 192000, 240000, 300000];
    const nextStep = steps.find((v) => v > state.safetyWindow) ?? 300000;
    if (nextStep >= 300000) {
      return {
        safetyWindow: undefined,
        autoNote: '连续 5 轮请求正常，已恢复 300K 完整预算（继续观察安全上限）',
      };
    }
    return {
      safetyWindow: nextStep,
      autoNote: `连续 5 轮请求正常，300K 内安全限幅放宽至 ${Math.round(nextStep / 1000)}K`,
    };
  }
  if (ceiling < 1000000) {
    const nextCeiling = ceiling <= 300000 ? 600000 : 1000000;
    return {
      autoCeiling: nextCeiling,
      autoNote: nextCeiling === 1000000
        ? '连续 5 轮请求正常，Auto 安全上限已解除（最高可到 1M）'
        : `连续 5 轮请求正常，Auto 安全上限放宽至 ${gearLabel(nextCeiling)}`,
    };
  }
  return null;
}

/** Pure Auto evaluation patch; never touches the manual `gear` preference. */
export function autoGearPatch(state, settings = DEFAULT_SETTINGS) {
  const ceiling = Number.isInteger(state?.autoCeiling) && state.autoCeiling > 0
    ? state.autoCeiling
    : 1000000;
  let candidate = autoGearForTokens(state?.usedTokens, state?.autoGear);
  while (candidate > ceiling && candidate !== 300000) {
    candidate = candidate === 1000000 ? 600000 : 300000;
  }
  const patch = { autoGear: candidate };
  // Native model windows are enforced live by effectiveWindowOf(); safetyWindow
  // is reserved for learned overflow tightening so switching models can never
  // inherit a stale native cap as a fake overflow limit.
  if (candidate > 300000 && Number.isInteger(state?.safetyWindow)) {
    patch.safetyWindow = undefined;
  }
  return patch;
}

/**
 * Pure Auto safety-cap patch for passive state reads and unknown-pressure cases.
 * Applies learned `autoCeiling` and small-native-window caps (and preserves any
 * learned intra-300K `safetyWindow`) WITHOUT shifting bands from stale pressure.
 */
export function autoSafetyCapsPatch(state) {
  const ceiling = Number.isInteger(state?.autoCeiling) && state.autoCeiling > 0
    ? state.autoCeiling
    : 1000000;
  let current = normalizeGear(state?.autoGear, normalizeGear(state?.gear, 300000));
  while (current > ceiling && current !== 300000) {
    current = current === 1000000 ? 600000 : 300000;
  }
  const patch = { autoGear: current };
  if (current > 300000 && Number.isInteger(state?.safetyWindow)) {
    patch.safetyWindow = undefined;
  }
  return patch;
}

/**
 * Fit an output token budget inside the chosen window. Never increases a
 * caller-provided budget; returns undefined when neither caller nor model
 * specifies one (so adapter defaults remain untouched).
 */
export function fitCompletionTokens(effectiveWindow, requestedMax, ratio = DEFAULT_SETTINGS.completionRatio) {
  if (!Number.isFinite(effectiveWindow) || effectiveWindow <= 0) return undefined;
  if (!Number.isFinite(requestedMax) || requestedMax <= 0) return undefined;
  const safeWindow = Math.floor(effectiveWindow);
  const ratioCap = Math.max(1, Math.floor(safeWindow * clampNumber(ratio, 0.05, 0.6, 0.25)));
  const headroomCap = Math.max(1, safeWindow - Math.min(4096, Math.floor(safeWindow / 4)));
  const limit = Math.min(ratioCap, headroomCap, safeWindow - 1 > 0 ? safeWindow - 1 : 1);
  return Math.max(1, Math.min(Math.floor(requestedMax), limit));
}

/**
 * Pure overflow step-down rule (only applied by host when session `auto` is true):
 *   1M -> 600K -> 300K, and remembers the new ceiling so Auto will not bounce
 *   straight back into a window the upstream just rejected; below 300K tighten
 *   an internal safety budget down to minimumWindow while button shows 300K.
 * Returns a partial patch or null when no further reduction is possible.
 */
export function nextOverflowPatch(state, settings) {
  const current = effectiveWindowOf(state);
  if (!Number.isInteger(current) || current <= 0) return null;

  // Step down from the window that ACTUALLY failed (effectiveWindowOf), not
  // from the displayed gear label: Auto at a 600K gear capped to a 262K
  // native window has already failed at 262K, so tightening must go to 240K
  // instead of merely relabeling 600K as 300K and failing again at 262K.
  if (current > 600000) {
    return {
      gear: state.auto === false ? 600000 : state.gear,
      autoGear: 600000,
      autoCeiling: 600000,
      safetyWindow: undefined,
      autoNote: '上游超出 1M 窗口，已自动降到 600K（已记住本会话安全上限）',
    };
  }
  if (current > 300000) {
    return {
      gear: state.auto === false ? 300000 : state.gear,
      autoGear: 300000,
      autoCeiling: 300000,
      safetyWindow: undefined,
      autoNote: `上游超出 ${Math.round(current / 1000)}K 生效窗口，已自动降到 300K（已记住本会话安全上限）`,
    };
  }

  // Already at/below 300K effective: tighten safety budget below the failed
  // window along clean K steps.
  const minW = settings.minimumWindow;
  if (current <= minW) return null;
  const steps = [240000, 192000, 150000, minW];
  const nextStep = steps.find((value) => value < current && value >= minW);
  const stepped = nextStep === undefined ? minW : nextStep;
  if (stepped >= current) return null;
  return {
    gear: state.auto === false ? 300000 : state.gear,
    autoGear: 300000,
    autoCeiling: Math.min(Number.isInteger(state.autoCeiling) && state.autoCeiling > 0 ? state.autoCeiling : 300000, 300000),
    safetyWindow: stepped,
    autoNote: `上游超出预算，已在 300K 档内自动限幅至 ${Math.round(stepped / 1000)}K`,
  };
}

/** Copy `obj` with `patch` applied, preserving prototype, getters, and freezing. */
export function withFields(obj, patch) {
  const source = obj !== null && typeof obj === 'object' ? obj : {};
  const descriptors = Object.getOwnPropertyDescriptors(source);
  for (const [key, value] of Object.entries(patch)) {
    descriptors[key] = { value, enumerable: true, writable: true, configurable: true };
  }
  return Object.freeze(Object.create(Object.getPrototypeOf(source), descriptors));
}

function findMethodOwner(instance, methodName) {
  if (instance === null || typeof instance !== 'object') return undefined;
  let proto;
  try {
    proto = Object.getPrototypeOf(instance);
  } catch {
    return undefined;
  }
  while (proto && proto !== Object.prototype) {
    try {
      const desc = Object.getOwnPropertyDescriptor(proto, methodName);
      if (desc && typeof desc.value === 'function') return { proto, desc };
    } catch {
      return undefined;
    }
    proto = Object.getPrototypeOf(proto);
  }
  return undefined;
}

export function apply(ctx, rawConfig = {}) {
  let settings = normalizeSettings(rawConfig);
  /** sessionId -> session state */
  const states = new Map();
  const sessionScope = new AsyncLocalStorage();
  const catalogCache = new Map();
  let lastResolvedCatalog = null;
  const diagnostics = {
    prepareCalls: 0,
    prepareOverrides: 0,
    resolveCalls: 0,
    resolveOverrides: 0,
    overflowSteps: 0,
    httpErrors: 0,
    lastError: null,
    lastSessionId: null,
    lastMeasureSource: null,
    lastMeasureError: null,
    seams: { prepareCall: 'pending', resolveModelInfo: 'pending', events: 'pending', routes: 'pending' },
  };

  function rememberCatalogWindow(provider, model, contextWindow) {
    if (typeof provider !== 'string' || typeof model !== 'string' || provider === '' || model === '') return;
    if (!Number.isInteger(contextWindow) || contextWindow <= 0) return;
    lastResolvedCatalog = { provider, model, contextWindow };
    const key = `${provider}\u0000${model}`;
    catalogCache.set(key, { value: { contextWindow }, expires: Date.now() + CATALOG_TTL_MS });
    while (catalogCache.size > CATALOG_CACHE_LIMIT) {
      const oldest = catalogCache.keys().next();
      if (oldest.done === true) break;
      catalogCache.delete(oldest.value);
    }
  }

  /**
   * Bind one session state to the actual model route it just prepared/resolved.
   * The live adapter result is authoritative: it fixes stale catalog windows
   * immediately on model switches, and clears a previous model's window when
   * the new adapter exposes no context metadata.
   */
  function learnCatalogForState(state, provider, model, contextWindow) {
    if (!state || typeof state !== 'object') return;
    const pOk = typeof provider === 'string' && provider !== '';
    const mOk = typeof model === 'string' && model !== '';
    const changed = pOk && mOk && (state.lastProvider !== provider || state.lastModel !== model);
    if (pOk && mOk) {
      state.lastProvider = provider;
      state.lastModel = model;
    }
    if (Number.isInteger(contextWindow) && contextWindow > 0) {
      state.catalogWindow = contextWindow;
      if (pOk && mOk) rememberCatalogWindow(provider, model, contextWindow);
      return;
    }
    if (changed) {
      state.catalogWindow = undefined;
      if (pOk && mOk) {
        const cached = catalogCache.get(`${provider}\u0000${model}`);
        if (cached && cached.expires > Date.now()
          && Number.isInteger(cached.value?.contextWindow) && cached.value.contextWindow > 0) {
          state.catalogWindow = cached.value.contextWindow;
        }
      }
    }
  }

  function liveSessionFor(sessionId) {
    try {
      const direct = ctx.agents?.get?.(sessionId);
      if (direct?.session) return direct.session;
      const agents = typeof ctx.agents?.list === 'function' ? ctx.agents.list() : [];
      for (const agent of agents) {
        if (agent?.session?.id === sessionId) return agent.session;
      }
    } catch { /* ignore */ }
    return undefined;
  }

  function warn(message) {
    try {
      const log = typeof ctx.logger === 'function' ? ctx.logger('dsh-context-gear') : ctx.logger;
      log?.warn?.(message);
    } catch {
      /* logging is best effort */
    }
  }

  function infoLog(message) {
    try {
      const log = typeof ctx.logger === 'function' ? ctx.logger('dsh-context-gear') : ctx.logger;
      log?.info?.(message);
    } catch {
      /* logging is best effort */
    }
  }

  function writeBootMarker(extra = {}) {
    try {
      const payload = {
        plugin: name,
        version: PLUGIN_VERSION,
        pid: process.pid,
        loadedAt: new Date().toISOString(),
        moduleFile: fileURLToPath(import.meta.url),
        autoRules: AUTO_RULES,
        seams: { ...diagnostics.seams },
        ...extra,
      };
      writeFileSync(join(tmpdir(), 'dsh-context-gear-host-boot.json'), JSON.stringify(payload, null, 2), 'utf8');
    } catch {
      /* temp-dir-only diagnostics marker, never profile files */
    }
  }

  // Keep live config edits (if host applies non-volatile config without
  // unloading) coherent without requiring any config file edits from us.
  ctx.on('internal/update', (next) => {
    try {
      settings = normalizeSettings(next);
    } catch {
      /* keep previous settings */
    }
  });

  function initiatorSessionId() {
    try {
      const id = ctx.agents?.currentInitiator?.()?.session?.id;
      return typeof id === 'string' && id !== '' ? id : undefined;
    } catch {
      return undefined;
    }
  }

  function activeSessionId() {
    const scoped = sessionScope.getStore()?.sessionId;
    if (typeof scoped === 'string' && scoped !== '') return scoped;
    return initiatorSessionId();
  }

  function touchState(sessionId) {
    let state = states.get(sessionId);
    if (!state) {
      state = createSessionState(settings);
      states.set(sessionId, state);
    }
    state.updatedAt = Date.now();
    states.delete(sessionId);
    states.set(sessionId, state);
    while (states.size > MAX_TRACKED_SESSIONS) {
      const oldest = states.keys().next();
      if (oldest.done === true) break;
      states.delete(oldest.value);
    }
    return state;
  }

  function peekState(sessionId) {
    return states.get(sessionId);
  }

  // ------------------------------------------------------------ LLM seams

  const llm = ctx.llm ?? ctx.get?.('llm');
  const prepareOwner = findMethodOwner(llm, 'prepareCall');
  const resolveOwner = findMethodOwner(llm, 'resolveModelInfo');

  let shippedPrepareCall = prepareOwner?.desc.value;
  let shippedResolveModelInfo = resolveOwner?.desc.value;
  let patchedPrepareCall;
  let patchedResolveModelInfo;

  if (prepareOwner) {
    patchedPrepareCall = function prepareCallWithContextGear(config, signal, configure) {
      diagnostics.prepareCalls += 1;
      let sessionId;
      let state;
      try {
        sessionId = activeSessionId();
        state = sessionId ? touchState(sessionId) : undefined;
      } catch {
        return shippedPrepareCall.call(this, config, signal, configure);
      }
      const provider = typeof config?.provider === 'string' ? config.provider : '';
      const model = typeof config?.model === 'string' ? config.model : '';
      const initialEffective = state ? effectiveWindowOf(state) : undefined;
      if (!sessionId || !state || initialEffective === undefined) {
        return Promise.resolve(shippedPrepareCall.call(this, config, signal, configure)).then((prepared) => {
          try {
            if (state) learnCatalogForState(state, provider, model, prepared?.context?.contextWindow);
            else rememberCatalogWindow(provider, model, prepared?.context?.contextWindow);
          } catch { /* ignore */ }
          return prepared;
        });
      }

      let effective = initialEffective;
      const forwardConfigure = (controls, modelInfo) => {
        let seeded = controls;
        if (typeof configure === 'function') {
          const produced = configure(controls, modelInfo);
          if (produced !== null && typeof produced === 'object') seeded = produced;
        }
        try {
          // The shipped prepareCall has already resolved the exact adapter model
          // here. Learn its native window BEFORE fitting output and computing
          // the final override, so a first request on a 262K model or a model
          // switch never inherits a stale catalog or an over-1M gear.
          learnCatalogForState(state, provider, model, modelInfo?.context?.contextWindow);
          effective = effectiveWindowOf(state) ?? effective;
        } catch { /* keep initial effective */ }
        const requested = seeded?.maxTokens ?? modelInfo?.defaultMaxTokens;
        const fitted = fitCompletionTokens(effective, requested, settings.completionRatio);
        if (fitted === undefined) return seeded;
        return { ...seeded, maxTokens: fitted };
      };

      return sessionScope.run({ sessionId }, () =>
        Promise.resolve(shippedPrepareCall.call(this, config, signal, forwardConfigure)).then((prepared) => {
          try {
            if (prepared === null || typeof prepared !== 'object') return prepared;
            learnCatalogForState(state, provider, model, prepared.context?.contextWindow);
            effective = effectiveWindowOf(state) ?? effective;
            diagnostics.prepareOverrides += 1;
            diagnostics.lastSessionId = sessionId;
            diagnostics.lastWindow = effective;
            const context = withFields(prepared.context ?? {}, { contextWindow: effective });
            return withFields(prepared, { context });
          } catch (error) {
            diagnostics.lastError = String(error?.message ?? error);
            return prepared;
          }
        }),
      );
    };

    ctx.effect(() => {
      const nextDesc = { ...prepareOwner.desc, value: patchedPrepareCall };
      Object.defineProperty(prepareOwner.proto, 'prepareCall', nextDesc);
      diagnostics.seams.prepareCall = 'active';
      return () => {
        try {
          if (prepareOwner.proto.prepareCall === patchedPrepareCall) {
            Object.defineProperty(prepareOwner.proto, 'prepareCall', prepareOwner.desc);
          }
        } catch {
          /* restore best effort */
        }
        diagnostics.seams.prepareCall = 'restored';
      };
    }, 'dsh-context-gear: llm.prepareCall');
  } else {
    diagnostics.seams.prepareCall = 'skipped: prepareCall not found';
    warn('llm.prepareCall was not found on the runtime prototype; window budget disabled for this host');
  }

  if (resolveOwner) {
    patchedResolveModelInfo = function resolveModelInfoWithContextGear(provider, model, signal) {
      diagnostics.resolveCalls += 1;
      let sessionId;
      let state;
      try {
        sessionId = activeSessionId();
        state = sessionId ? touchState(sessionId) : undefined;
      } catch {
        return shippedResolveModelInfo.call(this, provider, model, signal);
      }
      const initialEffective = state ? effectiveWindowOf(state) : undefined;
      if (!sessionId || !state || initialEffective === undefined) {
        return Promise.resolve(shippedResolveModelInfo.call(this, provider, model, signal)).then((info) => {
          try {
            if (state) learnCatalogForState(state, provider, model, info?.context?.contextWindow);
            else rememberCatalogWindow(provider, model, info?.context?.contextWindow);
          } catch { /* ignore */ }
          return info;
        });
      }
      return sessionScope.run({ sessionId }, () =>
        Promise.resolve(shippedResolveModelInfo.call(this, provider, model, signal)).then((info) => {
          try {
            if (info === null || typeof info !== 'object') return info;
            learnCatalogForState(state, provider, model, info.context?.contextWindow);
            const effective = effectiveWindowOf(state) ?? initialEffective;
            diagnostics.resolveOverrides += 1;
            const context = withFields(info.context ?? {}, { contextWindow: effective });
            const defaultMaxTokens = fitCompletionTokens(effective, info.defaultMaxTokens, settings.completionRatio);
            return withFields(info, {
              context,
              ...(defaultMaxTokens === undefined ? {} : { defaultMaxTokens }),
            });
          } catch (error) {
            diagnostics.lastError = String(error?.message ?? error);
            return info;
          }
        }),
      );
    };

    ctx.effect(() => {
      const nextDesc = { ...resolveOwner.desc, value: patchedResolveModelInfo };
      Object.defineProperty(resolveOwner.proto, 'resolveModelInfo', nextDesc);
      diagnostics.seams.resolveModelInfo = 'active';
      return () => {
        try {
          if (resolveOwner.proto.resolveModelInfo === patchedResolveModelInfo) {
            Object.defineProperty(resolveOwner.proto, 'resolveModelInfo', resolveOwner.desc);
          }
        } catch {
          /* restore best effort */
        }
        diagnostics.seams.resolveModelInfo = 'restored';
      };
    }, 'dsh-context-gear: llm.resolveModelInfo');
  } else {
    diagnostics.seams.resolveModelInfo = 'skipped: resolveModelInfo not found';
  }

  // ----------------------------------------------------------- event seams

  const callNext = (next) => (typeof next === 'function' ? next() : undefined);

  function measureSessionTokens(session, pendingMessages) {
    if (!session || typeof session !== 'object') return undefined;
    let meter;
    try {
      meter = ctx.get?.('tokenMeter') ?? ctx.tokenMeter;
    } catch (error) {
      diagnostics.lastMeasureError = `meter lookup: ${String(error?.message ?? error)}`;
      return undefined;
    }
    if (!meter) {
      diagnostics.lastMeasureError = 'tokenMeter service not found';
      return undefined;
    }
    let total;
    if (typeof meter.measure === 'function') {
      try {
        const result = meter.measure(session);
        const measured = result?.totalTokens;
        if (typeof measured === 'number' && Number.isFinite(measured) && measured >= 0) {
          total = measured;
          diagnostics.lastMeasureSource = 'measure.totalTokens';
          diagnostics.lastMeasureError = null;
        }
      } catch (error) {
        diagnostics.lastMeasureError = `measure: ${String(error?.message ?? error)}`;
      }
    }
    if (total === undefined && typeof meter.contextPressure === 'function') {
      try {
        const pressure = meter.contextPressure(session);
        const measured = pressure?.pressureTokens;
        if (typeof measured === 'number' && Number.isFinite(measured) && measured >= 0) {
          total = measured;
          diagnostics.lastMeasureSource = 'contextPressure.pressureTokens';
          diagnostics.lastMeasureError = null;
        }
      } catch (error) {
        diagnostics.lastMeasureError = `contextPressure: ${String(error?.message ?? error)}`;
      }
    }
    if (total === undefined) return undefined;
    // agent/pre-step runs BEFORE the claimed user messages are committed to
    // session history. Price them through tokenMeter.estimateMessage so Auto
    // does not ignore a freshly pasted large prompt on this step.
    if (Array.isArray(pendingMessages) && pendingMessages.length > 0 && typeof meter.estimateMessage === 'function') {
      let pending = 0;
      for (const message of pendingMessages) {
        try {
          const n = meter.estimateMessage(message);
          if (typeof n === 'number' && Number.isFinite(n) && n > 0) pending += n;
        } catch { /* best effort */ }
      }
      if (pending > 0) {
        total += pending;
        diagnostics.lastMeasureSource += '+estimateMessage';
      }
    }
    return Math.round(total);
  }

  function recordModelSelection(state, session, selection) {
    let provider = selection?.provider;
    let model = selection?.model;
    if (typeof provider !== 'string' || typeof model !== 'string' || provider === '' || model === '') {
      try {
        const cfg = session?.requestHeader?.()?.config;
        if (cfg?.provider) provider = cfg.provider;
        if (cfg?.model) model = cfg.model;
      } catch { /* ignore */ }
    }
    if (typeof provider !== 'string' || typeof model !== 'string' || provider === '' || model === '') return;
    // Synchronously drop the previous model's catalog window on a route switch;
    // the async lookup below fills in the new model's window when it arrives.
    learnCatalogForState(state, provider, model, undefined);
    lookupCatalogInfo(provider, model).then((info) => {
      if (state.lastProvider !== provider || state.lastModel !== model) return;
      if (Number.isInteger(info?.contextWindow) && info.contextWindow > 0) {
        state.catalogWindow = info.contextWindow;
      }
    }).catch(() => {});
  }

  const disposePreStep = ctx.on(
    'agent/pre-step',
    (payload, next) => {
      try {
        const sessionId = payload?.agent?.session?.id ?? initiatorSessionId();
        if (typeof sessionId !== 'string' || sessionId === '') return callNext(next);
        const state = touchState(sessionId);
        const session = payload?.agent?.session ?? liveSessionFor(sessionId);
        recordModelSelection(state, session, payload?.modelSelection);
        const used = measureSessionTokens(session, payload?.messages);
        if (used !== undefined) state.usedTokens = used;
        if (state.overrideEnabled && state.auto) {
          if (typeof used === 'number' && Number.isFinite(used)) {
            Object.assign(state, autoGearPatch(state, settings));
          } else {
            Object.assign(state, autoSafetyCapsPatch(state));
          }
        }
        return sessionScope.run({ sessionId }, () => callNext(next));
      } catch {
        return callNext(next);
      }
    },
    { prepend: true },
  );

  const disposeRequestFinish = ctx.on(
    'agent/request-finish',
    (payload, next) => {
      try {
        const { agent, reason, signal } = payload ?? {};
        const failed = reason?.kind === 'error' || reason?.kind === 'aborted';
        const isOverflow = failed && (reason?.failure?.code === CONTEXT_WINDOW_EXCEEDED_CODE
          || isOverflowMessage(reason?.failure?.message));
        const sessionId = agent?.session?.id ?? initiatorSessionId();
        if (typeof sessionId === 'string' && sessionId !== '') {
          const state = peekState(sessionId);
          if (isOverflow && signal?.aborted !== true) {
            if (state && state.overrideEnabled && state.auto) {
              state.autoOkStreak = 0;
              const patch = nextOverflowPatch(state, settings);
              if (patch) {
                Object.assign(state, patch, { updatedAt: Date.now() });
                diagnostics.overflowSteps += 1;
                touchState(sessionId);
                infoLog(`session ${sessionId} context overflow: ${patch.autoNote}`);
              }
            }
          } else if (state && state.overrideEnabled && state.auto) {
            const cleanFinish = reason && typeof reason.kind === 'string' && !failed && signal?.aborted !== true;
            if (cleanFinish) {
              const relax = relaxAutoCeilingPatch(state);
              if (relax) {
                state.autoOkStreak = (Number.isInteger(state.autoOkStreak) ? state.autoOkStreak : 0) + 1;
                if (state.autoOkStreak >= AUTO_RULES.cleanRoundsToRelax) {
                  Object.assign(state, relax, { autoOkStreak: 0, updatedAt: Date.now() });
                  Object.assign(state, autoGearPatch(state, settings));
                  touchState(sessionId);
                  infoLog(`session ${sessionId} Auto safety relaxed after ${AUTO_RULES.cleanRoundsToRelax} clean rounds: ${state.autoNote}`);
                }
              } else if (state.autoOkStreak !== 0) {
                state.autoOkStreak = 0;
              }
            } else if (failed || signal?.aborted === true) {
              // Any error or user abort breaks the "consecutive clean rounds" streak.
              state.autoOkStreak = 0;
            }
          }
        }
        if (typeof sessionId === 'string' && sessionId !== '') {
          return sessionScope.run({ sessionId }, () => callNext(next));
        }
      } catch (error) {
        diagnostics.lastError = String(error?.message ?? error);
      }
      return callNext(next);
    },
    { prepend: true },
  );

  diagnostics.seams.events = 'active';
  infoLog('dsh-context-gear host applied: Auto 90K/220K thresholds + live-click measure + 5-round ceiling relax');
  writeBootMarker();

  ctx.effect(() => () => {
    try {
      disposePreStep?.();
    } catch { /* ignore */ }
    try {
      disposeRequestFinish?.();
    } catch { /* ignore */ }
    states.clear();
    catalogCache.clear();
  }, 'dsh-context-gear: cleanup');

  // -------------------------------------------------------- catalog lookup

  async function catalogWindowForSession(sessionId, state) {
    try {
      let header;
      let requestContext;
      let selection;
      let agentObj;
      try { agentObj = ctx.agents?.get?.(sessionId); } catch { /* ignore */ }
      if (!agentObj) {
        const agents = typeof ctx.agents?.list === 'function' ? ctx.agents.list() : [];
        for (const a of agents) {
          if (a?.session?.id === sessionId) { agentObj = a; break; }
        }
      }
      const session = agentObj?.session ?? liveSessionFor(sessionId);
      if (session) {
        try { header = session.requestHeader?.(); } catch { /* ignore */ }
        try { requestContext = session.requestContext?.(); } catch { /* ignore */ }
      }
      try { selection = agentObj?.model?.current?.(); } catch { /* ignore */ }
      const provider = selection?.provider ?? header?.config?.provider ?? state?.lastProvider;
      const model = selection?.model ?? header?.config?.model ?? state?.lastModel;
      if (typeof provider === 'string' && typeof model === 'string' && provider !== '' && model !== '') {
        const info = await lookupCatalogInfo(provider, model);
        if (Number.isInteger(info?.contextWindow) && info.contextWindow > 0) {
          return { catalogWindow: info.contextWindow, provider, model, confirmed: true };
        }
      }
      if (Number.isInteger(requestContext?.contextWindow) && requestContext.contextWindow > 0) {
        const eff = state ? effectiveWindowOf(state) : undefined;
        // Avoid mistaking our own overridden request/context window for catalog.
        if (eff === undefined || requestContext.contextWindow !== eff) {
          return { catalogWindow: requestContext.contextWindow, provider, model, confirmed: true };
        }
      }
      if (Number.isInteger(state?.catalogWindow) && state.catalogWindow > 0) {
        return { catalogWindow: state.catalogWindow, provider, model, confirmed: true };
      }
      // Best-effort display hint when this session has no model info yet (e.g. home draft).
      return {
        catalogWindow: lastResolvedCatalog?.contextWindow ?? null,
        provider: provider ?? lastResolvedCatalog?.provider,
        model: model ?? lastResolvedCatalog?.model,
        confirmed: false,
      };
    } catch {
      return { catalogWindow: lastResolvedCatalog?.contextWindow ?? null, confirmed: false };
    }
  }

  async function lookupCatalogInfo(provider, model) {
    if (typeof shippedResolveModelInfo !== 'function') return undefined;
    const key = `${provider}\u0000${model}`;
    const cached = catalogCache.get(key);
    if (cached && cached.expires > Date.now()) return cached.value;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const info = await shippedResolveModelInfo.call(llm, provider, model, controller.signal);
      const value = {
        contextWindow: Number.isInteger(info?.context?.contextWindow) ? info.context.contextWindow : undefined,
      };
      if (Number.isInteger(value.contextWindow) && value.contextWindow > 0) {
        lastResolvedCatalog = { provider, model, contextWindow: value.contextWindow };
      }
      catalogCache.set(key, { value, expires: Date.now() + CATALOG_TTL_MS });
      while (catalogCache.size > CATALOG_CACHE_LIMIT) {
        const oldest = catalogCache.keys().next();
        if (oldest.done === true) break;
        catalogCache.delete(oldest.value);
      }
      return value;
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  }

  async function describeSession(sessionId, stateOverride) {
    const state = stateOverride ?? touchState(sessionId);
    if (state.auto && state.overrideEnabled) {
      Object.assign(state, autoSafetyCapsPatch(state));
    }
    const catalog = await catalogWindowForSession(sessionId, state);
    if (catalog.confirmed === true && Number.isInteger(catalog.catalogWindow) && catalog.catalogWindow > 0) {
      state.catalogWindow = catalog.catalogWindow;
      if (state.auto && state.overrideEnabled) Object.assign(state, autoSafetyCapsPatch(state));
    }
    const effective = effectiveWindowOf(state);
    const shownGear = displayGearOf(state);
    return {
      ok: true,
      sessionId,
      plugin: 'dsh-context-gear',
      version: PLUGIN_VERSION,
      gear: shownGear,
      gearLabel: gearLabel(shownGear),
      manualGear: state.gear,
      manualGearLabel: gearLabel(state.gear),
      autoGear: state.autoGear,
      overrideEnabled: state.overrideEnabled,
      auto: state.auto,
      gearLocked: state.auto === true,
      safetyWindow: state.auto ? (state.safetyWindow ?? null) : null,
      autoCeiling: state.autoCeiling,
      autoOkStreak: Number.isInteger(state.autoOkStreak) ? state.autoOkStreak : 0,
      usedTokens: state.usedTokens ?? null,
      effectiveWindow: effective ?? catalog.catalogWindow ?? null,
      overrideWindow: effective ?? null,
      catalogWindow: catalog.catalogWindow,
      provider: catalog.provider ?? null,
      model: catalog.model ?? null,
      autoNote: state.auto ? (state.autoNote ?? null) : null,
      presets: [...GEARS],
      settings: {
        defaultGear: settings.defaultGear,
        enabledByDefault: settings.enabledByDefault,
        autoByDefault: settings.autoByDefault,
        completionRatio: settings.completionRatio,
        minimumWindow: settings.minimumWindow,
      },
    };
  }

  // ---------------------------------------------------------- HTTP routes

  const trusted = (req) => isTrustedRequest(req, trustedHosts());

  function trustedHosts() {
    try {
      const hosts = ctx.webRuntime?.trustedHosts;
      return Array.isArray(hosts) ? hosts : [];
    } catch {
      return [];
    }
  }

  async function handleState(req, res) {
    if (!trusted(req)) return writeJson(res, 403, { ok: false, error: 'forbidden' });
    if (req.method !== 'GET') return writeJson(res, 405, { ok: false, error: 'method not allowed' });
    const query = new URL(req.url ?? `${API_BASE}/state`, 'http://localhost').searchParams;
    const sessionId = query.get('sessionId') ?? '';
    if (!SESSION_ID_RE.test(sessionId)) return writeJson(res, 400, { ok: false, error: 'invalid session id' });
    const state = peekState(sessionId) ?? touchState(sessionId);
    // Refresh displayed token usage on status polls without shifting gears mid-turn.
    const liveUsed = measureSessionTokens(liveSessionFor(sessionId));
    if (liveUsed !== undefined) state.usedTokens = liveUsed;
    return writeJson(res, 200, await describeSession(sessionId, state));
  }

  async function handleSet(req, res) {
    if (!trusted(req)) return writeJson(res, 403, { ok: false, error: 'forbidden' });
    if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method not allowed' });
    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      if (error?.code === 'BODY_TOO_LARGE') {
        try { res.setHeader('connection', 'close'); } catch { /* ignore */ }
      }
      return writeJson(res, error?.code === 'BODY_TOO_LARGE' ? 413 : 400, {
        ok: false,
        error: error?.code === 'BODY_TOO_LARGE' ? 'request body too large' : 'invalid JSON body',
      });
    }
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    if (!SESSION_ID_RE.test(sessionId)) return writeJson(res, 400, { ok: false, error: 'invalid session id' });

    if (body.reset === true) {
      states.delete(sessionId);
      return writeJson(res, 200, await describeSession(sessionId, touchState(sessionId)));
    }

    let gearProvided = false;
    let gearValue;
    if (body.gear !== undefined && body.gear !== null) {
      gearValue = normalizeGear(body.gear, null);
      if (gearValue === null) {
        return writeJson(res, 400, { ok: false, error: 'gear must be one of 300K, 600K, 1M (300000, 600000, 1000000)' });
      }
      gearProvided = true;
    }
    if (body.overrideEnabled !== undefined && typeof body.overrideEnabled !== 'boolean') {
      return writeJson(res, 400, { ok: false, error: 'overrideEnabled must be a boolean' });
    }
    if (body.auto !== undefined && typeof body.auto !== 'boolean') {
      return writeJson(res, 400, { ok: false, error: 'auto must be a boolean' });
    }

    const state = touchState(sessionId);
    if (typeof body.overrideEnabled === 'boolean') {
      state.overrideEnabled = body.overrideEnabled;
      if (!state.overrideEnabled) {
        state.safetyWindow = undefined;
        state.autoNote = undefined;
      }
    }
    if (body.auto === false && state.auto !== false) {
      // Unlock into manual at the exact window Auto was using: zero jump.
      state.auto = false;
      state.gear = normalizeGear(state.autoGear, state.gear);
      state.safetyWindow = undefined;
      state.autoNote = undefined;
      state.autoOkStreak = 0;
    } else if (body.auto === true) {
      // Explicit user click on Auto (even if already in Auto): measure REAL current tokens
      // right now, reset learned autoCeiling & intra-300K cap for a fresh chance, and land
      // immediately on the matching gear (pure threshold anchor, no stale hysteresis).
      // Passive GET polls never reach here, so safety ceilings still protect between clicks.
      state.auto = true;
      state.autoCeiling = 1000000;
      state.safetyWindow = undefined;
      state.autoNote = undefined;
      state.autoOkStreak = 0;
      const liveUsed = measureSessionTokens(liveSessionFor(sessionId));
      if (liveUsed !== undefined) state.usedTokens = liveUsed;
      Object.assign(state, autoGearPatch({ ...state, autoGear: 300000 }, settings));
    }
    // Manual gear changes are accepted ONLY when Auto is off (server-side lock).
    if (gearProvided && state.auto === false) {
      state.gear = gearValue;
      state.autoGear = gearValue;
      state.safetyWindow = undefined;
      state.autoNote = undefined;
    }
    touchState(sessionId);
    return writeJson(res, 200, await describeSession(sessionId, state));
  }

  function handleHealth(req, res) {
    if (!trusted(req)) return writeJson(res, 403, { ok: false, error: 'forbidden' });
    return writeJson(res, 200, {
      ok: true,
      plugin: 'dsh-context-gear',
      version: PLUGIN_VERSION,
      sessions: states.size,
      diagnostics,
      settings,
    });
  }

  ctx.inject(['webServer'], (scope) => {
    const routes = [
      [`${API_BASE}/state`, handleState],
      [`${API_BASE}/set`, handleSet],
      [`${API_BASE}/health`, handleHealth],
    ];
    for (const [path, handler] of routes) {
      scope.effect(
        () => {
          const dispose = scope.webServer.register({
            kind: 'exact',
            path,
            handler: (req, res) => {
              Promise.resolve(handler(req, res)).catch((error) => {
                diagnostics.httpErrors += 1;
                diagnostics.lastError = String(error?.message ?? error);
                warn(`route ${path} failed: ${diagnostics.lastError}`);
                if (res.headersSent) {
                  try { res.end(); } catch { /* ignore */ }
                  return;
                }
                writeJson(res, 500, { ok: false, error: 'internal error' });
              });
            },
          });
          diagnostics.seams.routes = 'active';
          writeBootMarker({ webServerPort: scope.webServer?.port ?? null });
          return typeof dispose === 'function' ? dispose : () => {};
        },
        `dsh-context-gear: route ${path}`,
      );
    }
  });
}

function isOverflowMessage(message) {
  if (typeof message !== 'string' || message.length === 0) return false;
  return /context\s+(?:window|length)\s+(?:exceeded|overflow)|maximum\s+context\s+length|too\s+many\s+tokens|input\s+(?:is\s+)?too\s+long/i.test(message);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > MAX_BODY_BYTES) {
      const err = new Error('request body too large');
      err.code = 'BODY_TOO_LARGE';
      throw err;
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const err = new Error('invalid JSON');
    err.code = 'BAD_JSON';
    throw err;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const err = new Error('body must be an object');
    err.code = 'BAD_JSON';
    throw err;
  }
  return parsed;
}

function writeJson(res, status, body) {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

// ------------------------------------------------------------- trust fence
// Matches DSH host API trust semantics: loopback socket + loopback (or explicit
// trustedHosts) Host authority, same-origin http(s) or dsh-app://app origin, and
// cross-site fetch metadata rejected. Never trust spoofed Host from remote IPs.

export function isTrustedRequest(req, trustedHosts = []) {
  try {
    const rawHost = req?.headers?.host;
    if (typeof rawHost !== 'string' || rawHost.trim() === '') return false;
    const url = new URL(`http://${rawHost.trim()}`);
    const authority = url.host.toLowerCase();
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const loopbackHost = host === 'localhost' || host === '::1' || /^127(?:\.\d{1,3}){3}$/.test(host);
    let allowedHost = loopbackHost;
    if (!allowedHost && Array.isArray(trustedHosts)) {
      allowedHost = trustedHosts.some((entry) => {
        try {
          return new URL(`http://${String(entry).trim()}`).host.toLowerCase() === authority;
        } catch {
          return false;
        }
      });
    }
    if (!allowedHost) return false;

    const remote = req?.socket?.remoteAddress;
    if (typeof remote === 'string' && remote.trim() !== '') {
      let bare = remote.trim().toLowerCase().replace(/^\[|\]$/g, '');
      if (bare.startsWith('::ffff:')) bare = bare.slice(7);
      const remoteLoopback = bare === 'localhost' || bare === '::1' || /^127(?:\.\d{1,3}){3}$/.test(bare);
      if (loopbackHost && !remoteLoopback) return false;
    }

    const site = req?.headers?.['sec-fetch-site'];
    if (typeof site === 'string' && site.trim().toLowerCase() === 'cross-site') return false;

    const origin = req?.headers?.origin;
    if (typeof origin === 'string' && origin !== '') {
      if (origin === 'dsh-app://app') return true;
      const originUrl = new URL(origin);
      if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') return false;
      return originUrl.host.toLowerCase() === authority;
    }
    return true;
  } catch {
    return false;
  }
}
