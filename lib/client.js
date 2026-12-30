/**
 * dsh-context-gear — browser half (loaded as a plain script via DSH's
 * `window.__ModuleLoader__.load`).
 *
 * CRITICAL HOT-RELOAD RULE: this file MUST contain ZERO top-level lexical
 * declarations (`const`/`let`/`class` outside blocks). When DSH hot-disables and
 * re-enables a bundle without reloading the page, the client module loader drops
 * its module cache and executes this `<script>` again in global scope — any
 * top-level `const` would collide with the previous execution's binding
 * (`SyntaxError: Identifier '...' has already been declared`). Everything lives
 * inside `factory(require)`.
 */
if (typeof window !== 'undefined' && window.__ModuleLoader__ && typeof window.__ModuleLoader__.load === 'function') {
  window.__ModuleLoader__.load({
    id: 'dsh-context-gear',
    factory(require) {
      const React = require('react');
      const { createPortal } = require('react-dom');
      const h = React.createElement;

      const PLUGIN_ID = 'dsh-context-gear';
      const API_BASE = '/dsh-context-gear/api';
      const GEARS = [300000, 600000, 1000000];
      const LABELS = { 300000: '300K', 600000: '600K', 1000000: '1M' };
      const SLOT = 'conversation.input.right';
      const STYLE_ATTR = 'data-dsh-context-gear';
      const DEFAULT_SPAN = 224; // (272 - 28 padding - 4 margin) - 16 knob width

      const CSS = `
.dscg-btn {
  appearance: none;
  -webkit-appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  flex: none;
  box-sizing: border-box;
  height: 28px;
  padding: 0 7px;
  margin: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--dsh-text-primary, rgba(0, 0, 0, 0.88));
  font: inherit;
  font-size: 13px;
  font-weight: 400;
  line-height: 1;
  letter-spacing: 0.01em;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.14s ease, opacity 0.14s ease;
  user-select: none;
}
.dscg-btn:hover { background: rgba(0, 0, 0, 0.055); }
.dscg-btn[data-open="true"] {
  background: rgba(37, 99, 235, 0.09);
  color: #1d4ed8;
}
.dscg-btn[data-auto="true"] { color: #15803d; }
.dscg-btn[data-auto="true"][data-open="true"] {
  background: rgba(34, 197, 94, 0.11);
  color: #15803d;
}
.dscg-btn[data-muted="true"] { opacity: 0.55; }
.dscg-btn:focus-visible {
  outline: 2px solid rgba(59, 130, 246, 0.55);
  outline-offset: -2px;
}
.dscg-label { pointer-events: none; }
.dscg-dot {
  display: inline-block;
  flex: none;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  margin-left: -1px;
  pointer-events: none;
}
.dscg-dot[data-kind="auto"] { background: #22c55e; }
.dscg-dot[data-kind="safety"] { background: #f59e0b; }

/* Inline fallback pill when dsh-claude-style is off or seat absent. */
.dscg-inline-wrap {
  display: inline-flex;
  align-items: center;
  flex: none;
  margin: 0 2px 0 4px;
}
.dscg-inline-wrap .dscg-btn {
  border: 1px solid rgba(15, 23, 42, 0.12);
  border-radius: 999px;
  height: 26px;
  padding: 0 10px;
  background: rgba(255, 255, 255, 0.94);
  font-size: 12px;
}
.dscg-inline-wrap .dscg-btn[data-auto="true"] {
  border-color: rgba(34, 197, 94, 0.38);
  background: rgba(240, 253, 244, 0.95);
}

.dscg-seat-slot {
  display: inline-flex;
  align-items: center;
  flex: none;
  margin: 0 1px;
}

/* Popover matches dsh-claude-style .dsh-claude-effort-popover geometry. */
.dscg-popover {
  position: fixed;
  z-index: 1000;
  box-sizing: border-box;
  width: 272px;
  padding: 12px 14px 12px;
  border-radius: 12px;
  background: #ffffff;
  color: rgba(15, 23, 42, 0.88);
  box-shadow:
    0 0 0 1px rgba(15, 23, 42, 0.06),
    0 8px 28px rgba(15, 23, 42, 0.12),
    0 2px 6px rgba(15, 23, 42, 0.05);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.4;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.14s ease;
}
.dscg-popover[data-ready="true"] {
  opacity: 1;
  pointer-events: auto;
}
.dscg-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin: 0 2px 4px;
}
.dscg-title {
  color: rgba(15, 23, 42, 0.52);
  font-size: 13px;
  font-weight: 400;
}
.dscg-value {
  color: rgba(15, 23, 42, 0.88);
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
}
.dscg-value-auto { color: #16a34a; font-weight: 600; }
.dscg-value-cur { color: rgba(15, 23, 42, 0.78); font-weight: 500; }
.dscg-ends {
  display: flex;
  justify-content: space-between;
  margin: 0 2px 2px;
  color: rgba(15, 23, 42, 0.42);
  font-size: 11px;
}
.dscg-track-wrap {
  position: relative;
  height: 36px;
  margin: 0 2px;
}
.dscg-track {
  position: absolute;
  left: 0;
  right: 0;
  top: 3px;
  height: 30px;
  cursor: pointer;
  touch-action: none;
  border-radius: 8px;
  outline: none;
  user-select: none;
}
.dscg-track[data-auto="true"] { cursor: default; }
.dscg-track:focus-visible {
  box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.35);
}
.dscg-track-hit {
  position: absolute;
  inset: 2px 0;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.06);
  overflow: hidden;
  pointer-events: none;
}

.dscg-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 100%;
  border-radius: 8px;
  pointer-events: none;
}
.dscg-track[data-auto="true"] .dscg-fill {
  background: linear-gradient(90deg, #ffffff 0%, #dcfce7 42%, #86efac 100%);
}
.dscg-track[data-auto="false"][data-gear="300000"] .dscg-fill {
  background: linear-gradient(90deg, #ffffff 0%, #e0f2fe 36%, #7dd3fc 100%);
}
.dscg-track[data-auto="false"][data-gear="600000"] .dscg-fill {
  background: linear-gradient(90deg, #ffffff 0%, #dbeafe 30%, #60a5fa 66%, #3b82f6 100%);
}
.dscg-track[data-auto="false"][data-gear="1000000"] .dscg-fill {
  background: linear-gradient(90deg, #ffffff 0%, #bfdbfe 26%, #3b82f6 60%, #1d4ed8 100%);
}

.dscg-ticks {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.dscg-tick {
  position: absolute;
  top: 50%;
  width: 4px;
  height: 4px;
  margin-top: -2px;
  margin-left: -2px;
  border-radius: 50%;
}
.dscg-track[data-auto="true"] .dscg-ticks { opacity: 0; }
.dscg-track[data-auto="false"][data-gear="300000"] .dscg-tick { background: rgba(3, 105, 161, 0.3); }
.dscg-track[data-auto="false"][data-gear="600000"] .dscg-tick { background: rgba(255, 255, 255, 0.85); }
.dscg-track[data-auto="false"][data-gear="1000000"] .dscg-ticks { opacity: 0; }

.dscg-particle-layer {
  position: absolute;
  inset: 0;
  border-radius: 8px;
  overflow: hidden;
  pointer-events: none;
}
.dscg-particle-canvas {
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.dscg-knob {
  position: absolute;
  top: 0;
  left: 0;
  width: 16px;
  height: 30px;
  border-radius: 5px;
  background: #ffffff;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.22), 0 0 0 1px rgba(15, 23, 42, 0.14);
  pointer-events: none;
  transition: translate 0.16s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.14s ease, box-shadow 0.16s ease;
}
.dscg-track[data-auto="true"] .dscg-knob { opacity: 0; }
.dscg-track[data-auto="false"][data-gear="1000000"] .dscg-knob {
  box-shadow: 0 0 12px rgba(147, 197, 253, 0.85), 0 0 0 1.5px rgba(219, 234, 254, 0.9), 0 1px 5px rgba(15, 23, 42, 0.25);
}
.dscg-track[data-dragging="true"] .dscg-knob { transition: none; }

.dscg-auto-text {
  position: absolute;
  left: 50%;
  top: 0;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #15803d;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.01em;
  transform: translateX(-50%);
  pointer-events: none;
}

.dscg-presets {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 2px -4px 0;
}
.dscg-preset {
  appearance: none;
  border: 0;
  background: transparent;
  padding: 3px 0;
  border-radius: 6px;
  color: rgba(15, 23, 42, 0.45);
  font: inherit;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: center;
  cursor: pointer;
  transition: color 0.14s ease, background-color 0.14s ease, opacity 0.14s ease;
}
.dscg-preset:hover:not(:disabled) { background: rgba(15, 23, 42, 0.04); color: rgba(15, 23, 42, 0.72); }
.dscg-preset:disabled { cursor: default; }
.dscg-preset:disabled:not([data-auto-current="true"]) { color: rgba(15, 23, 42, 0.4); opacity: 1; }
.dscg-preset[data-active="true"]:not(:disabled) { font-weight: 600; }
.dscg-popover[data-auto="false"] .dscg-preset[data-active="true"][data-gear="300000"] { color: #0284c7; }
.dscg-popover[data-auto="false"] .dscg-preset[data-active="true"][data-gear="600000"] { color: #2563eb; }
.dscg-popover[data-auto="false"] .dscg-preset[data-active="true"][data-gear="1000000"] { color: #1d4ed8; }
.dscg-preset[data-auto-current="true"] {
  color: #16a34a;
  opacity: 1;
  font-weight: 600;
}

.dscg-divider {
  height: 1px;
  background: rgba(15, 23, 42, 0.07);
  margin: 8px -2px;
}
.dscg-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 2px;
}
.dscg-switch-label {
  color: rgba(15, 23, 42, 0.86);
  font-size: 13px;
}
.dscg-switch-sub {
  display: block;
  margin-top: 1px;
  color: rgba(15, 23, 42, 0.42);
  font-size: 11px;
}
.dscg-switch {
  appearance: none;
  position: relative;
  flex: none;
  width: 32px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.16);
  cursor: pointer;
  transition: background-color 0.16s ease;
}
.dscg-switch[data-on="true"] { background: #22c55e; }
.dscg-switch-row[data-kind="override"] .dscg-switch[data-on="true"] { background: #3b82f6; }
.dscg-switch::after {
  content: "";
  position: absolute;
  left: 2px;
  top: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.22);
  transition: transform 0.16s ease;
}
.dscg-switch[data-on="true"]::after { transform: translateX(14px); }
.dscg-status {
  margin: 7px 2px 0;
  color: rgba(15, 23, 42, 0.45);
  font-size: 11px;
  line-height: 1.45;
}
.dscg-status[data-tone="warn"] { color: #b45309; }
@media (prefers-reduced-motion: reduce) {
  .dscg-btn, .dscg-knob, .dscg-popover, .dscg-switch, .dscg-switch::after { transition: none; }
}
`;

      function indexOfGear(gear) {
        const i = GEARS.indexOf(gear);
        return i >= 0 ? i : 0;
      }

      function clampIndex(i) {
        if (!Number.isFinite(i)) return 0;
        return Math.max(0, Math.min(GEARS.length - 1, Math.round(i)));
      }

      async function fetchState(sessionId, signal) {
        const res = await fetch(`${API_BASE}/state?sessionId=${encodeURIComponent(sessionId)}`, {
          credentials: 'same-origin',
          signal,
        });
        if (!res.ok) throw new Error(`state http ${res.status}`);
        return res.json();
      }

      async function postPatch(sessionId, patch) {
        const res = await fetch(`${API_BASE}/set`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, ...patch }),
        });
        if (!res.ok) throw new Error(`set http ${res.status}`);
        return res.json();
      }

      function formatTokensShort(n) {
        if (!Number.isFinite(n) || n <= 0) return '';
        if (n >= 1000000) return `${(n / 1000000).toFixed(n % 1000000 === 0 ? 0 : 1)}M`;
        if (n >= 1000) return `${Math.round(n / 1000)}K`;
        return String(n);
      }

      function isVisibleElement(el) {
        if (!(el instanceof HTMLElement)) return false;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        const openAttr = el.getAttribute('data-open');
        if (openAttr !== null) return openAttr === 'true' && cs.visibility === 'visible';
        return cs.visibility === 'visible' && el.getClientRects().length > 0;
      }

      function isClaudeEffortOpen() {
        const pop = document.querySelector('.dsh-claude-effort-popover[data-open="true"]');
        return pop ? isVisibleElement(pop) : false;
      }

      function findClaudeSeat() {
        const seats = document.querySelectorAll('.dsh-claude-model-seat');
        for (const seat of seats) {
          if (!isVisibleElement(seat)) continue;
          const effort = seat.querySelector(':scope > .dsh-claude-model-seat-effort');
          if (effort) return { seat, effort };
        }
        return null;
      }

      function hash01(a, b, seed) {
        let x = Math.imul(a + 1, 2654435761) ^ Math.imul(b + 1, 2246822519) ^ Math.imul(seed + 1, 3266489917);
        x = Math.imul(x ^ (x >>> 15), 2246822519);
        x ^= x >>> 13;
        return (x >>> 0) / 4294967296;
      }

      function smoothstep(edge0, edge1, x) {
        const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
        return t * t * (3 - 2 * t);
      }

      /**
       * Deep-blue pixel particle matrix (1M manual mode only). Mounts only while
       * the popover is open on 1M; cancels rAF on unmount / tab hidden / reduced
       * motion (renders one static frame instead).
       */
      function ParticleField() {
        const canvasRef = React.useRef(null);

        React.useEffect(() => {
          const canvas = canvasRef.current;
          if (!canvas || typeof canvas.getContext !== 'function') return undefined;
          const ctx = canvas.getContext('2d');
          if (!ctx) return undefined;

          const reduceQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
          let reduced = Boolean(reduceQuery?.matches);
          let rafId = 0;
          let startTime = 0;
          let lastWidth = 0;
          let lastHeight = 0;
          let lastDpr = 0;
          let blocks = [];

          // Royal blue -> icy white-blue palette: dark enough to read on the
          // white left side, bright enough to glow on the deep-blue right side.
          const base = [29, 78, 216];
          const flash = [224, 242, 254];
          const palette = new Array(256);
          for (let i = 0; i < 256; i++) {
            const t = i / 255;
            const r = Math.round(base[0] + (flash[0] - base[0]) * t);
            const g = Math.round(base[1] + (flash[1] - base[1]) * t);
            const b = Math.round(base[2] + (flash[2] - base[2]) * t);
            palette[i] = `rgb(${r} ${g} ${b})`;
          }

          function rebuild(widthCss, heightCss, dpr) {
            const w = Math.max(1, Math.round(widthCss * dpr));
            const hgt = Math.max(1, Math.round(heightCss * dpr));
            canvas.width = w;
            canvas.height = hgt;
            canvas.style.width = `${widthCss}px`;
            canvas.style.height = `${heightCss}px`;
            lastWidth = widthCss;
            lastHeight = heightCss;
            lastDpr = dpr;

            const rows = 2;
            const padX = 3 * dpr;
            const rowGap = hgt - 8 * dpr;
            const cellH = rowGap / rows;
            const size = Math.max(2, Math.floor(Math.min(cellH * 0.64, 3.8 * dpr)));
            const step = size + Math.max(1, Math.round(2.3 * dpr));
            const cols = Math.max(1, Math.floor((w - padX * 2 - size) / step) + 1);
            const totalSpan = (cols - 1) * step + size;
            const startX = Math.floor((w - totalSpan) / 2);
            const offsetY = Math.floor((hgt - ((rows - 1) * cellH + size)) / 2);
            blocks = [];
            for (let r = 0; r < rows; r++) {
              for (let c = 0; c < cols; c++) {
                const frac = cols > 1 ? c / (cols - 1) : 1;
                blocks.push({
                  x: startX + c * step,
                  y: offsetY + r * cellH,
                  size,
                  fade: smoothstep(0.03, 0.8, frac),
                  peak: 0.45 + hash01(r, c, 1) * 0.55,
                  flashDelay: hash01(r, c, 2) * 2.4 + frac * 0.9,
                  flashDur: 2.2 + hash01(r, c, 3) * 1.4,
                  entrance: (1 - frac) * 0.3 + hash01(r, c, 4) * 0.06,
                  phase: hash01(r, c, 5) * Math.PI * 2,
                });
              }
            }
          }

          function drawFrame(now) {
            if (!startTime) startTime = now;
            const t = reduced ? 10 : (now - startTime) / 1000;
            const w = canvas.width;
            const hgt = canvas.height;
            if (!w || !hgt) return;
            ctx.clearRect(0, 0, w, hgt);
            const firstSize = blocks[0]?.size || 4;
            const radius = Math.max(1, Math.min(2 * lastDpr, Math.round(firstSize * 0.35)));
            for (const b of blocks) {
              const enter = smoothstep(b.entrance, b.entrance + 0.42, t);
              if (enter <= 0) continue;
              let shimmer = 0.5 + 0.5 * Math.sin(t * 2.1 + b.phase);
              shimmer = shimmer * shimmer;
              const local = ((t - b.flashDelay) % b.flashDur + b.flashDur) % b.flashDur / b.flashDur;
              const flashPulse = local < 0.18 ? Math.sin((local / 0.18) * Math.PI) * 0.85 : 0;
              const intensity = Math.min(1, (0.28 + shimmer * 0.45 + flashPulse) * b.peak);
              const alpha = (0.5 + 0.5 * b.fade) * enter * (0.45 + 0.5 * intensity);
              if (alpha < 0.02) continue;
              ctx.globalAlpha = alpha;
              ctx.fillStyle = palette[Math.round(intensity * 255)];
              ctx.beginPath();
              if (typeof ctx.roundRect === 'function') ctx.roundRect(b.x, b.y, b.size, b.size, radius);
              else ctx.rect(b.x, b.y, b.size, b.size);
              ctx.fill();
            }
            ctx.globalAlpha = 1;
          }

          function loop(now) {
            rafId = 0;
            if (document.visibilityState === 'hidden') return;
            drawFrame(now);
            if (!reduced) rafId = window.requestAnimationFrame(loop);
          }

          function kick() {
            if (rafId) {
              window.cancelAnimationFrame(rafId);
              rafId = 0;
            }
            if (document.visibilityState === 'hidden') return;
            if (reduced) drawFrame(startTime + 10000);
            else rafId = window.requestAnimationFrame(loop);
          }

          function syncSize() {
            const parent = canvas.parentElement;
            const widthCss = parent?.clientWidth || 240;
            const heightCss = parent?.clientHeight || 26;
            const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
            if (widthCss !== lastWidth || heightCss !== lastHeight || dpr !== lastDpr) {
              rebuild(widthCss, heightCss, dpr);
              if (reduced) drawFrame(startTime + 10000);
            }
          }

          syncSize();
          kick();

          const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => syncSize()) : null;
          if (ro && canvas.parentElement) ro.observe(canvas.parentElement);

          const onVis = () => kick();
          const onMotion = (ev) => {
            reduced = Boolean(ev.matches);
            kick();
          };
          document.addEventListener('visibilitychange', onVis);
          reduceQuery?.addEventListener?.('change', onMotion);

          return () => {
            if (rafId) window.cancelAnimationFrame(rafId);
            rafId = 0;
            ro?.disconnect();
            document.removeEventListener('visibilitychange', onVis);
            reduceQuery?.removeEventListener?.('change', onMotion);
            canvas.width = 0;
            canvas.height = 0;
          };
        }, []);

        return h('div', { className: 'dscg-particle-layer', 'aria-hidden': 'true' },
          h('canvas', { ref: canvasRef, className: 'dscg-particle-canvas' }),
        );
      }

      // Survives React remount between draft composer and first real session;
      // scoped to one factory load so hot-disable/reload always resets it.
      let pendingDraftPatch = null;

      function ContextGearControl({ sessionId: rawSessionId }) {
        // On the "new session" welcome composer, DSH has not assigned a session
        // id yet. Keep the button mounted (using draft key "__new__") and carry
        // any draft adjustments over to the real session id on first turn.
        const sessionId = typeof rawSessionId === 'string' && rawSessionId !== '' ? rawSessionId : '__new__';
        const [state, setState] = React.useState(null);
        const [open, setOpen] = React.useState(false);
        const [anchorEl, setAnchorEl] = React.useState(null);
        const [pos, setPos] = React.useState({ left: -9999, top: -9999 });
        const [spanPx, setSpanPx] = React.useState(DEFAULT_SPAN);
        const [ready, setReady] = React.useState(false);
        const [dragIndex, setDragIndex] = React.useState(null);

        const btnRef = React.useRef(null);
        const popRef = React.useRef(null);
        const trackRef = React.useRef(null);
        const stateRef = React.useRef(state);
        const openRef = React.useRef(open);
        const dragRef = React.useRef(null);
        stateRef.current = state;
        openRef.current = open;

        const applyServer = React.useCallback((data) => {
          if (!data || data.ok === false) return;
          setState({
            gear: data.gear,
            gearLabel: data.gearLabel,
            manualGear: data.manualGear,
            autoGear: data.autoGear,
            overrideEnabled: data.overrideEnabled !== false,
            auto: data.auto === true,
            gearLocked: data.gearLocked === true,
            safetyWindow: data.safetyWindow ?? null,
            autoCeiling: data.autoCeiling ?? 1000000,
            usedTokens: data.usedTokens ?? null,
            effectiveWindow: data.effectiveWindow ?? null,
            overrideWindow: data.overrideWindow ?? null,
            catalogWindow: data.catalogWindow ?? null,
            autoNote: data.autoNote ?? null,
          });
        }, []);

        const refresh = React.useCallback(async () => {
          try {
            const data = await fetchState(sessionId);
            applyServer(data);
          } catch {
            /* keep last known state on transient error */
          }
        }, [sessionId, applyServer]);

        React.useEffect(() => {
          let cancelled = false;
          setState(null);
          setOpen(false);
          (async () => {
            const draft = sessionId !== '__new__' ? pendingDraftPatch : null;
            if (draft) pendingDraftPatch = null;
            try {
              if (draft) {
                const data = await postPatch(sessionId, draft);
                postPatch('__new__', { reset: true }).catch(() => {});
                if (!cancelled) applyServer(data);
                return;
              }
            } catch {
              /* fall through to normal fetch */
            }
            try {
              const data = await fetchState(sessionId);
              if (!cancelled) applyServer(data);
            } catch {
              /* keep last known state on transient error */
            }
          })();
          const onVis = () => {
            if (document.visibilityState === 'visible' && openRef.current) refresh();
          };
          document.addEventListener('visibilitychange', onVis);
          return () => {
            cancelled = true;
            document.removeEventListener('visibilitychange', onVis);
          };
        }, [sessionId, refresh, applyServer]);

        // Maintain a single seat anchor right after .dsh-claude-model-seat-effort.
        // dsh-claude-style only manages its own model/effort direct children and
        // never reorders extra siblings, so this stays between Low and ring.
        React.useEffect(() => {
          let anchor = null;
          let scheduled = false;

          const sync = () => {
            scheduled = false;
            const found = findClaudeSeat();
            if (found) {
              const { seat, effort } = found;
              if (!anchor) {
                anchor = document.createElement('span');
                anchor.className = 'dscg-seat-slot';
                anchor.setAttribute('data-dscg-anchor', '1');
              }
              if (anchor.parentNode !== seat || anchor.previousElementSibling !== effort) {
                if (effort.nextSibling) seat.insertBefore(anchor, effort.nextSibling);
                else seat.appendChild(anchor);
              }
              setAnchorEl((prev) => (prev === anchor ? prev : anchor));
            } else {
              if (anchor && anchor.parentNode) anchor.remove();
              setAnchorEl((prev) => (prev === null ? prev : null));
            }
          };

          const schedule = () => {
            if (scheduled) return;
            scheduled = true;
            queueMicrotask(sync);
          };

          sync();
          const obs = new MutationObserver(schedule);
          obs.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class', 'style', 'hidden', 'data-open', 'data-visible'],
          });
          const timer = window.setInterval(sync, 1500);

          return () => {
            obs.disconnect();
            window.clearInterval(timer);
            if (anchor && anchor.parentNode) anchor.remove();
          };
        }, []);

        const measurePopover = React.useCallback(() => {
          const btn = btnRef.current;
          const pop = popRef.current;
          if (!btn || !pop) return;
          const r = btn.getBoundingClientRect();
          const w = pop.offsetWidth || 272;
          const hgt = pop.offsetHeight || 210;
          const vw = window.innerWidth || 1280;
          let left = r.right - w;
          left = Math.max(8, Math.min(left, vw - w - 8));
          let top = r.top - hgt - 8;
          if (top < 8) top = r.bottom + 8;
          setPos({ left: Math.round(left), top: Math.round(top) });
          const trackW = trackRef.current?.getBoundingClientRect().width;
          if (trackW && trackW > 40) setSpanPx(Math.max(1, Math.round((trackW - 16) * 100) / 100));
          setReady(true);
        }, []);

        React.useLayoutEffect(() => {
          if (!open) {
            setReady(false);
            setDragIndex(null);
            return undefined;
          }
          measurePopover();
          const onResize = () => measurePopover();
          const onScroll = (ev) => {
            if (popRef.current && popRef.current.contains(ev.target)) return;
            measurePopover();
          };
          window.addEventListener('resize', onResize);
          window.addEventListener('scroll', onScroll, true);
          let ro = null;
          if (typeof ResizeObserver === 'function' && popRef.current) {
            ro = new ResizeObserver(() => measurePopover());
            ro.observe(popRef.current);
          }
          return () => {
            window.removeEventListener('resize', onResize);
            window.removeEventListener('scroll', onScroll, true);
            ro?.disconnect();
          };
        }, [open, anchorEl, measurePopover, state]);

        React.useEffect(() => {
          if (!open) return undefined;

          const onPointerDown = (ev) => {
            const target = ev.target;
            if (!(target instanceof Node)) return;
            if (popRef.current?.contains(target)) return;
            if (btnRef.current?.contains(target)) return;
            setOpen(false);
          };

          // Capture Escape at window BEFORE host handlers can abort generation.
          const onKeyDownCapture = (ev) => {
            if (ev.key !== 'Escape') return;
            ev.preventDefault();
            ev.stopPropagation();
            if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
            dragRef.current = null;
            setDragIndex(null);
            setOpen(false);
            btnRef.current?.focus?.();
          };

          // Yield immediately if dsh-claude-style effort popover opens.
          let yieldScheduled = false;
          const obs = new MutationObserver(() => {
            if (yieldScheduled) return;
            yieldScheduled = true;
            queueMicrotask(() => {
              yieldScheduled = false;
              if (isClaudeEffortOpen()) setOpen(false);
            });
          });
          obs.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['data-open', 'class', 'style'],
          });

          document.addEventListener('pointerdown', onPointerDown, true);
          window.addEventListener('keydown', onKeyDownCapture, true);
          return () => {
            document.removeEventListener('pointerdown', onPointerDown, true);
            window.removeEventListener('keydown', onKeyDownCapture, true);
            obs.disconnect();
          };
        }, [open]);

        React.useEffect(() => {
          if (!open) return undefined;
          refresh();
          const t = window.setInterval(() => {
            if (!dragRef.current) refresh();
          }, 4000);
          const onFocus = () => { if (!dragRef.current) refresh(); };
          window.addEventListener('focus', onFocus);
          return () => {
            window.clearInterval(t);
            window.removeEventListener('focus', onFocus);
          };
        }, [open, refresh]);

        const sendPatch = React.useCallback(async (patch) => {
          const prev = stateRef.current;
          if (!prev) return;
          // Never send manual gear while Auto is on (client mirror of host lock).
          if (patch && patch.gear !== undefined && prev.auto) return;

          const optimistic = { ...prev, ...patch };
          if (patch.gear !== undefined) {
            optimistic.gear = patch.gear;
            optimistic.gearLabel = LABELS[patch.gear] || prev.gearLabel;
            optimistic.autoGear = patch.gear;
          }
          if (sessionId === '__new__') {
            pendingDraftPatch = { ...(pendingDraftPatch || {}), ...patch };
          }
          setState(optimistic);
          try {
            const data = await postPatch(sessionId, patch);
            applyServer(data);
          } catch {
            setState(prev);
          }
        }, [sessionId, applyServer]);

        const indexForClientX = React.useCallback((clientX) => {
          const track = trackRef.current;
          if (!track) return 0;
          const rect = track.getBoundingClientRect();
          const span = Math.max(1, rect.width - 16);
          const rel = clientX - rect.left - 8;
          const ratio = rel / span;
          return clampIndex(Math.round(ratio * (GEARS.length - 1)));
        }, []);

        const pickIndex = React.useCallback((index) => {
          const cur = stateRef.current;
          if (!cur || cur.auto) return; // locked in Auto
          const idx = clampIndex(index);
          const gear = GEARS[idx];
          if (gear !== cur.gear || !cur.overrideEnabled) {
            sendPatch({ gear, overrideEnabled: true });
          }
        }, [sendPatch]);

        const onTrackPointerDown = React.useCallback((ev) => {
          if (ev.button !== 0) return;
          const cur = stateRef.current;
          // Locked in Auto: no capture, no movement, no gear change.
          if (cur?.auto) {
            ev.preventDefault();
            return;
          }
          ev.preventDefault();
          // Deliberately DO NOT stopPropagation: dsh-claude-style's native
          // outside-click handler must still see pointerdown to close its popover.
          const track = trackRef.current;
          try { track?.setPointerCapture?.(ev.pointerId); } catch { /* ignore */ }
          const idx = indexForClientX(ev.clientX);
          dragRef.current = { pointerId: ev.pointerId, startX: ev.clientX };
          setDragIndex(idx);
        }, [indexForClientX]);

        const onTrackPointerMove = React.useCallback((ev) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== ev.pointerId) return;
          if (stateRef.current?.auto) return;
          setDragIndex(indexForClientX(ev.clientX));
        }, [indexForClientX]);

        const endDrag = React.useCallback((ev, cancelled) => {
          const drag = dragRef.current;
          if (!drag || (ev.pointerId !== undefined && drag.pointerId !== ev.pointerId)) return;
          const track = trackRef.current;
          try {
            if (track?.hasPointerCapture?.(drag.pointerId)) track.releasePointerCapture(drag.pointerId);
          } catch { /* ignore */ }
          dragRef.current = null;
          const idx = indexForClientX(ev.clientX ?? track?.getBoundingClientRect().left ?? 0);
          setDragIndex(null);
          if (!cancelled && !stateRef.current?.auto) pickIndex(idx);
        }, [indexForClientX, pickIndex]);

        const onTrackKeyDown = React.useCallback((ev) => {
          const cur = stateRef.current;
          if (cur?.auto) return; // locked in Auto
          const curIdx = indexOfGear(cur?.gear);
          let next = curIdx;
          if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') next = Math.max(0, curIdx - 1);
          else if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') next = Math.min(GEARS.length - 1, curIdx + 1);
          else if (ev.key === 'Home') next = 0;
          else if (ev.key === 'End') next = GEARS.length - 1;
          else return;
          ev.preventDefault();
          ev.stopPropagation();
          pickIndex(next);
        }, [pickIndex]);

        const sessionIdRef = React.useRef(sessionId);
        sessionIdRef.current = sessionId;
        React.useEffect(() => {
          window.__dshContextGear = {
            version: '0.2.0',
            getState: () => (stateRef.current ? { ...stateRef.current, sessionId: sessionIdRef.current } : null),
            getButtonCount: () => document.querySelectorAll('.dscg-btn').length,
            isSeatMode: () => Boolean(document.querySelector('[data-dscg-anchor="1"] .dscg-btn')),
            isPopoverOpen: () => Boolean(document.querySelector('[data-dscg-popover="1"]')),
            isAutoLocked: () => document.querySelector('.dscg-track')?.getAttribute('data-auto') === 'true',
          };
          return () => {
            try { delete window.__dshContextGear; } catch { /* ignore */ }
          };
        }, []);

        const label = state?.gearLabel ?? '300K';
        const isAuto = state?.auto !== false; // default true
        const overrideOn = state?.overrideEnabled !== false;
        const safetyCap = Boolean(
          overrideOn && isAuto && state?.safetyWindow && state.safetyWindow < state.gear,
        );

        const btnAria = !overrideOn
          ? `上下文窗口 ${label}（临时窗口已关闭，点击打开面板）`
          : isAuto
            ? `上下文窗口 ${label}（Auto 自动调节中，仅当前会话生效），点击打开面板`
            : `上下文窗口 ${label}（手动模式，仅当前会话生效），点击打开面板`;

        let titleText = `上下文窗口 ${label} · 当前会话临时窗口（重启 DSH 后恢复默认）`;
        if (state?.catalogWindow) {
          titleText = `上下文窗口 ${label} · 模型默认窗口 ${formatTokensShort(state.catalogWindow)} · 仅当前会话临时生效`;
        }
        if (overrideOn && isAuto) titleText += safetyCap ? '（Auto 保护限幅中）' : '（Auto 自动调节中）';
        if (overrideOn && !isAuto) titleText += '（手动模式）';

        const buttonNode = h('button', {
          ref: btnRef,
          type: 'button',
          className: 'dscg-btn',
          'data-open': open ? 'true' : 'false',
          'data-auto': isAuto ? 'true' : 'false',
          'data-muted': !overrideOn ? 'true' : 'false',
          'data-override': overrideOn ? 'true' : 'false',
          'data-gear': String(state?.gear ?? 300000),
          'aria-label': btnAria,
          'aria-haspopup': 'dialog',
          'aria-expanded': open ? 'true' : 'false',
          title: titleText,
          onClick: () => setOpen((prevOpen) => !prevOpen),
        },
          h('span', { className: 'dscg-label' }, label),
          overrideOn && isAuto
            ? h('span', {
                className: 'dscg-dot',
                'data-kind': safetyCap ? 'safety' : 'auto',
                'aria-hidden': 'true',
              })
            : null,
        );

        let statusText = '';
        let statusTone = 'normal';
        const catalogShort = state?.catalogWindow ? formatTokensShort(state.catalogWindow) : '';
        const effShort = state?.overrideWindow
          ? formatTokensShort(state.overrideWindow)
          : state?.effectiveWindow
            ? formatTokensShort(state.effectiveWindow)
            : label;
        if (!overrideOn) {
          statusText = `临时窗口已关闭：跟随模型默认窗口${catalogShort ? `（${catalogShort}）` : ''}`;
        } else if (isAuto) {
          if (safetyCap) {
            statusText = `${state.autoNote || `已在 ${label} 内限幅`} · 实际窗口 ${effShort}`;
            statusTone = 'warn';
          } else if (state?.autoNote) {
            statusText = state.autoNote;
            statusTone = 'warn';
          } else {
            statusText = `Auto 已锁定滑块 · 当前生效 ${effShort}${catalogShort ? `（模型默认 ${catalogShort}）` : ''}，关自动可手动滑`;
          }
        } else if (state?.catalogWindow && state.gear > state.catalogWindow) {
          statusText = `手动 ${label} 高于模型默认窗口 ${catalogShort}：超上游真实上限会报错，开 Auto 可自动降档`;
          statusTone = 'warn';
        } else if (state?.catalogWindow && state.gear < state.catalogWindow) {
          statusText = `手动 ${label} 低于模型默认 ${catalogShort}：提前压缩省额度，仅当前会话生效`;
        } else if (!state?.catalogWindow && state?.gear > 300000) {
          statusText = `手动 ${label} 仅当前会话生效：若超出上游真实窗口上限会报错`;
          statusTone = 'warn';
        } else {
          statusText = `手动 ${label} 仅当前会话生效：不改模型默认窗口配置`;
        }

        const shownIdx = dragIndex !== null ? dragIndex : indexOfGear(state?.gear);
        const knobX = Math.round((shownIdx / (GEARS.length - 1)) * spanPx * 100) / 100;

        const popover = open
          ? createPortal(
              h('div', {
                ref: popRef,
                className: 'dscg-popover',
                'data-dscg-popover': '1',
                'data-ready': ready ? 'true' : 'false',
                'data-auto': isAuto ? 'true' : 'false',
                'data-gear': String(state?.gear ?? 300000),
                role: 'dialog',
                'aria-label': '上下文窗口设置',
                style: { left: `${pos.left}px`, top: `${pos.top}px` },
              },
                h('div', { className: 'dscg-head' },
                  h('span', { className: 'dscg-title' }, '上下文窗口'),
                  isAuto
                    ? h('span', { className: 'dscg-value' },
                        h('span', { className: 'dscg-value-auto' }, 'Auto'),
                        h('span', { className: 'dscg-value-cur' }, ` · ${label}`),
                      )
                    : h('span', { className: 'dscg-value' }, label),
                ),
                h('div', { className: 'dscg-ends' },
                  h('span', null, '省额度'),
                  h('span', null, '长上下文'),
                ),
                h('div', { className: 'dscg-track-wrap' },
                  h('div', {
                    ref: trackRef,
                    className: 'dscg-track',
                    'data-auto': isAuto ? 'true' : 'false',
                    'data-gear': String(state?.gear ?? 300000),
                    'data-dragging': dragIndex !== null ? 'true' : 'false',
                    role: 'slider',
                    tabIndex: isAuto ? -1 : 0,
                    'aria-label': '上下文窗口',
                    'aria-disabled': isAuto ? 'true' : 'false',
                    'aria-valuemin': 1,
                    'aria-valuemax': GEARS.length,
                    'aria-valuenow': shownIdx + 1,
                    'aria-valuetext': isAuto ? `Auto（当前 ${label}）` : label,
                    onPointerDown: onTrackPointerDown,
                    onPointerMove: onTrackPointerMove,
                    onPointerUp: (ev) => endDrag(ev, false),
                    onPointerCancel: (ev) => endDrag(ev, true),
                    onKeyDown: onTrackKeyDown,
                  },
                    h('div', { className: 'dscg-track-hit' }),
                    h('div', { className: 'dscg-fill' }),
                    !isAuto && (state?.gear === 1000000) ? h(ParticleField) : null,
                    h('div', { className: 'dscg-ticks', 'aria-hidden': 'true' },
                      [0, 0.5, 1].map((ratio, i) =>
                        h('span', {
                          key: i,
                          className: 'dscg-tick',
                          style: { left: `calc(${ratio * 100}% + ${(0.5 - ratio) * 16}px)` },
                        }),
                      ),
                    ),
                    h('div', {
                      className: 'dscg-knob',
                      style: { translate: `${knobX}px`, opacity: isAuto ? 0 : 1 },
                    }),
                    isAuto ? h('div', { className: 'dscg-auto-text' }, 'Auto') : null,
                  ),
                ),
                h('div', { className: 'dscg-presets' },
                  [
                    { label: '300K', gear: 300000 },
                    { label: '600K', gear: 600000 },
                    { label: '1M', gear: 1000000 },
                  ].map((p, i) =>
                    h('button', {
                      key: p.label,
                      type: 'button',
                      className: 'dscg-preset',
                      'data-gear': String(p.gear),
                      'data-active': state?.gear === p.gear ? 'true' : 'false',
                      'data-auto-current': isAuto && state?.gear === p.gear ? 'true' : 'false',
                      'aria-label': `切换到 ${p.label}`,
                      'aria-pressed': state?.gear === p.gear ? 'true' : 'false',
                      disabled: isAuto,
                      onClick: () => {
                        if (isAuto) return;
                        pickIndex(i);
                      },
                    }, p.label),
                  ),
                ),
                h('div', { className: 'dscg-divider' }),
                h('div', { className: 'dscg-switch-row', 'data-kind': 'auto' },
                  h('div', null,
                    h('span', { className: 'dscg-switch-label' }, '自动调节'),
                    h('span', { className: 'dscg-switch-sub' }, isAuto ? 'Auto 自动选档，锁定手动滑块' : '已关闭，可手动滑 300K / 600K / 1M'),
                  ),
                  h('button', {
                    type: 'button',
                    className: 'dscg-switch',
                    role: 'switch',
                    'aria-label': '自动调节',
                    'aria-checked': isAuto ? 'true' : 'false',
                    'data-on': isAuto ? 'true' : 'false',
                    onClick: () => {
                      setDragIndex(null);
                      sendPatch({ auto: !isAuto });
                    },
                  }),
                ),
                h('div', { className: 'dscg-switch-row', 'data-kind': 'override' },
                  h('div', null,
                    h('span', { className: 'dscg-switch-label' }, '本会话临时窗口'),
                    h('span', { className: 'dscg-switch-sub' }, '只影响当前会话，不改模型默认窗口'),
                  ),
                  h('button', {
                    type: 'button',
                    className: 'dscg-switch',
                    role: 'switch',
                    'aria-label': '本会话临时窗口',
                    'aria-checked': overrideOn ? 'true' : 'false',
                    'data-on': overrideOn ? 'true' : 'false',
                    onClick: () => sendPatch({ overrideEnabled: !overrideOn }),
                  }),
                ),
                h('div', { className: 'dscg-status', 'data-tone': statusTone }, statusText),
              ),
              document.body,
            )
          : null;

        // Exactly ONE button in the DOM: either in the seat anchor or inline in slot.
        const placement = anchorEl
          ? createPortal(buttonNode, anchorEl)
          : h('span', { className: 'dscg-inline-wrap', 'data-dscg-inline': '1' }, buttonNode);

        return h(React.Fragment, null, placement, popover);
      }

      function apply(ctx) {
        const styleEl = document.createElement('style');
        styleEl.setAttribute(STYLE_ATTR, '1');
        styleEl.textContent = CSS;
        (document.head || document.documentElement).appendChild(styleEl);

        ctx.inject(['slots'], (slotsCtx) => {
          const slots = slotsCtx.slots;
          if (!slots) return;
          return slots.inject(SLOT, () => {
            const dispose = slots.register(
              { name: SLOT, id: PLUGIN_ID, order: 90 },
              (slotProps) => {
                const sid = slotProps?.sessionId ?? slotProps?.session?.id;
                return h(ContextGearControl, { sessionId: sid });
              },
            );
            return () => {
              try { dispose?.(); } catch { /* ignore */ }
            };
          });
        });

        ctx.effect(() => () => {
          // React owns every .dscg-* node via slots/portal; removing them manually
          // before React unmounts causes removeChild NotFoundError crashes.
          try { styleEl.remove(); } catch { /* ignore */ }
        });
      }

      return { name: PLUGIN_ID, apply };
    },
  });
}
