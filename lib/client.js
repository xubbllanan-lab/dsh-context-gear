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
      // Pointer detent mapping: integer detent index the pointer currently points at (midpoint boundaries).
      // Always integer -> lever is only ever sent to posToX(idx, span), never parked between detents.
      function dragDetentIndex(clientX, trackLeft, trackWidth, maxIdx) {
        if (maxIdx <= 0) return 0;
        const sp = Math.max(1, trackWidth - 16);
        const rel = clientX - trackLeft - 8;
        if (rel <= 0) return 0;
        if (rel >= sp) return maxIdx;
        return Math.max(0, Math.min(maxIdx, Math.round(rel / sp * maxIdx)));
      }
      const SNAP_RING_COLORS = ['#087856', '#067793', '#0a3099'];
      const LAST_POS = GEARS.length - 1; // 3 manual gears -> detent positions 0..2 (Auto removed)

      function clampNum(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
      function posToX(pos, span) { return (clampNum(pos, 0, LAST_POS) / LAST_POS) * Math.max(1, span); }

      function prefersReducedMotion() {
        try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
      }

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
  position: relative;
  z-index: 2;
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
  position: relative;
  z-index: 2;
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
  cursor: url("data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2232%22%20height%3D%2232%22%20viewBox%3D%220%200%2032%2032%22%3E%3Cpath%20d%3D%22M11.5%2014.5%20L10.4%208.4%20C10.1%206.6%2012.5%206.2%2012.9%207.9%20L13.5%2011.2%20L13.3%205.6%20C13.25%203.8%2015.65%203.8%2015.7%205.6%20L15.8%2010.8%20L16.2%205.2%20C16.3%203.5%2018.6%203.7%2018.5%205.4%20L18.3%2011.2%20L19.1%207.2%20C19.45%205.6%2021.65%206.05%2021.3%207.7%20L20.4%2014.8%20L22.3%2013.2%20C23.4%2012.25%2024.8%2013.65%2023.8%2014.7%20L20.6%2018.8%20C19.1%2020.9%2017.1%2022.3%2014.2%2022.3%20C11.1%2022.3%209.0%2020.4%208.6%2017.6%20L8.1%2013.8%20C7.9%2012.2%2010.1%2012.0%2010.5%2013.5%20Z%22%20fill%3D%22%23ffffff%22%20stroke%3D%22%23000000%22%20stroke-width%3D%222.2%22%20stroke-linejoin%3D%22round%22%20stroke-linecap%3D%22round%22%2F%3E%3Cpath%20d%3D%22M13.5%2011.2%20L13.7%2014.2%20M15.8%2010.8%20L15.9%2014.0%20M18.3%2011.2%20L18.0%2014.2%22%20fill%3D%22none%22%20stroke%3D%22%23000000%22%20stroke-width%3D%221.5%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E") 16 12, grab !important;
  touch-action: none;
  border-radius: 8px;
  outline: none;
  user-select: none;
}
.dscg-track[data-dragging="true"] { cursor: url("data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2232%22%20height%3D%2232%22%20viewBox%3D%220%200%2032%2032%22%3E%3Cpath%20d%3D%22M10.2%2015.2%20C9.6%2013.5%209.8%2010.8%2011.2%209.8%20C12.0%208.5%2013.2%208.0%2014.6%208.0%20L18.8%208.2%20C20.6%208.3%2021.9%209.7%2022.1%2011.4%20L22.5%2016.5%20C22.3%2020.3%2019.7%2022.8%2015.5%2022.8%20C11.8%2022.8%208.6%2020.6%207.8%2017.5%20C7.3%2015.5%207.7%2013.2%208.8%2012.6%20C9.5%2012.2%2010.2%2012.7%2010.2%2013.6%20Z%22%20fill%3D%22%23ffffff%22%20stroke%3D%22%23000000%22%20stroke-width%3D%222.2%22%20stroke-linejoin%3D%22round%22%20stroke-linecap%3D%22round%22%2F%3E%3Cpath%20d%3D%22M12.4%2011.5%20L12.6%2015.6%20M15.4%2011.2%20L15.5%2015.6%20M18.4%2011.4%20L18.4%2015.6%22%20fill%3D%22none%22%20stroke%3D%22%23000000%22%20stroke-width%3D%221.5%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E") 16 12, grabbing !important; }
.dscg-track * { cursor: url("data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2232%22%20height%3D%2232%22%20viewBox%3D%220%200%2032%2032%22%3E%3Cpath%20d%3D%22M11.5%2014.5%20L10.4%208.4%20C10.1%206.6%2012.5%206.2%2012.9%207.9%20L13.5%2011.2%20L13.3%205.6%20C13.25%203.8%2015.65%203.8%2015.7%205.6%20L15.8%2010.8%20L16.2%205.2%20C16.3%203.5%2018.6%203.7%2018.5%205.4%20L18.3%2011.2%20L19.1%207.2%20C19.45%205.6%2021.65%206.05%2021.3%207.7%20L20.4%2014.8%20L22.3%2013.2%20C23.4%2012.25%2024.8%2013.65%2023.8%2014.7%20L20.6%2018.8%20C19.1%2020.9%2017.1%2022.3%2014.2%2022.3%20C11.1%2022.3%209.0%2020.4%208.6%2017.6%20L8.1%2013.8%20C7.9%2012.2%2010.1%2012.0%2010.5%2013.5%20Z%22%20fill%3D%22%23ffffff%22%20stroke%3D%22%23000000%22%20stroke-width%3D%222.2%22%20stroke-linejoin%3D%22round%22%20stroke-linecap%3D%22round%22%2F%3E%3Cpath%20d%3D%22M13.5%2011.2%20L13.7%2014.2%20M15.8%2010.8%20L15.9%2014.0%20M18.3%2011.2%20L18.0%2014.2%22%20fill%3D%22none%22%20stroke%3D%22%23000000%22%20stroke-width%3D%221.5%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E") 16 12, grab !important; }
.dscg-track[data-dragging="true"] * { cursor: url("data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2232%22%20height%3D%2232%22%20viewBox%3D%220%200%2032%2032%22%3E%3Cpath%20d%3D%22M10.2%2015.2%20C9.6%2013.5%209.8%2010.8%2011.2%209.8%20C12.0%208.5%2013.2%208.0%2014.6%208.0%20L18.8%208.2%20C20.6%208.3%2021.9%209.7%2022.1%2011.4%20L22.5%2016.5%20C22.3%2020.3%2019.7%2022.8%2015.5%2022.8%20C11.8%2022.8%208.6%2020.6%207.8%2017.5%20C7.3%2015.5%207.7%2013.2%208.8%2012.6%20C9.5%2012.2%2010.2%2012.7%2010.2%2013.6%20Z%22%20fill%3D%22%23ffffff%22%20stroke%3D%22%23000000%22%20stroke-width%3D%222.2%22%20stroke-linejoin%3D%22round%22%20stroke-linecap%3D%22round%22%2F%3E%3Cpath%20d%3D%22M12.4%2011.5%20L12.6%2015.6%20M15.4%2011.2%20L15.5%2015.6%20M18.4%2011.4%20L18.4%2015.6%22%20fill%3D%22none%22%20stroke%3D%22%23000000%22%20stroke-width%3D%221.5%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E") 16 12, grabbing !important; }
html:has(.dscg-track[data-dragging="true"]), html:has(.dscg-track[data-dragging="true"]) body, html:has(.dscg-track[data-dragging="true"]) body * { cursor: url("data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2232%22%20height%3D%2232%22%20viewBox%3D%220%200%2032%2032%22%3E%3Cpath%20d%3D%22M10.2%2015.2%20C9.6%2013.5%209.8%2010.8%2011.2%209.8%20C12.0%208.5%2013.2%208.0%2014.6%208.0%20L18.8%208.2%20C20.6%208.3%2021.9%209.7%2022.1%2011.4%20L22.5%2016.5%20C22.3%2020.3%2019.7%2022.8%2015.5%2022.8%20C11.8%2022.8%208.6%2020.6%207.8%2017.5%20C7.3%2015.5%207.7%2013.2%208.8%2012.6%20C9.5%2012.2%2010.2%2012.7%2010.2%2013.6%20Z%22%20fill%3D%22%23ffffff%22%20stroke%3D%22%23000000%22%20stroke-width%3D%222.2%22%20stroke-linejoin%3D%22round%22%20stroke-linecap%3D%22round%22%2F%3E%3Cpath%20d%3D%22M12.4%2011.5%20L12.6%2015.6%20M15.4%2011.2%20L15.5%2015.6%20M18.4%2011.4%20L18.4%2015.6%22%20fill%3D%22none%22%20stroke%3D%22%23000000%22%20stroke-width%3D%221.5%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E") 16 12, grabbing !important; }
.dscg-track:focus-visible {
  box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.35);
}
.dscg-track-hit {
  position: absolute;
  inset: 2px 0;
  border-radius: 8px;
  overflow: hidden;
  pointer-events: none;
  background: rgba(15, 23, 42, 0.08);
}
.dscg-matrix-clip {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  will-change: clip-path;
  clip-path: inset(0px 0px 0px 0px);
}

