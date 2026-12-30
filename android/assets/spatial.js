/* =====================================================================
   SPLIT - Spatial UI depth driver (spatial.js)
   ---------------------------------------------------------------------
   Feeds two CSS custom properties on <html> (--sp-px / --sp-py, clamped
   to [-1, 1]) from pointer position. CSS in spatial.css turns those into
   a subtle parallax offset on the floating chrome and the ambient light.
   Runs as a SplitFrame task so it sleeps when idle, hidden or reduced.
   ===================================================================== */
(function () {
  'use strict';

  const root = document.documentElement;
  if (!root) return;

  const reduceMQ = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  let enabled = true;
  let targetX = 0, targetY = 0;
  let curX = 0, curY = 0;
  let wired = false;
  let taskAdded = false;

  function reduced() {
    return !!(reduceMQ && reduceMQ.matches);
  }
  function perfLite() {
    const d = root.dataset || {};
    return d.perf === 'lite' || root.classList.contains('perf-lite');
  }
  function active() {
    if (!enabled || reduced() || perfLite() || document.hidden) return false;
    return Math.abs(targetX - curX) > 0.0015 || Math.abs(targetY - curY) > 0.0015;
  }
  function apply() {
    const x = Math.round(curX * 1000) / 1000;
    const y = Math.round(curY * 1000) / 1000;
    root.style.setProperty('--sp-px', String(x));
    root.style.setProperty('--sp-py', String(y));
  }
  function step() {
    const k = 0.14;
    curX += (targetX - curX) * k;
    curY += (targetY - curY) * k;
    if (Math.abs(targetX - curX) < 0.0015) curX = targetX;
    if (Math.abs(targetY - curY) < 0.0015) curY = targetY;
    apply();
  }
  function wake() {
    if (window.SplitFrame && typeof window.SplitFrame.wake === 'function') {
      window.SplitFrame.wake();
    }
  }
  function register() {
    if (taskAdded || !window.SplitFrame) return;
    taskAdded = true;
    window.SplitFrame.add('spatial-parallax', step, active);
  }
  function onPointer(e) {
    if (!enabled || reduced() || perfLite()) return;
    if (e.pointerType === 'touch') return;
    const w = window.innerWidth || 1;
    const h = window.innerHeight || 1;
    targetX = Math.max(-1, Math.min(1, (e.clientX / w) * 2 - 1));
    targetY = Math.max(-1, Math.min(1, (e.clientY / h) * 2 - 1));
    wake();
  }
  function reset() {
    targetX = 0;
    targetY = 0;
    wake();
  }
  function onVisibility() {
    if (document.hidden) reset();
  }
  function onMotionChange() {
    if (reduced() || perfLite()) reset();
  }

  function init() {
    if (wired) return;
    wired = true;
    root.classList.add('spatial-on');
    register();
    window.addEventListener('pointermove', onPointer, { passive: true });
    window.addEventListener('blur', reset);
    document.addEventListener('mouseleave', reset);
    document.addEventListener('visibilitychange', onVisibility);
    if (reduceMQ) {
      if (typeof reduceMQ.addEventListener === 'function') reduceMQ.addEventListener('change', onMotionChange);
      else if (typeof reduceMQ.addListener === 'function') reduceMQ.addListener(onMotionChange);
    }
  }

  function setEnabled(on) {
    enabled = on !== false;
    if (!enabled) {
      targetX = 0;
      targetY = 0;
      curX = 0;
      curY = 0;
      apply();
    }
    root.classList.toggle('spatial-on', enabled);
    if (enabled) wake();
  }

  window.SplitSpatial = {
    init: init,
    setEnabled: setEnabled,
    isEnabled: function () { return enabled; },
    state: function () { return { enabled: enabled, x: curX, y: curY, targetX: targetX, targetY: targetY, reduced: reduced(), perfLite: perfLite() }; },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