.dscg-particle-layer {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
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
/* Impact burst sparks: own unclipped layer over track grey bg, UNDER matrix squares & knob. */
.dscg-impact-sparks {
  position: absolute;
  left: -24px;
  top: -44px;
  width: calc(100% + 48px);
  height: 114px;
  display: block;
  z-index: 1;
  pointer-events: none;
}
.dscg-knob {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 2;
  width: 16px;
  height: 30px;
  border-radius: 5px;
  background: #ffffff;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.24), 0 0 0 1px rgba(15, 23, 42, 0.14);
  pointer-events: none;
  will-change: translate, scale;
  scale: 1;
  transition: scale 0.12s ease, box-shadow 0.16s ease;
}
.dscg-track[data-auto="false"][data-gear="1000000"] .dscg-knob {
  box-shadow: 0 0 10px rgba(147, 197, 253, 0.75), 0 0 0 1.5px rgba(219, 234, 254, 0.95), 0 1px 5px rgba(15, 23, 42, 0.25);
}
.dscg-track[data-dragging="true"] .dscg-knob { scale: 1.1; }
.dscg-snap-ring {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 22px;
  height: 34px;
  margin-left: -11px;
  margin-top: -17px;
  border-radius: 9px;
  box-sizing: border-box;
  pointer-events: none;
  opacity: 0;
}
.dscg-echo-0 {
  border: 2px solid #16a34a;
  animation: dscg-echo-ripple-0 0.30s cubic-bezier(0.16, 0.84, 0.3, 1) 0s both;
}
.dscg-echo-1 {
  border: 1.7px solid #16a34a;
  animation: dscg-echo-ripple-1 0.34s cubic-bezier(0.16, 0.84, 0.3, 1) 0.06s both;
}
.dscg-echo-2 {
  border: 1.3px solid #16a34a;
  animation: dscg-echo-ripple-2 0.38s cubic-bezier(0.16, 0.84, 0.3, 1) 0.12s both;
}
/* Ripple stays a tight pulse hugging the knob (never a big border ring). */
@keyframes dscg-echo-ripple-0 {
  0% { opacity: 0; transform: scale(0.88); }
  12% { opacity: 0.95; }
  100% { opacity: 0; transform: scale(1.16); }
}
@keyframes dscg-echo-ripple-1 {
  0% { opacity: 0; transform: scale(0.9); }
  14% { opacity: 0.6; }
  100% { opacity: 0; transform: scale(1.24); }
}
@keyframes dscg-echo-ripple-2 {
  0% { opacity: 0; transform: scale(0.92); }
  16% { opacity: 0.34; }
  100% { opacity: 0; transform: scale(1.32); }
}
@media (prefers-reduced-motion: reduce) {
  .dscg-snap-ring { display: none; }
}

.dscg-presets {
  position: relative;
  z-index: 2;
  height: 26px;
  margin: 4px 2px 0;
}
.dscg-preset {
  position: absolute;
  top: 0;
  transform: translateX(-50%);
  white-space: nowrap;
  appearance: none;
  border: 0;
  background: transparent;
  padding: 3px 6px;
  border-radius: 6px;
  color: rgba(15, 23, 42, 0.45);
  font: inherit;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: center;
  cursor: pointer;
  transition: color 0.14s ease, background-color 0.14s ease;
}
.dscg-preset:hover { background: rgba(15, 23, 42, 0.04); color: rgba(15, 23, 42, 0.72); }
.dscg-preset[data-active="true"] { font-weight: 600; }
.dscg-preset[data-kind="auto"][data-active="true"] { color: #0e8131; }
.dscg-preset[data-gear="300000"][data-active="true"] { color: #087856; }
.dscg-preset[data-gear="600000"][data-active="true"] { color: #067793; }
.dscg-preset[data-gear="1000000"][data-active="true"] { color: #0a3099; }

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

      function formatTokenUsage(n) {
        if (!Number.isFinite(n) || n <= 0) return '0K';
        if (n >= 1000000) return `${(n / 1000000).toFixed(2).replace(/\.?0+$/, '')}M`;
        return `${Math.round(n / 1000)}K`;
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

      // Separate well-mixed integer hash for the manual scrolling belt occupancy (keeps Auto's hash01 untouched).
      function beltHash01(a, b, seed) {
        let x = (Math.imul(a + 1, 374761393) + Math.imul(b + 1, 668265263) + Math.imul(seed + 1, 2147483647)) | 0;
        x = Math.imul(x ^ (x >>> 13), 1274126177);
        x ^= x >>> 16;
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
      /**
       * Round-dot matrix for ALL modes (Auto, 300K, 600K, 1M).
       * Auto: original uniform-50% pulsing green dot matrix (untouched).
       * Manual gears (300K/600K/1M): uniform-density scrolling conveyor belt of round dots —
       * every grid cell is either a dot or empty (empty shows the grey track background),
       * occupancy is uniform across the whole track & all rows (300K 30% / 600K 50% / 1M 70%),
       * all dots use the gear's fixed deep color with constant shade, enter from the right edge,
       * scroll left at constant gear speed and exit at the left edge.
       * Only runs while the popover is open; cancels rAF on unmount/mode switch/tab hidden;
       * honors prefers-reduced-motion with one static frame.
       */
      // Blink frequencies in Hz (cycles per second): Auto lowest, 1M highest, ~10x speed span.
      const MATRIX_FREQ = {
        auto: 0.85,
        '300000': 2.4,
        '600000': 4.8,
        '1000000': 8.4,
      };

      // Color spectrum from Auto (deep green) -> 1M (deep blue); 300K and 600K are intermediate transition hues.
      const MATRIX_STYLES = {
        auto: {
          deep: [12, 136, 49],
          mid: [18, 211, 76],
        },
        '300000': {
          deep: [11, 152, 110],
          mid: [18, 222, 161],
        },
        '600000': {
          deep: [7, 142, 176],
          mid: [13, 196, 242],
        },
        '1000000': {
          deep: [9, 50, 165],
          mid: [15, 72, 230],
        },
      };

      // Matrix cells are ROUND DOTS: Ø3.1px (r = 1.55) drawn with ctx.arc on a 6-row compact grid.
      const MATRIX_DOT_R = 1.55;
      const SPARK_DOT_R = 1.7; // 撞击火星圆点半径（Ø3.4）
      const TWO_PI = Math.PI * 2;

      function lerpNum(a, b, t) {
        return a + (b - a) * t;
      }

      function mixRgb(c1, c2, t) {
        return [lerpNum(c1[0], c2[0], t), lerpNum(c1[1], c2[1], t), lerpNum(c1[2], c2[2], t)];
      }

      function rgbCss(c) {
        return 'rgb(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ')';
      }

      function rgbaCss(c, a) {
        return 'rgba(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ',' + clampNum(a, 0, 1).toFixed(3) + ')';
      }

      function ParticleField({ mode, impactRef, geomRef, maskRef }) {
        const canvasRef = React.useRef(null);
        const crossfadeRef = React.useRef(null);
        const modeKey = mode === 'auto' ? 'auto' : String(mode || 300000);

        React.useEffect(() => {
          const canvas = canvasRef.current;
          if (!canvas || typeof canvas.getContext !== 'function') return undefined;
          const ctx = canvas.getContext('2d');
          if (!ctx) return undefined;
          // v0.2.9 manual gears (300K / 600K / 1M) = scrolling conveyor belt of round dots.
          // Each grid cell is either a dot or empty (empty leaves the track grey background visible).
          // Occupancy is uniform across the whole track and all 6 rows (same uniform idea as Auto):
          // 300K 30%, 600K 50%, 1M 70%. All dots share the gear's fixed deep color, alpha never changes:
          // dots enter at the right edge, move left at constant gear speed, exit at the left edge.
          // Gear speeds are a gentle ladder (90 / 120 / 150 px/s, +30 px/s per step, max/min = 1.67x)
          // so higher gears move a bit faster without one crawling and another flying.
          // Auto keeps its original uniform-50% pulsing green matrix untouched.
          const BELT_SPECS = {
            '300000': { p: 0.3, v: 90, seed: 311 },
            '600000': { p: 0.5, v: 120, seed: 623 },
            '1000000': { p: 0.7, v: 150, seed: 971 },
          };
          const buildLut = (style) => {
            const arr = [];
            for (let i = 0; i < 128; i += 1) {
              const t = i / 127;
              arr.push(mixRgb(style.mid, style.deep, t));
            }
            return arr;
          };
          const autoLut = buildLut(MATRIX_STYLES.auto);

          const reduceQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
          let reduced = Boolean(reduceQuery?.matches);
          let rafId = 0;
          let startTime = 0;
          let lastDraw = 0;
          let lastWidth = 0;
          let lastHeight = 0;
          let lastDpr = 0;
          let cssW = 0;
          let cssH = 0;
          let blocks = [];
          let grid = { startX: 0, startY: 0 };
          let fadeStart = -100000;
          let fromAutoMix = modeKey === 'auto' ? 1 : 0;
          let toAutoMix = fromAutoMix;
          let lastDrawNow = 0;
          let curFreq = MATRIX_FREQ.auto;
          let curManualKey = BELT_SPECS[modeKey] ? modeKey : '300000';
          let curModeKey = modeKey;
          let beltPx = 0; // distance the manual conveyor has scrolled to the left (px)
          // Gear-switch transition (320ms smoothstep): crossfade old gear belt -> new gear belt,
          // while the active belt speed eases from old px/s to new px/s and the color blends old -> new.
          // Old layer keeps its own seed/density and keeps scrolling at its old speed while fading out;
          // new layer keeps the shared phase (beltPx) and fades in. Position never jumps.
          const GEAR_TRANSITION_MS = 320;
          let prevManualKey = null;
          let oldBeltPx = 0;
          let transStart = -1e9;

          function rebuild(widthCss, heightCss, dpr) {
            cssW = widthCss;
            cssH = heightCss;
            const w = Math.max(1, Math.round(widthCss * dpr));
            const hgt = Math.max(1, Math.round(heightCss * dpr));
            canvas.width = w;
            canvas.height = hgt;
            canvas.style.width = widthCss + 'px';
            canvas.style.height = heightCss + 'px';
            lastWidth = widthCss;
            lastHeight = heightCss;
            lastDpr = dpr;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

            // 6-row compact round-dot matrix: Ø3.1px circles (r = MATRIX_DOT_R) on 4.0px row pitch, 5px column pitch.
            // `size` stays 3 so every cell keeps its 3x3 layout box (center = x+1.5, y+1.5); only the shape is round.
            const rows = 6;
            const size = 3;
            const rowStep = 4.0;
            const colStep = 5;
            const rowSpan = (rows - 1) * rowStep + size;
            const layerTopTrackY = 0;
            const matrixTopInTrack = 2 + (26 - rowSpan) / 2;
            const startY = matrixTopInTrack - layerTopTrackY;
            const cols = Math.max(4, Math.floor((widthCss - size) / colStep) + 1);
            const totalW = (cols - 1) * colStep + size;
            const startX = Math.max(0, (widthCss - totalW) / 2);
            grid = { startX, startY };

            const prevBlocks = blocks;
            blocks = [];
            let bi = 0;
            for (let r = 0; r < rows; r++) {
              for (let c = 0; c < cols; c++) {
                const prev = prevBlocks[bi];
                blocks.push({
                  row: r,
                  col: c,
                  x: startX + c * colStep,
                  y: startY + r * rowStep,
                  size,
                  ph: prev ? prev.ph : hash01(r, c, 51),
                  depthScale: 0.78 + 0.22 * hash01(r, c, 77),
                  freqJitter: 0.9 + 0.2 * hash01(r, c, 52),
                });
                bi += 1;
              }
            }
          }

          function drawFrame(now) {
            if (!startTime) startTime = now;
            const dtSec = lastDrawNow ? Math.min(0.08, Math.max(0, (now - lastDrawNow) / 1000)) : 0.016;
            lastDrawNow = now;
            if (reduced) curFreq = MATRIX_FREQ.auto;
            else curFreq += (MATRIX_FREQ.auto - curFreq) * Math.min(1, dtSec * 12);
            const fadeP = reduced ? 1 : clampNum((now - fadeStart) / 220, 0, 1);
            const geom = (geomRef && geomRef.current) || { start: 0, span: 240 };
            ctx.clearRect(0, 0, cssW, cssH);
            const imp = impactRef ? impactRef.current : null;
            const waveAge = imp ? now - imp.start : 1e9;
            const hasWave = !reduced && waveAge >= 0 && waveAge < 780;
            const aMix = clampNum(fromAutoMix + (toAutoMix - fromAutoMix) * fadeP, 0, 1);
            const stepT = reduced ? 0 : dtSec;
            const blockDraws = []; // deferred so matrix dots always render ON TOP of impact sparks

            // ---- Auto layer: original uniform-50% pulsing green matrix, untouched; opacity = aMix (1 in pure Auto) ----
            if (aMix > 0.001) {
              for (const b of blocks) {
                b.ph = (b.ph + curFreq * b.freqJitter * stepT) % 1;
                // Uniform 50% across ENTIRE track (both spatially and per-square duty cycle).
                const center = 0.25;
                let d = Math.abs(b.ph - center);
                if (d > 0.5) d = 1 - d;
                const halfW = 0.25;
                const edge = Math.min(0.06, halfW * 0.5, Math.max(0.004, (0.5 - halfW) * 0.5));
                let m = clampNum((halfW - d) / (2 * edge) + 0.5, 0, 1);
                m = m * m * (3 - 2 * m);
                const intensity = m * b.depthScale;
                const alpha = clampNum(intensity / 0.22, 0, 1) * aMix;
                if (alpha <= 0.01) continue;
                const ci = Math.max(0, Math.min(127, Math.round(intensity * 127)));
                let col = autoLut[ci] || autoLut[127];
                if (hasWave) {
                  const dist = Math.abs((b.x + b.size / 2) - imp.x);
                  let e = 0;
                  const r1 = waveAge * 0.72;
                  e += 0.95 * Math.max(0, 1 - waveAge / 620) * Math.exp(-Math.pow((dist - r1) / 15, 2));
                  if (waveAge > 135) {
                    const ea = waveAge - 135;
                    const r2 = ea * 0.64;
                    e += 0.62 * Math.max(0, 1 - ea / 540) * Math.exp(-Math.pow((dist - r2) / 19, 2));
                  }
                  if (waveAge > 270) {
                    const eb = waveAge - 270;
                    const r3 = eb * 0.56;
                    e += 0.36 * Math.max(0, 1 - eb / 450) * Math.exp(-Math.pow((dist - r3) / 22, 2));
                  }
                  if (e > 0.01 && intensity > 0.3) {
                    const bright = mixRgb(col, [255, 255, 255], 0.32);
                    col = mixRgb(col, bright, Math.min(1, e) * 0.55);
                  }
                }
                blockDraws.push(b.x, b.y, b.size, alpha, rgbCss(col));
              }
            }

            // ---- Manual layer: uniform-density scrolling dot belt (300K 30% / 600K 50% / 1M 70%) ----
            // Gear switch: old belt crossfades out (same seed/density, keeps old speed) while new belt
            // crossfades in; active speed eases old -> new and color blends old -> new over 320ms.
            const manualAlpha = 1 - aMix;
            if (manualAlpha > 0.001) {
              const newSpec = BELT_SPECS[curManualKey] || BELT_SPECS['300000'];
              const newStyle = MATRIX_STYLES[curManualKey] || MATRIX_STYLES['300000'];
              const oldSpec = prevManualKey ? (BELT_SPECS[prevManualKey] || BELT_SPECS['300000']) : null;
              const oldStyle = prevManualKey ? (MATRIX_STYLES[prevManualKey] || MATRIX_STYLES['300000']) : null;
              const transP = reduced || !oldSpec ? 1 : clampNum((now - transStart) / GEAR_TRANSITION_MS, 0, 1);
              const transE = transP * transP * (3 - 2 * transP);
              const curSpeed = oldSpec ? lerpNum(oldSpec.v, newSpec.v, transE) : newSpec.v;
              if (!reduced) {
                beltPx += curSpeed * dtSec;
                if (oldSpec && transP < 1) oldBeltPx += oldSpec.v * dtSec;
              }
              const colCss = rgbCss(oldStyle ? mixRgb(oldStyle.deep, newStyle.deep, transE) : newStyle.deep);
              const colStep = 5;
              const rowStep = 4.0;
              const rows = 6;
              const cxBase = grid.startX + 1.5;
              const cyBase = grid.startY + 1.5;
              const drawBelt = (spec, atPx, alpha) => {
                if (alpha <= 0.001) return;
                const kMin = Math.floor((atPx - cxBase) / colStep) - 1;
                const kMax = Math.ceil((atPx + cssW - cxBase) / colStep) + 1;
                for (let r = 0; r < rows; r += 1) {
                  const cy = cyBase + r * rowStep;
                  for (let k = kMin; k <= kMax; k += 1) {
                    if (beltHash01(r, k, spec.seed) >= spec.p) continue; // empty cell -> grey track background shows
                    const cx = cxBase + k * colStep - atPx; // leftward scroll
                    if (cx < -MATRIX_DOT_R || cx > cssW + MATRIX_DOT_R) continue;
                    blockDraws.push(cx - 1.5, cy - 1.5, 3, alpha, colCss);
                  }
                }
              };
              if (oldSpec && transE < 0.999) drawBelt(oldSpec, oldBeltPx, manualAlpha * (1 - transE));
              if (transE > 0.001) drawBelt(newSpec, beltPx, manualAlpha * transE);
              if (!oldSpec || transP >= 1) prevManualKey = null;
            }

            // Build live per-pixel occupancy mask of VISIBLE matrix dots (for ImpactSparks transparency rule):
            // where a visible dot pixel exists -> mask=1 (burst spark transparent); where no dot exists -> mask=0 (burst spark normal alpha).
            // Dots outside clipRight (grey empty slot region hidden by clip-path) are NOT counted as present.
            if (maskRef) {
              const mw = Math.max(1, Math.ceil(cssW));
              const mh = Math.max(1, Math.ceil(cssH));
              let mObj = maskRef.current;
              if (!mObj || !mObj.data || mObj.data.length !== mw * mh) {
                mObj = { w: mw, h: mh, data: new Uint8Array(mw * mh) };
                maskRef.current = mObj;
              } else {
                mObj.data.fill(0);
              }
              const clipRight = geom.visibleRight != null ? geom.visibleRight : cssW;
              const reach = MATRIX_DOT_R + 0.8; // dot radius + anti-alias fringe + margin so no burst spark can even graze a dot
              const reach2 = reach * reach;
              for (let i = 0; i < blockDraws.length; i += 5) {
                const cx = blockDraws[i] + 1.5, cy = blockDraws[i + 1] + 1.5; // round dot center
                if (cx + reach <= 0 || cx - reach >= clipRight) continue;
                const x0 = Math.max(0, Math.floor(cx - reach));
                const x1 = Math.min(mw - 1, Math.ceil(Math.min(cx + reach, clipRight)) - 1);
                const y0 = Math.max(0, Math.floor(cy - reach));
                const y1 = Math.min(mh - 1, Math.ceil(cy + reach) - 1);
                for (let yy = y0; yy <= y1; yy += 1) {
                  const dy = (yy + 0.5) - cy;
                  const rowOff = yy * mw;
                  for (let xx = x0; xx <= x1; xx += 1) {
                    const dx = (xx + 0.5) - cx;
                    if (dx * dx + dy * dy <= reach2) mObj.data[rowOff + xx] = 1;
                  }
                }
              }
            }
            // Draw matrix dots LAST so they sit on top of every spark: round dots are never covered by sparks.
            for (let i = 0; i < blockDraws.length; i += 5) {
              ctx.globalAlpha = blockDraws[i + 3];
              ctx.fillStyle = blockDraws[i + 4];
              ctx.beginPath();
              ctx.arc(blockDraws[i] + 1.5, blockDraws[i + 1] + 1.5, MATRIX_DOT_R, 0, TWO_PI);
              ctx.fill();
            }
            ctx.globalAlpha = 1;
          }

          function loop(now) {
            rafId = 0;
            if (document.visibilityState === 'hidden') return;
            lastDraw = now;
            drawFrame(now);
            if (!reduced) rafId = window.requestAnimationFrame(loop);
          }

          function kick() {
            if (rafId) {
              window.cancelAnimationFrame(rafId);
              rafId = 0;
            }
            if (document.visibilityState === 'hidden') return;
            if (reduced) drawFrame(startTime + 4300);
            else rafId = window.requestAnimationFrame(loop);
          }

          function syncSize() {
            const parent = canvas.parentElement;
            const widthCss = parent?.clientWidth || 240;
            const heightCss = parent?.clientHeight || 26;
            const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
            if (widthCss !== lastWidth || heightCss !== lastHeight || dpr !== lastDpr) {
              rebuild(widthCss, heightCss, dpr);
              drawFrame(startTime + (reduced ? 4300 : 0));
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

          crossfadeRef.current = (nextModeKey) => {
            const fpNow = reduced ? 1 : clampNum((performance.now() - fadeStart) / 220, 0, 1);
            fromAutoMix = clampNum(fromAutoMix + (toAutoMix - fromAutoMix) * fpNow, 0, 1);
            const nextManualKey = BELT_SPECS[nextModeKey] ? nextModeKey : '300000';
            if (nextModeKey !== curModeKey && nextModeKey !== 'auto' && nextManualKey !== curManualKey) {
              if (!reduced) {
                prevManualKey = curManualKey;
                oldBeltPx = beltPx;
                transStart = performance.now();
              } else {
                prevManualKey = null;
                transStart = -1e9;
              }
              curManualKey = nextManualKey;
            }
            curModeKey = nextModeKey;
            toAutoMix = nextModeKey === 'auto' ? 1 : 0;
            fadeStart = performance.now();
            if (reduced) {
              fadeStart = -100000;
              drawFrame(performance.now());
            } else {
              kick();
            }
          };
          return () => {
            crossfadeRef.current = null;
            if (maskRef) maskRef.current = null;
            if (rafId) window.cancelAnimationFrame(rafId);
            rafId = 0;
            ro?.disconnect();
            document.removeEventListener('visibilitychange', onVis);
            reduceQuery?.removeEventListener?.('change', onMotion);
            canvas.width = 0;
            canvas.height = 0;
          };
        }, []);

        React.useEffect(() => {
          if (crossfadeRef.current) crossfadeRef.current(modeKey);
        }, [modeKey]);

        return h('div', { className: 'dscg-particle-layer', 'data-mode': modeKey, 'aria-hidden': 'true' },
          h('canvas', { ref: canvasRef, className: 'dscg-particle-canvas' }),
        );
      }

      // v0.2.8 restored lever impact burst (落档撞击火星) — user: "杠杆上的火星不能去掉"；
      // 但速度绝对不能一致（否则同一时刻大家飞一样远 → 一个难看的空心等速圈）：每颗火星的速度由独立乱序槽位
      // 在 [vMin, vMax] 里均匀铺开（同一档内最慢→最快约 4 倍：300K 13–52、600K 24–92、1M 35–130 px/s），
      // 寿命 = 距离 ÷ 速度（0.25–1.5s 不等）；同一时刻有的已飞远、有的刚离开旋钮，散成一片而不是一圈。
      // 出生点仍贴着杠杆（旋钮+光环）轮廓四边 360° 等分槽位；g=0 直线四散；距离按档位分级
      // 300K 10–20px < 600K 20–36px < 1M 34–52px；1 颗 = Ø3.4 圆点（无拖尾）；小方格像素位置不画。
      // Magnetic detent impact burst: sparks burst OUTWARD in all directions FROM THE LEVER (the knob)
      const IMPACT_BURST_SPEC = {
        '300000': {
          count: 12, g: 0, distMin: 10, distSpan: 10, vMin: 13, vMax: 52,
          colors: [[34, 197, 94], [16, 185, 129], [5, 150, 105], [74, 222, 128]],
        },
        '600000': {
          count: 32, g: 0, distMin: 20, distSpan: 16, vMin: 24, vMax: 92,
          colors: [[6, 182, 212], [14, 165, 233], [20, 184, 166], [8, 145, 178]],
        },
        '1000000': {
          count: 64, g: 0, distMin: 34, distSpan: 18, vMin: 35, vMax: 130,
          colors: [[37, 99, 235], [29, 78, 216], [59, 130, 246], [30, 64, 175]],
        },
      };
      const BURST_LEFT_OFFSET = 24; // canvas local x = track-local x + 24 (canvas spans track-local -24..trackW+24)
      const BURST_TOP_OFFSET = 44; // canvas local y = track-local y + 44 (canvas spans track-local -44..+70; tall enough for 1M's 52px rays)
      const BURST_CANVAS_H = 114; // 44 above track top + 70 below track top

      function ImpactSparks({ pulse, impactRef, matrixMaskRef }) {
        const canvasRef = React.useRef(null);
        const engineRef = React.useRef(null);

        React.useEffect(() => {
          const canvas = canvasRef.current;
          if (!canvas || typeof canvas.getContext !== 'function') return undefined;
          const ctx = canvas.getContext('2d');
          if (!ctx) return undefined;
          let sparks = [];
          let rafId = 0;
          let lastTs = 0;
          let cssW = 0; // total canvas CSS width = track width + 2*BURST_LEFT_OFFSET
          let trackW = 0; // lever track width in CSS px
          let cssH = BURST_CANVAS_H;
          let dprNow = 0;

          function syncCanvasSize() {
            const parent = canvas.parentElement;
            const w = parent ? (parent.clientWidth || 240) : 240;
            const cw = w + BURST_LEFT_OFFSET * 2;
            const hgt = BURST_CANVAS_H;
            const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
            if (cw !== cssW || w !== trackW || hgt !== cssH || dpr !== dprNow) {
              cssW = cw; trackW = w; cssH = hgt; dprNow = dpr;
              canvas.width = Math.max(1, Math.round(cw * dpr));
              canvas.height = Math.max(1, Math.round(hgt * dpr));
              canvas.style.width = cw + 'px';
              canvas.style.height = hgt + 'px';
              ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            }
          }

          function clearAll() {
            sparks = [];
            if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
            lastTs = 0;
            syncCanvasSize();
            ctx.clearRect(0, 0, cssW, cssH);
          }

          function step(now) {
            rafId = 0;
            if (document.visibilityState === 'hidden') return;
            syncCanvasSize();
            const dtSec = lastTs ? Math.min(0.04, Math.max(0.001, (now - lastTs) / 1000)) : 0.016;
            lastTs = now;
            ctx.clearRect(0, 0, cssW, cssH);
            for (let i = sparks.length - 1; i >= 0; i -= 1) {
              const s = sparks[i];
              s.age += dtSec;
              if (s.age >= s.life) { sparks.splice(i, 1); continue; }
              // ZERO GRAVITY (g = 0): vx and vy never change -> pure straight outward rays (四散), no curve, no sag
              s.x += s.vx * dtSec;
              s.y += s.vy * dtSec;
              // Slow gentle fade across entire life (smoothstep -> zero at end with zero slope, no pop)
              const u = clampNum(s.age / s.life, 0, 1);
              const alpha = 1 - (u * u * (3 - 2 * u));
              if (alpha <= 0.008) continue;
              // ONE round dot per spark (Ø3.4 circle, SPARK_DOT_R), NO trail: compact, clean, never drags streaks
              const hx = Math.round(s.x - 1.5);
              const oy = Math.round(s.y - 1.5);
              // Dot-occupancy transparency rule: wherever a matrix dot pixel exists, burst spark is fully transparent
              // (not drawn at all). Only pixels/places with NO matrix dot show the burst spark at normal alpha.
              const mask = matrixMaskRef ? matrixMaskRef.current : null;
              if (mask && mask.data) {
                const lx0 = hx - BURST_LEFT_OFFSET;
                const ly0 = oy - BURST_TOP_OFFSET;
                let onSquare = false;
                for (let dy = 0; dy < 3 && !onSquare; dy += 1) {
                  const yy = ly0 + dy;
                  if (yy < 0 || yy >= mask.h) continue;
                  const rowOff = yy * mask.w;
                  for (let dx = 0; dx < 3; dx += 1) {
                    const xx = lx0 + dx;
                    if (xx < 0 || xx >= mask.w) continue;
                    if (mask.data[rowOff + xx] === 1) { onSquare = true; break; }
                  }
                }
                if (onSquare) continue;
              }
              ctx.globalAlpha = alpha;
              ctx.fillStyle = rgbCss(s.rgb);
              ctx.beginPath();
              ctx.arc(hx + 1.5, oy + 1.5, SPARK_DOT_R, 0, TWO_PI);
              ctx.fill();
            }
            ctx.globalAlpha = 1;
            if (sparks.length > 0) rafId = window.requestAnimationFrame(step);
            else lastTs = 0;
          }

          function kick() {
            if (!rafId && sparks.length > 0 && document.visibilityState !== 'hidden') {
              rafId = window.requestAnimationFrame(step);
            }
          }

          engineRef.current = {
            spawnForIdx(idx) {
              const key = idx === 0 ? '300000' : idx === 1 ? '600000' : idx === 2 ? '1000000' : null;
              if (!key) { clearAll(); return; }
              const reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false;
              if (reduce) { clearAll(); return; }
              const spec = IMPACT_BURST_SPEC[key];
              syncCanvasSize();
              const W = trackW || 240;
              // Safe box for spark centers in track-local coords (inside canvas bounds -24..W+24 x -44..70 with >=2px margin,
              // labels drawn above). Tall enough that 1M's farthest ray (52px) never hits the box before fading out.
              const bx0 = -22, bx1 = W + 22, by0 = -42, by1 = 68;
              const rayBoxDist = (x, y, ux, uy) => {
                let t = 1e9;
                if (ux > 1e-6) t = Math.min(t, (bx1 - x) / ux);
                else if (ux < -1e-6) t = Math.min(t, (bx0 - x) / ux);
                if (uy > 1e-6) t = Math.min(t, (by1 - y) / uy);
                else if (uy < -1e-6) t = Math.min(t, (by0 - y) / uy);
                return Math.max(0, t);
              };
              const MAX_BURST_ACTIVE = 360;
              while (sparks.length + spec.count > MAX_BURST_ACTIVE && sparks.length > 0) sparks.shift();
              // Burst ORIGIN = the LEVER (the knob) itself, NEVER the outer frame of the card/track.
              // Knob is 16x30 at left = (idx / LAST_POS) * (W - 16) in track-local px -> centre (left+8, 15).
              // Even, non-clumping spread (分散, not 抱团):
              //   1) ray directions are STRATIFIED over the full 360° around the knob (one angular slot per spark + tiny jitter);
              //   2) each ray is born where it leaves the knob's own contour (+0..3px outward jitter);
              //   3) travel DISTANCE is gear-scaled (300K 10-20px < 600K 20-36px < 1M 34-52px) and stratified by shuffled slots;
              //      SPEED is its own shuffled deck spread uniformly across [vMin, vMax] (~4x) -> 同一时刻有的飞远、有的刚冒出，散成一片不成圈。
              const knobSpan = Math.max(1, W - 16);
              const knobLeft = (clampNum(idx, 0, LAST_POS) / LAST_POS) * knobSpan;
              const knobCx = knobLeft + 8;
              const knobCy = 15;
              const halfKnobW = 8;
              const halfKnobH = 15;
              const nSparks = spec.count;
              const shuffledSlots = () => {
                const arr = [];
                for (let k = 0; k < nSparks; k += 1) arr.push(k);
                for (let k = nSparks - 1; k > 0; k -= 1) {
                  const r = Math.floor(Math.random() * (k + 1));
                  const tmp = arr[k];
                  arr[k] = arr[r];
                  arr[r] = tmp;
                }
                return arr;
              };
              const distSlots = shuffledSlots();
              const speedSlots = shuffledSlots();
              const slotStep = (Math.PI * 2) / nSparks;
              for (let i = 0; i < nSparks; i += 1) {
                // 1) stratified angle around the knob (full circle, no fixed points) + jitter of at most ±0.3 slot
                const ang = -Math.PI + (i + 0.5 + (Math.random() - 0.5) * 0.6) * slotStep;
                const ux = Math.cos(ang);
                const uy = Math.sin(ang);
                // 2) birth point = this ray leaving the knob's own contour, staggered 0..3px outward
                //    (staggered start radius + wide stratified distance spread -> scattered firework, not a single ring)
                const tX = Math.abs(ux) > 1e-6 ? halfKnobW / Math.abs(ux) : 1e9;
                const tY = Math.abs(uy) > 1e-6 ? halfKnobH / Math.abs(uy) : 1e9;
                const tEdge = Math.min(tX, tY) + Math.random() * 3;
                const xL = knobCx + ux * tEdge;
                const yL = knobCy + uy * tEdge;
                const tBox = rayBoxDist(xL, yL, ux, uy);
                // 3) gear-scaled travel distance from shuffled slots;
                //    v0.2.8：SPEED 直接按乱序槽位在 [vMin, vMax] 里均匀铺开（同一档内从最慢到最快 ~4 倍），
                //    每颗速度独立均匀分布、不是"距离÷寿命碰运气"；寿命 = 距离 ÷ 速度（g = 0 匀速直线）。
                const distRaw = spec.distMin + ((distSlots[i] + 0.5 + (Math.random() - 0.5) * 0.5) / nSparks) * spec.distSpan;
                const speedU = clampNum((speedSlots[i] + 0.5 + (Math.random() - 0.5) * 0.5) / nSparks, 0, 1);
                const vWanted = spec.vMin + speedU * (spec.vMax - spec.vMin);
                // Only a safety net: a ray that would leave the burst canvas fades out sooner by the same ratio (v unchanged)
                const dist = Math.min(distRaw, tBox);
                const life = Math.max(0.08, dist / vWanted);
                const v = dist / life; // == vWanted（被 tBox 截断时同比例缩命，速度不变）
                sparks.push({
                  x: xL + BURST_LEFT_OFFSET,
                  y: yL + BURST_TOP_OFFSET,
                  vx: ux * v, // never modified afterwards (zero gravity)
                  vy: uy * v,
                  g: 0,
                  age: 0,
                  life,
                  rgb: spec.colors[Math.floor(Math.random() * spec.colors.length)],
                });
              }
              kick();
            },
            clearAll,
          };

          const onVis = () => { if (document.visibilityState !== 'hidden') kick(); };
          const onClearBurst = () => clearAll();
          document.addEventListener('visibilitychange', onVis);
          window.addEventListener('dscg-burst-clear', onClearBurst);
          return () => {
            document.removeEventListener('visibilitychange', onVis);
            window.removeEventListener('dscg-burst-clear', onClearBurst);
            engineRef.current = null;
            if (rafId) window.cancelAnimationFrame(rafId);
            canvas.width = 0;
            canvas.height = 0;
          };
        }, [impactRef, matrixMaskRef]);

        React.useEffect(() => {
          if (!pulse || !pulse.n || !engineRef.current) return;
          engineRef.current.spawnForIdx(pulse.idx);
        }, [pulse.n, pulse.idx]);

        return h('canvas', { ref: canvasRef, className: 'dscg-impact-sparks', 'aria-hidden': 'true' });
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
        const [pulse, setPulse] = React.useState({ n: 0, idx: 0 });

        const btnRef = React.useRef(null);
        const popRef = React.useRef(null);
        const trackRef = React.useRef(null);
        const knobRef = React.useRef(null);
        const matrixClipRef = React.useRef(null);
        const matrixMaskRef = React.useRef(null);
        const impactWaveRef = React.useRef({ start: -100000, x: 0 });
        const stateRef = React.useRef(state);
        const openRef = React.useRef(open);
        const dragRef = React.useRef(null);
        const spanPxRef = React.useRef(spanPx);
        spanPxRef.current = spanPx;
        const prevSpanRef = React.useRef(spanPx);
        const physRef = React.useRef({
          x: null, fromX: 0, targetX: 0, targetIdx: 0, animTargetIdx: 0, mode: 'idle',
          startTs: 0, durMs: 300,
          rafId: 0, pulsed: true, pulseTargetIdx: 0, initialized: false,
          hist: [], elapsedMs: 0,
        });
        const snapCountRef = React.useRef(0);
        const traceRef = React.useRef([]);
        const matrixGeomRef = React.useRef({ start: 0, span: 240 });
        stateRef.current = state;
        openRef.current = open;

        // Hover-to-open: hovering the button pops the panel open; it stays open while
        // the pointer is over the button or the panel, and closes shortly after leaving.
        // A click pins it open (clicking again closes); click-closing suppresses
        // hover-reopen until the pointer leaves the button.
        const hoverOpenTimerRef = React.useRef(0);
        const hoverCloseTimerRef = React.useRef(0);
        const hoverPinnedRef = React.useRef(false);
        const hoverSuppressRef = React.useRef(false);
        const hoverOverBtnRef = React.useRef(false);
        const hoverOverPopRef = React.useRef(false);
        const cancelHoverOpen = React.useCallback(() => {
          if (hoverOpenTimerRef.current) { window.clearTimeout(hoverOpenTimerRef.current); hoverOpenTimerRef.current = 0; }
        }, []);
        const cancelHoverClose = React.useCallback(() => {
          if (hoverCloseTimerRef.current) { window.clearTimeout(hoverCloseTimerRef.current); hoverCloseTimerRef.current = 0; }
        }, []);
        const scheduleHoverOpen = React.useCallback(() => {
          cancelHoverOpen();
          if (hoverSuppressRef.current) return;
          const attemptHoverOpen = () => {
            hoverOpenTimerRef.current = 0;
            if (hoverSuppressRef.current || !hoverOverBtnRef.current) return;
            // The Effort Gear popover may still be in its 280ms hover-close tail when the pointer
            // moves from the effort button onto this button. Keep retrying while the pointer stays
            // here instead of giving up on the first check (which left hover-open dead until re-enter).
            if (isClaudeEffortOpen()) {
              hoverOpenTimerRef.current = window.setTimeout(attemptHoverOpen, 40);
              return;
            }
            setOpen(true);
          };
          attemptHoverOpen();
        }, [cancelHoverOpen]);
        const scheduleHoverClose = React.useCallback(() => {
          cancelHoverClose();
          hoverCloseTimerRef.current = window.setTimeout(() => {
            hoverCloseTimerRef.current = 0;
            if (hoverPinnedRef.current) return;
            if (hoverOverBtnRef.current || hoverOverPopRef.current) return;
            setOpen(false);
          }, 280);
        }, [cancelHoverClose]);
        React.useEffect(() => () => {
          if (hoverOpenTimerRef.current) window.clearTimeout(hoverOpenTimerRef.current);
          if (hoverCloseTimerRef.current) window.clearTimeout(hoverCloseTimerRef.current);
        }, []);
        React.useEffect(() => {
          if (!open) hoverOverPopRef.current = false;
        }, [open]);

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
            autoOkStreak: data.autoOkStreak ?? 0,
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
          hoverPinnedRef.current = false;
          hoverOverPopRef.current = false;
          cancelHoverOpen();
          cancelHoverClose();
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
            hoverPinnedRef.current = false;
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
            hoverPinnedRef.current = false;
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
              if (isClaudeEffortOpen()) {
                hoverPinnedRef.current = false;
                setOpen(false);
              }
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

          const optimistic = { ...prev, ...patch };
          if (patch.gear !== undefined) {
            optimistic.gear = patch.gear;
            optimistic.gearLabel = LABELS[patch.gear] || prev.gearLabel;
            optimistic.manualGear = patch.gear;
            if (patch.auto !== true) optimistic.autoGear = patch.gear;
          }
          if (patch.auto === true) optimistic.gearLocked = true;
          if (patch.auto === false) optimistic.gearLocked = false;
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

        const committedPos = state ? indexOfGear(state.gear) : 0;

        // Manual-only gears (300K / 600K / 1M): the whole track always carries the scrolling
        // round-dot belt (density / speed / color change per gear); Auto's green pulsing layer is gone.
        const applyKnobPx = React.useCallback((px) => {
          const el = knobRef.current;
          if (el) el.style.translate = px.toFixed(2) + 'px';
          const sp = Math.max(1, spanPxRef.current);
          const trackW = sp + 16;
          const clipEl = matrixClipRef.current;
          if (clipEl) clipEl.style.clipPath = 'inset(0px 0px 0px 0px)';
          matrixGeomRef.current = {
            start: 0,
            span: trackW,
            visibleRight: trackW,
          };
        }, []);

        const fireMagneticPulse = React.useCallback((idx) => {
          snapCountRef.current += 1;
          setPulse((prev) => ({ n: prev.n + 1, idx }));
          const sp = Math.max(1, spanPxRef.current);
          impactWaveRef.current = {
            start: performance.now(),
            x: posToX(idx, sp) + 8,
            idx,
            n: snapCountRef.current,
          };
          if (!prefersReducedMotion()) {
            const knob = knobRef.current;
            if (knob && typeof knob.animate === 'function') {
              try {
                knob.animate([
                  { scale: '1.24 0.85', rotate: '-3.5deg', offset: 0 },
                  { scale: '0.9 1.1', rotate: '2.6deg', offset: 0.16 },
                  { scale: '1.12 0.94', rotate: '-1.6deg', offset: 0.34 },
                  { scale: '0.98 1.02', rotate: '0.9deg', offset: 0.53 },
                  { scale: '1.04 0.98', rotate: '-0.35deg', offset: 0.74 },
                  { scale: '1 1', rotate: '0deg', offset: 1 },
                ], { duration: 370, easing: 'cubic-bezier(0.22, 0.8, 0.32, 1)' });
              } catch { /* ignore */ }
            }
          }
        }, []);

        // Wall-clock magnetic pull-in curve: FAR from the detent -> slow, CLOSE to the detent -> fast.
        // Speed rises monotonically with progress (convex ease-in, f(p) = 0.28p + 0.72p^2, end speed ~1.72x average),
        // so the knob creeps out of its old slot and snaps into the new detent; zero overshoot, never strobe.
        const ensureLoop = React.useCallback(() => {
          const p = physRef.current;
          if (p.x === null) return;
          if (prefersReducedMotion()) {
            if (p.rafId) { cancelAnimationFrame(p.rafId); p.rafId = 0; }
            p.x = p.targetX;
            p.mode = 'idle';
            applyKnobPx(p.x);
            return;
          }
          if (p.rafId) return;
          const step = (nowArg) => {
            const st = physRef.current;
            const nowMs = typeof nowArg === 'number' ? nowArg : performance.now();
            const prog = clampNum((nowMs - st.startTs) / Math.max(1, st.durMs), 0, 1);
            const eased = 0.28 * prog + 0.72 * prog * prog;
            st.x = st.fromX + (st.targetX - st.fromX) * eased;
            st.elapsedMs = nowMs - st.startTs;
            if (st.hist.length < 600) st.hist.push({ t: Math.round(st.elapsedMs * 100) / 100, x: Math.round(st.x * 1000) / 1000 });
            if (prog >= 1) {
              st.x = st.targetX;
              st.mode = 'idle';
              applyKnobPx(st.x);
              st.rafId = 0;
              if (!st.pulsed) {
                st.pulsed = true;
                fireMagneticPulse(st.animTargetIdx);
              }
              return;
            }
            applyKnobPx(st.x);
            st.rafId = requestAnimationFrame(step);
          };
          p.rafId = requestAnimationFrame(step);
        }, [applyKnobPx, fireMagneticPulse]);

        // Always glides to one of the 3 exact detents; never retargets to a pointer fractional gap position.
        const snapToIdx = React.useCallback((posIdx, opts) => {
          const idx = clampNum(Math.round(posIdx), 0, LAST_POS);
          const sp = Math.max(1, spanPxRef.current);
          const targetX = posToX(idx, sp);
          const p = physRef.current;
          const reason = (opts && opts.reason) || 'api';
          traceRef.current.push({ op: 'snap', reason, idx, x: p.x === null ? null : Math.round(p.x * 10) / 10, ts: Math.round(performance.now()) });
          if (traceRef.current.length > 90) traceRef.current.splice(0, traceRef.current.length - 90);
          const wasGlidingSame = Boolean(p.rafId) && p.animTargetIdx === idx && Math.abs(p.targetX - targetX) < 0.5;
          p.targetIdx = idx;
          p.targetX = targetX;
          p.pulseTargetIdx = idx;
          if (p.x === null || (opts && opts.instant) || prefersReducedMotion()) {
            if (p.rafId) { cancelAnimationFrame(p.rafId); p.rafId = 0; }
            p.x = targetX;
            p.mode = 'idle';
            applyKnobPx(p.x);
            if (opts && opts.pulse && !prefersReducedMotion()) fireMagneticPulse(idx);
            return;
          }
          if (wasGlidingSame) return;
          const dist = Math.abs(targetX - p.x);
          if (dist < 0.15 && !p.rafId) {
            p.x = targetX;
            p.mode = 'idle';
            p.pulsed = true;
            applyKnobPx(p.x);
            if ((!opts || opts.pulse !== false) && !prefersReducedMotion()) fireMagneticPulse(idx);
            return;
          }
          if (p.rafId) { cancelAnimationFrame(p.rafId); p.rafId = 0; }
          p.fromX = p.x;
          p.animTargetIdx = idx;
          p.startTs = performance.now();
          // Faster overall, distance-scaled duration (adjacent ~177ms, full track ~252ms; was 279/385ms)
          p.durMs = clampNum(140 + dist * 0.50, 150, 255);
          p.pulsed = false;
          p.mode = 'glide';
          p.hist = [];
          ensureLoop();
        }, [applyKnobPx, ensureLoop, fireMagneticPulse]);

        React.useLayoutEffect(() => {
          const p = physRef.current;
          if (!open) {
            p.initialized = false;
            p.x = null;
            p.mode = 'idle';
            p.targetIdx = committedPos;
            p.animTargetIdx = committedPos;
            if (p.rafId) { cancelAnimationFrame(p.rafId); p.rafId = 0; }
            return;
          }
          const sp = Math.max(1, spanPxRef.current);
          if (prevSpanRef.current !== spanPx && prevSpanRef.current > 0) {
            const ratio = sp / prevSpanRef.current;
            if (p.x !== null) {
              p.x *= ratio;
              p.fromX *= ratio;
              p.targetX *= ratio;
            }
          }
          prevSpanRef.current = spanPx;
          const targetX = posToX(committedPos, sp);
          if (!p.initialized || p.x === null) {
            p.initialized = true;
            p.x = targetX;
            p.mode = 'idle';
            p.targetIdx = committedPos;
            p.animTargetIdx = committedPos;
            p.targetX = targetX;
            p.pulsed = true;
            applyKnobPx(p.x);
            return;
          }
          if (dragRef.current || dragIndex !== null) return;
          if (p.rafId && p.animTargetIdx === committedPos) return;
          if (!p.rafId && p.targetIdx === committedPos && Math.abs(p.x - targetX) <= 0.3) return;
          snapToIdx(committedPos, { reason: 'layout-sync' });
        }, [open, spanPx, committedPos, dragIndex, applyKnobPx, snapToIdx]);

        React.useEffect(() => () => {
          const p = physRef.current;
          if (p.rafId) { cancelAnimationFrame(p.rafId); p.rafId = 0; }
          dragRef.current = null;
        }, []);

        const rawPointerU = React.useCallback((clientX) => {
          const track = trackRef.current;
          if (!track) return 0;
          const rect = track.getBoundingClientRect();
          const span = Math.max(1, rect.width - 16);
          return clampNum((clientX - rect.left - 8) / span, 0, 1) * LAST_POS;
        }, []);

        const pickPosition = React.useCallback((position) => {
          const cur = stateRef.current;
          if (!cur) return;
          const idx = clampNum(Math.round(position), 0, LAST_POS);
          const gear = GEARS[idx];
          sendPatch({ gear, overrideEnabled: true });
        }, [sendPatch]);

        const onTrackPointerDown = React.useCallback((ev) => {
          if (ev.button !== 0) return;
          ev.preventDefault();
          // Do NOT stopPropagation: dsh-claude-style's native outside-click still sees pointerdown.
          const track = trackRef.current;
          try { track?.setPointerCapture?.(ev.pointerId); } catch { /* ignore */ }
          const knobEl = ev.target instanceof Element ? ev.target.closest('.dscg-knob') : null;
          const startIdx = clampNum(committedPos, 0, LAST_POS);
          dragRef.current = {
            pointerId: ev.pointerId, startX: ev.clientX, idx: startIdx, activeIdx: startIdx,
            moved: false, downOnKnob: Boolean(knobEl), downClientX: ev.clientX, currentU: startIdx,
          };
          traceRef.current.push({ op: 'down', startIdx, ts: Math.round(performance.now()) });
          setDragIndex(startIdx);
          snapToIdx(startIdx, { reason: 'down', pulse: false });
        }, [snapToIdx, committedPos]);

        const onTrackPointerMove = React.useCallback((ev) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== ev.pointerId) return;
          const prevIdx = drag.idx;
          const trackEl = trackRef.current;
          const rect = trackEl ? trackEl.getBoundingClientRect() : null;
          const nextIdx = rect
            ? dragDetentIndex(ev.clientX, rect.left, rect.width || 240, LAST_POS)
            : prevIdx;
          if (Math.abs(ev.clientX - drag.startX) >= 5 || nextIdx !== prevIdx) drag.moved = true;
          drag.idx = nextIdx;
          drag.activeIdx = nextIdx;
          drag.currentU = nextIdx;
          if (nextIdx !== prevIdx) {
            setDragIndex(nextIdx);
            snapToIdx(nextIdx, { reason: 'drag-step' });
          }
        }, [snapToIdx]);

        const endDrag = React.useCallback((ev, cancelled, reason) => {
          const drag = dragRef.current;
          traceRef.current.push({ op: 'endDrag', reason: reason || 'event', cancelled: Boolean(cancelled), activeIdx: drag ? drag.idx : null, evType: ev.type || '', ts: Math.round(performance.now()) });
          if (traceRef.current.length > 90) traceRef.current.splice(0, traceRef.current.length - 90);
          if (!drag || (ev.pointerId !== undefined && drag.pointerId !== ev.pointerId)) return;
          dragRef.current = null;
          const track = trackRef.current;
          try {
            if (track?.hasPointerCapture?.(drag.pointerId)) track.releasePointerCapture(drag.pointerId);
          } catch { /* ignore */ }
          setDragIndex(null);
          if (cancelled) {
            const s = stateRef.current;
            const back = !s ? 0 : indexOfGear(s.gear);
            snapToIdx(back, { reason: 'cancel' });
            return;
          }
          let idx = clampNum(Math.round(drag.idx), 0, LAST_POS);
          if (reason === 'pointerup' && track && typeof ev.clientX === 'number' && Number.isFinite(ev.clientX)) {
            const rect = track.getBoundingClientRect();
            idx = dragDetentIndex(ev.clientX, rect.left, rect.width || 240, LAST_POS);
          }
          pickPosition(idx);
          snapToIdx(idx, { reason: 'release' });
        }, [pickPosition, snapToIdx]);
        const onTrackKeyDown = React.useCallback((ev) => {
          const cur = stateRef.current;
          if (!cur) return;
          const curPos = indexOfGear(cur.gear);
          let next = curPos;
          if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') next = Math.max(0, curPos - 1);
          else if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') next = Math.min(LAST_POS, curPos + 1);
          else if (ev.key === 'Home') next = 0;
          else if (ev.key === 'End') next = LAST_POS;
          else return;
          ev.preventDefault();
          ev.stopPropagation();
          pickPosition(next);
          snapToIdx(next);
        }, [pickPosition, snapToIdx]);

        const sessionIdRef = React.useRef(sessionId);
        sessionIdRef.current = sessionId;
        React.useEffect(() => {
          window.__dshContextGear = {
            version: '0.2.21',
            getState: () => (stateRef.current ? { ...stateRef.current, sessionId: sessionIdRef.current } : null),
            getButtonCount: () => document.querySelectorAll('.dscg-btn').length,
            isSeatMode: () => Boolean(document.querySelector('[data-dscg-anchor="1"] .dscg-btn')),
            isPopoverOpen: () => Boolean(document.querySelector('[data-dscg-popover="1"]')),
            getPosition: () => {
              const s = stateRef.current;
              if (!s) return -1;
              return indexOfGear(s.gear);
            },
            getKnobX: () => {
              const track = trackRef.current;
              const knob = knobRef.current;
              if (!track || !knob) return null;
              return Math.round((knob.getBoundingClientRect().left - track.getBoundingClientRect().left) * 100) / 100;
            },
            getKnobPhysMode: () => physRef.current.mode,
            getSnapCount: () => snapCountRef.current,
            getPhysHistory: () => physRef.current.hist.slice(),
            getImpactWave: () => ({ ...impactWaveRef.current, now: performance.now() }),
            getSnapTrace: () => traceRef.current.slice(),
            getPhysNow: () => {
              const p = physRef.current;
              return {
                x: p.x, targetX: p.targetX, fromX: p.fromX, durMs: p.durMs, startTs: p.startTs,
                targetIdx: p.targetIdx, animTargetIdx: p.animTargetIdx, mode: p.mode,
                rafActive: Boolean(p.rafId), moving: Boolean(p.rafId),
                dragActiveIdx: dragRef.current ? dragRef.current.activeIdx : null,
                span: spanPxRef.current, now: performance.now(),
              };
            },
            isKnobMoving: () => Boolean(physRef.current.rafId),
          };
          return () => {
            try { delete window.__dshContextGear; } catch { /* ignore */ }
          };
        }, []);

        const label = state?.gearLabel ?? '300K';
        const isAuto = false; // Auto gear removed: Context Gear is manual-only (300K / 600K / 1M).
        const overrideOn = state?.overrideEnabled !== false;
        const btnLabel = label;
        const effShort = state?.overrideWindow
          ? formatTokensShort(state.overrideWindow)
          : state?.effectiveWindow
            ? formatTokensShort(state.effectiveWindow)
            : label;
        const catalogShort = state?.catalogWindow ? formatTokensShort(state.catalogWindow) : '';

        const btnAria = !overrideOn
          ? `上下文窗口 ${btnLabel}（临时窗口已关闭，点击打开面板）`
          : `上下文窗口 ${btnLabel}（手动模式，仅当前会话生效），点击打开面板`;

        let titleText = `上下文窗口 ${label} · 当前会话临时窗口（重启 DSH 后恢复默认）`;
        if (catalogShort) {
          titleText += ` · 模型默认窗口 ${catalogShort}`;
        }
        if (overrideOn) titleText += '（手动模式）';

        const buttonNode = h('button', {
          ref: btnRef,
          type: 'button',
          className: 'dscg-btn',
          'data-open': open ? 'true' : 'false',
          'data-auto': 'false',
          'data-muted': !overrideOn ? 'true' : 'false',
          'data-override': overrideOn ? 'true' : 'false',
          'data-gear': String(state?.gear ?? 300000),
          'aria-label': btnAria,
          'aria-haspopup': 'dialog',
          'aria-expanded': open ? 'true' : 'false',
          title: titleText,
          onPointerEnter: (ev) => {
            if (ev.pointerType && ev.pointerType !== 'mouse') return;
            hoverSuppressRef.current = false;
            hoverOverBtnRef.current = true;
            cancelHoverClose();
            if (!openRef.current) scheduleHoverOpen();
          },
          onPointerLeave: (ev) => {
            if (ev.pointerType && ev.pointerType !== 'mouse') return;
            hoverOverBtnRef.current = false;
            hoverSuppressRef.current = false;
            cancelHoverOpen();
            if (!hoverPinnedRef.current) scheduleHoverClose();
          },
          onClick: () => {
            cancelHoverOpen();
            cancelHoverClose();
            if (!openRef.current) {
              hoverPinnedRef.current = true;
              setOpen(true);
            } else if (hoverPinnedRef.current) {
              hoverPinnedRef.current = false;
              setOpen(false);
              if (hoverOverBtnRef.current) hoverSuppressRef.current = true;
            } else {
              hoverPinnedRef.current = true;
            }
          },
        },
          h('span', { className: 'dscg-label' }, btnLabel),
        );

        let statusText = '';
        let statusTone = 'normal';
        if (!overrideOn) {
          statusText = `临时窗口已关闭：跟随模型默认窗口${catalogShort ? `（${catalogShort}）` : ''}`;
        } else if (state?.catalogWindow && state.gear > state.catalogWindow) {
          statusText = `手动 ${label} 高于模型默认窗口 ${catalogShort}：超上游真实上限会报错，请选不高于默认窗口的档位`;
          statusTone = 'warn';
        } else if (state?.catalogWindow && state.gear < state.catalogWindow) {
          statusText = `手动 ${label} 低于模型默认 ${catalogShort}：提前压缩省额度，仅当前会话生效`;
        } else if (!state?.catalogWindow && state?.gear > 300000) {
          statusText = `手动 ${label} 仅当前会话生效：若超出上游真实窗口上限会报错`;
          statusTone = 'warn';
        } else {
          statusText = `手动 ${label} 仅当前会话生效：不改模型默认窗口配置`;
        }

        const trackPreviewPos = dragIndex !== null ? dragIndex : indexOfGear(state?.gear ?? 300000);
        const trackMode = String(GEARS[trackPreviewPos] || 300000);

        const popover = open
          ? createPortal(
              h('div', {
                ref: popRef,
                className: 'dscg-popover',
                'data-dscg-popover': '1',
                'data-ready': ready ? 'true' : 'false',
                'data-auto': 'false',
                'data-gear': String(state?.gear ?? 300000),
                role: 'dialog',
                'aria-label': '上下文窗口设置',
                style: { left: `${pos.left}px`, top: `${pos.top}px` },
                onPointerEnter: (ev) => {
                  if (ev.pointerType && ev.pointerType !== 'mouse') return;
                  hoverOverPopRef.current = true;
                  cancelHoverClose();
                },
                onPointerLeave: (ev) => {
                  if (ev.pointerType && ev.pointerType !== 'mouse') return;
                  hoverOverPopRef.current = false;
                  if (!hoverPinnedRef.current) scheduleHoverClose();
                },
              },
                h('div', { className: 'dscg-head' },
                  h('span', { className: 'dscg-title' }, '上下文窗口'),
                  dragIndex !== null
                    ? h('span', { className: 'dscg-value' }, LABELS[GEARS[dragIndex]] || label)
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
                    'data-auto': 'false',
                    'data-gear': String(state?.gear ?? 300000),
                    'data-dragging': dragIndex !== null ? 'true' : 'false',
                    role: 'slider',
                    tabIndex: 0,
                    'aria-label': '上下文窗口（300K、600K、1M）',
                    'aria-valuemin': 0,
                    'aria-valuemax': LAST_POS,
                    'aria-valuenow': dragIndex !== null ? dragIndex : indexOfGear(state?.gear ?? 300000),
                    'aria-valuetext': dragIndex !== null ? LABELS[GEARS[dragIndex]] : label,
                    onPointerDown: onTrackPointerDown,
                    onPointerMove: onTrackPointerMove,
                    onPointerUp: (ev) => endDrag(ev, false, 'pointerup'),
                    onPointerCancel: (ev) => endDrag(ev, true, 'pointercancel'),
                    onLostPointerCapture: (ev) => {
                      if (dragRef.current && dragRef.current.pointerId === ev.pointerId) endDrag(ev, false, 'lostpointercapture');
                    },
                    onKeyDown: onTrackKeyDown,
                  },
                    h('div', { className: 'dscg-track-hit' }),
                    h(ImpactSparks, { pulse, impactRef: impactWaveRef, matrixMaskRef }),
                    h('div', { ref: matrixClipRef, className: 'dscg-matrix-clip', 'aria-hidden': 'true' },
                      h(ParticleField, { mode: trackMode, impactRef: impactWaveRef, geomRef: matrixGeomRef, maskRef: matrixMaskRef }),
                    ),
                    h('div', {
                      ref: knobRef,
                      className: 'dscg-knob',
                    },
                      pulse.n > 0
                        ? [0, 1, 2].map((echoIdx) => h('span', {
                            key: pulse.n + '-' + echoIdx,
                            className: 'dscg-snap-ring dscg-echo-' + echoIdx,
                            style: { borderColor: SNAP_RING_COLORS[pulse.idx] || SNAP_RING_COLORS[1] },
                            'aria-hidden': 'true',
                            'data-echo': String(echoIdx),
                          }))
                        : null,
                    ),
                  ),
                ),
                h('div', { className: 'dscg-presets' },
                  [
                    { label: '300K', gear: 300000, kind: 'gear' },
                    { label: '600K', gear: 600000, kind: 'gear' },
                    { label: '1M', gear: 1000000, kind: 'gear' },
                  ].map((p, posIdx) => {
                    const active = dragIndex !== null
                      ? dragIndex === posIdx
                      : state?.gear === p.gear;
                    const ratio = posIdx / LAST_POS;
                    const leftCss = `calc(${(ratio * 100).toFixed(4)}% + ${(8 - ratio * 16).toFixed(4)}px)`;
                    return h('button', {
                      key: p.label,
                      type: 'button',
                      className: 'dscg-preset',
                      style: { left: leftCss },
                      'data-kind': p.kind,
                      'data-gear': String(p.gear),
                      'data-pos': String(posIdx),
                      'data-active': active ? 'true' : 'false',
                      'aria-label': `切换到 ${p.label} 档`,
                      'aria-pressed': active ? 'true' : 'false',
                      onClick: () => {
                        dragRef.current = null;
                        setDragIndex(null);
                        pickPosition(posIdx);
                        snapToIdx(posIdx);
                      },
                    }, p.label);
                  }),
                ),
                h('div', { className: 'dscg-divider' }),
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
        try { document.querySelectorAll('style[' + STYLE_ATTR + ']').forEach((el) => el.remove()); } catch { /* ignore */ }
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
