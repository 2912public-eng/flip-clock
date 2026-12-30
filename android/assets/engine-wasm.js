/* =====================================================================
   SPLIT - Shared Rust optimization core (WebAssembly + JS fallback)
   ---------------------------------------------------------------------
   rust/core is compiled to wasm32-unknown-unknown (no WASI, ~3 KB) and
   embedded below so the HTML, Android WebView and Rust/WebView2 desktop
   builds all execute the exact same adaptive governor and wallpaper
   clock-optimizer math. If WebAssembly is blocked, an equivalent pure-JS
   fallback runs so the app never breaks.
   ===================================================================== */
(function () {
  'use strict';

  const WASM_BASE64 = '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';

  const TIER = { Modern: 1, Standard: 2, Legacy: 3 };
  const TIER_NAMES = { 1: 'Modern', 2: 'Standard', 3: 'Legacy' };
  const ADAPTIVE = { auto: 0, quality: 1, eco: 2 };
  const OPTIMIZER = { off: 0, auto: 1, low: 2, lowpower: 2, lowPower: 2, balanced: 3, quality: 4 };

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  /* ── Pure JS fallback (mirrors rust/core/src/lib.rs) ─────────────── */
  const fallback = {
    classifyTier(cpus, ramMb, vramMb, sharedMb, featureLevel, warp, h264) {
      if (warp || (featureLevel > 0 && featureLevel < 11) || !h264 ||
          (cpus > 0 && cpus <= 2) || (ramMb > 0 && ramMb < 4096)) return 3;
      if (featureLevel >= 11 && h264 && cpus >= 6 && (ramMb === 0 || ramMb >= 8192) &&
          (vramMb >= 1024 || sharedMb >= 3072)) return 1;
      return 2;
    },
    computeProfile(tier, mode, governor, conserving) {
      const lvl = mode === 1 ? 0 : clamp(governor, 0, 3);
      const prof = (scale, maxW, maxH, fps, crossfade, occ, hud, qos) => ({
        renderScalePct: scale, maxWidth: maxW, maxHeight: maxH,
        adaptiveFpsCap: fps, allowCrossfade: crossfade,
        partialOcclusionPct: occ, hudMinRefreshMs: hud, mediaEcoQos: qos,
      });
      if (conserving) return prof(60, 1280, 720, 20, false, 85, 2000, true);
      let scale, maxW, maxH;
      if (mode === 1) { scale = 100; maxW = 0; maxH = 0; }
      else if (mode === 0) {
        if (tier === 1) {
          if (lvl <= 1) { scale = 100; maxW = 0; maxH = 0; }
          else if (lvl === 2) { scale = 85; maxW = 1920; maxH = 1080; }
          else { scale = 75; maxW = 1600; maxH = 900; }
        } else if (tier === 2) {
          if (lvl === 0) { scale = 85; maxW = 1600; maxH = 900; }
          else if (lvl === 1) { scale = 75; maxW = 1600; maxH = 900; }
          else { scale = 70; maxW = 1280; maxH = 720; }
        } else {
          if (lvl <= 1) { scale = 70; maxW = 1280; maxH = 720; }
          else { scale = 60; maxW = 1280; maxH = 720; }
        }
      } else {
        if (tier === 1) {
          if (lvl === 0) { scale = 85; maxW = 1920; maxH = 1080; }
          else { scale = 75; maxW = 1600; maxH = 900; }
        } else { scale = 65; maxW = 1280; maxH = 720; }
      }
      let fps;
      if (mode === 1) fps = tier === 1 ? 60 : tier === 2 ? 45 : 30;
      else if (mode === 0) {
        if (tier === 1) fps = lvl <= 1 ? 60 : lvl === 2 ? 45 : 30;
        else if (tier === 2) fps = lvl === 0 ? 45 : lvl === 1 ? 30 : 24;
        else fps = 20;
      } else fps = tier === 1 ? 30 : 20;
      const crossfade = !(mode === 2 || (tier === 3 && lvl >= 1) || lvl >= 2);
      const occ = mode === 1 ? 85 : (lvl >= 2 ? 70 : 85);
      let hud;
      if (mode === 1) hud = 500;
      else if (mode === 0) {
        if (tier === 1 && lvl <= 1) hud = 500;
        else if (tier === 2 && lvl === 0) hud = 1000;
        else if (lvl === 2) hud = 1500;
        else hud = 2000;
      } else hud = 2000;
      return prof(scale, maxW, maxH, fps, crossfade, occ, hud, mode === 2 || tier === 3);
    },
    clockPlan(mode, tier, showSeconds, hasEffects, requestedFps) {
      const clockRefreshMs = showSeconds ? 1000 : 60000;
      const req = requestedFps === 0 ? 60 : requestedFps;
      switch (mode) {
        case 1: return { clockRefreshMs, effectFps: req, effectDensityPct: 100, cacheClockLayer: true, pauseWhenHidden: true, reduceEffects: false };
        case 3: return { clockRefreshMs, effectFps: tier === 1 ? 30 : 24, effectDensityPct: 85, cacheClockLayer: true, pauseWhenHidden: true, reduceEffects: true };
        case 4: return { clockRefreshMs, effectFps: req, effectDensityPct: 100, cacheClockLayer: true, pauseWhenHidden: true, reduceEffects: false };
        case 2: return { clockRefreshMs, effectFps: hasEffects ? 10 : 1, effectDensityPct: tier === 3 ? 35 : 45, cacheClockLayer: true, pauseWhenHidden: true, reduceEffects: true };
        case 0: return { clockRefreshMs: 1000, effectFps: requestedFps === 0 ? 60 : requestedFps, effectDensityPct: 100, cacheClockLayer: false, pauseWhenHidden: true, reduceEffects: false };
        default: {
          const fps = tier === 1 ? 30 : tier === 2 ? 24 : 15;
          const density = tier === 1 ? 90 : tier === 2 ? 75 : 55;
          return { clockRefreshMs, effectFps: fps, effectDensityPct: density, cacheClockLayer: true, pauseWhenHidden: true, reduceEffects: tier !== 1 };
        }
      }
    },
    optimizedDimensions(w, h, tier, mode) {
      let maxDim;
      if (tier === 3) maxDim = 1280;
      else if (mode === 2) maxDim = 1600;
      else if (tier === 2 && mode === 0) maxDim = 1920;
      else maxDim = 2560;
      const longest = Math.max(w, h, 1);
      if (longest <= maxDim) return [Math.max(1, w), Math.max(1, h)];
      const scale = maxDim / longest;
      return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
    },
    stepPlaylist(current, count, direction) {
      if (!count) return 0;
      const cur = ((current % count) + count) % count;
      return direction >= 0 ? (cur + 1) % count : (cur + count - 1) % count;
    },
  };

  /* ── Load the embedded Rust WebAssembly module synchronously ─────── */
  let exports = null;
  let backend = 'js-fallback';
  try {
    if (typeof WebAssembly !== 'undefined' && WebAssembly.Module && WebAssembly.Instance) {
      const bin = atob(WASM_BASE64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const mod = new WebAssembly.Module(bytes);
      const inst = new WebAssembly.Instance(mod, {});
      const ex = inst.exports;
      if (typeof ex.sc_classify_tier === 'function' && typeof ex.sc_clock_refresh_ms === 'function') {
        exports = ex;
        backend = 'rust-wasm';
      }
    }
  } catch (e) {
    exports = null;
    backend = 'js-fallback';
  }

  function wClassify(f) {
    if (exports) {
      return exports.sc_classify_tier(
        f.logicalCpus >>> 0, f.totalRamMb >>> 0, f.dedicatedVramMb >>> 0,
        f.sharedMemMb >>> 0, f.featureLevelMajor >>> 0,
        f.isWarp ? 1 : 0, f.hwH264_1080p ? 1 : 0
      );
    }
    return fallback.classifyTier(
      f.logicalCpus, f.totalRamMb, f.dedicatedVramMb, f.sharedMemMb,
      f.featureLevelMajor, f.isWarp, f.hwH264_1080p
    );
  }

  function wProfile(tier, mode, governor, conserving) {
    if (exports) {
      const t = tier >>> 0, m = mode >>> 0, g = clamp(governor | 0, 0, 3), c = conserving ? 1 : 0;
      return {
        renderScalePct: exports.sc_render_scale_pct(t, m, g, c),
        maxWidth: 0, maxHeight: 0,
        adaptiveFpsCap: exports.sc_adaptive_fps(t, m, g, c, 0),
        allowCrossfade: !!exports.sc_crossfade_allowed(t, m, g, c),
        partialOcclusionPct: 85,
        hudMinRefreshMs: exports.sc_hud_refresh_ms(t, m, g, c),
        mediaEcoQos: m === 2 || t === 3,
      };
    }
    return fallback.computeProfile(tier, mode, governor, conserving);
  }

  function wClampDims(tier, mode, governor, conserving, width, height) {
    if (exports) {
      const t = tier >>> 0, m = mode >>> 0, g = clamp(governor | 0, 0, 3), c = conserving ? 1 : 0;
      return [
        exports.sc_clamped_width(t, m, g, c, width >>> 0, height >>> 0) || 1,
        exports.sc_clamped_height(t, m, g, c, width >>> 0, height >>> 0) || 1,
      ];
    }
    const p = fallback.computeProfile(tier, mode, governor, conserving);
    let w = Math.max(1, Math.floor(width * p.renderScalePct / 100));
    let h = Math.max(1, Math.floor(height * p.renderScalePct / 100));
    // Mirror Rust integer clamping keeping aspect ratio.
    if (p.maxWidth > 0 && w > p.maxWidth) {
      const ratio = p.maxWidth / w; w = p.maxWidth; h = Math.max(1, Math.floor(h * ratio));
    }
    if (p.maxHeight > 0 && h > p.maxHeight) {
      const ratio = p.maxHeight / h; h = p.maxHeight; w = Math.max(1, Math.floor(w * ratio));
    }
    return [Math.max(1, w), Math.max(1, h)];
  }

  function wClock(field, mode, tier, showSeconds, hasEffects, requestedFps) {
    const args = [mode >>> 0, tier >>> 0, showSeconds ? 1 : 0, hasEffects ? 1 : 0, requestedFps >>> 0];
    if (exports) {
      if (field === 'clockRefreshMs') return exports.sc_clock_refresh_ms.apply(null, args);
      if (field === 'effectFps') return exports.sc_effect_fps.apply(null, args);
      if (field === 'effectDensityPct') return exports.sc_effect_density_pct.apply(null, args);
      if (field === 'cacheClockLayer') return !!exports.sc_cache_clock_layer.apply(null, args);
    }
    return fallback.clockPlan(args[0], args[1], !!args[2], !!args[3], args[4])[field];
  }

  function modeCodeFor(mode) {
    if (mode === 'quality') return 1;
    if (mode === 'eco') return 2;
    return 0;
  }

  /* ── Hardware fact detection (browser heuristics + optional desktop) ── */
  let factOverride = null;
  let currentTier = 2;
  let currentFacts = null;

  function detectFacts() {
    const cpus = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) ? navigator.hardwareConcurrency : 4;
    const devMemGb = (typeof navigator !== 'undefined' && typeof navigator.deviceMemory === 'number' && navigator.deviceMemory > 0)
      ? navigator.deviceMemory : 8;
    let renderer = '';
    let webgl2 = false;
    try {
      const c = document.createElement('canvas');
      const gl2 = c.getContext('webgl2');
      webgl2 = !!gl2;
      const gl = gl2 || c.getContext('webgl');
      if (gl) {
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || '';
      }
    } catch (e) { /* ignore */ }
    const low = /swiftshader|llvmpipe|basic render|software|warp/i.test(renderer);
    const totalRamMb = Math.round(devMemGb * 1024);
    const facts = {
      logicalCpus: cpus,
      totalRamMb: totalRamMb,
      dedicatedVramMb: devMemGb >= 8 ? 2048 : (devMemGb >= 4 ? 512 : 0),
      sharedMemMb: Math.round(devMemGb * 512),
      featureLevelMajor: webgl2 ? 12 : 10,
      isWarp: low,
      hwH264_1080p: !low,
      gpuRenderer: renderer || 'Browser GPU',
      source: 'browser-heuristic',
    };
    if (factOverride) {
      facts.logicalCpus = factOverride.logicalCpus || facts.logicalCpus;
      facts.totalRamMb = factOverride.totalRamMb || facts.totalRamMb;
      facts.dedicatedVramMb = factOverride.dedicatedVramMb != null ? factOverride.dedicatedVramMb : facts.dedicatedVramMb;
      facts.sharedMemMb = factOverride.sharedMemMb != null ? factOverride.sharedMemMb : facts.sharedMemMb;
      facts.featureLevelMajor = factOverride.featureLevelMajor || facts.featureLevelMajor;
      facts.isWarp = factOverride.isWarp != null ? !!factOverride.isWarp : facts.isWarp;
      facts.hwH264_1080p = factOverride.hwH264_1080p != null ? !!factOverride.hwH264_1080p : facts.hwH264_1080p;
      if (factOverride.gpuRenderer) facts.gpuRenderer = factOverride.gpuRenderer;
      facts.source = factOverride.source || 'desktop-host';
    }
    return facts;
  }

  function setFacts(partial) {
    factOverride = Object.assign({}, factOverride || {}, partial || {});
    currentFacts = detectFacts();
    currentTier = wClassify(currentFacts);
    return { tier: currentTier, tierName: TIER_NAMES[currentTier] || 'Standard', facts: currentFacts };
  }

  currentFacts = detectFacts();
  currentTier = wClassify(currentFacts);

  function profile(o) {
    o = o || {};
    const tier = o.tier || currentTier;
    const requested = o.requestedFps == null ? 0 : (o.requestedFps >>> 0);
    const conserving = !!o.conserving;
    const modeName = o.mode || 'auto';
    let p;
    if (modeName === 'custom') {
      const c = o.custom || {};
      const scale = clamp(Number(c.renderScalePct != null ? c.renderScalePct : 85), 40, 100);
      const maxW = Math.max(0, Number(c.maxWidth) || 0);
      const maxH = Math.max(0, Number(c.maxHeight) || 0);
      const fps = clamp(Number(c.fpsCap) || 30, 10, 120);
      const allowCross = c.crossfade !== false && !conserving && scale >= 70;
      p = {
        renderScalePct: conserving ? 60 : scale,
        maxWidth: conserving ? 1280 : maxW,
        maxHeight: conserving ? 720 : maxH,
        adaptiveFpsCap: conserving ? 20 : fps,
        allowCrossfade: conserving ? false : allowCross,
        partialOcclusionPct: 85,
        hudMinRefreshMs: clamp(Number(c.hudRefreshMs) || 1000, 250, 4000),
        mediaEcoQos: conserving || scale <= 70,
        mode: 'custom',
      };
    } else if (modeName === 'always') {
      // Balanced adaptive cap on every machine (never drops into Legacy profile).
      const t = Math.min(tier, 2);
      const m = 0;
      const base = wProfile(t, m, 0, conserving);
      p = {
        renderScalePct: base.renderScalePct,
        maxWidth: fallback.computeProfile(t, m, 0, conserving).maxWidth,
        maxHeight: fallback.computeProfile(t, m, 0, conserving).maxHeight,
        adaptiveFpsCap: base.adaptiveFpsCap,
        allowCrossfade: base.allowCrossfade,
        partialOcclusionPct: base.partialOcclusionPct,
        hudMinRefreshMs: base.hudMinRefreshMs,
        mediaEcoQos: base.mediaEcoQos,
        mode: 'always',
      };
    } else {
      const m = modeCodeFor(modeName);
      const base = wProfile(tier, m, o.governorLevel || 0, conserving);
      const jb = fallback.computeProfile(tier, m, o.governorLevel || 0, conserving);
      p = {
        renderScalePct: base.renderScalePct,
        maxWidth: jb.maxWidth,
        maxHeight: jb.maxHeight,
        adaptiveFpsCap: base.adaptiveFpsCap,
        allowCrossfade: base.allowCrossfade,
        partialOcclusionPct: base.partialOcclusionPct,
        hudMinRefreshMs: base.hudMinRefreshMs,
        mediaEcoQos: base.mediaEcoQos,
        mode: modeName,
      };
    }
    const effFps = requested === 0 ? p.adaptiveFpsCap : Math.min(requested, p.adaptiveFpsCap);
    p.effectiveFps = Math.max(1, effFps);
    if (o.width && o.height) {
      let dims;
      if (modeName === 'custom') {
        let w = Math.max(1, Math.floor(o.width * p.renderScalePct / 100));
        let h = Math.max(1, Math.floor(o.height * p.renderScalePct / 100));
        if (p.maxWidth > 0 && w > p.maxWidth) { const r = p.maxWidth / w; w = p.maxWidth; h = Math.max(1, Math.floor(h * r)); }
        if (p.maxHeight > 0 && h > p.maxHeight) { const r = p.maxHeight / h; h = p.maxHeight; w = Math.max(1, Math.floor(w * r)); }
        dims = [w, h];
      } else if (modeName === 'always') {
        dims = wClampDims(Math.min(tier, 2), 0, 0, conserving, o.width, o.height);
      } else {
        dims = wClampDims(tier, modeCodeFor(modeName), o.governorLevel || 0, conserving, o.width, o.height);
      }
      p.clampedWidth = dims[0];
      p.clampedHeight = dims[1];
    }
    return p;
  }

  function clockPlan(o) {
    o = o || {};
    const mode = OPTIMIZER[o.mode] != null ? OPTIMIZER[o.mode] : 1;
    const tier = o.tier || currentTier;
    const showSeconds = !!o.showSeconds;
    const hasEffects = !!o.hasEffects;
    const requestedFps = o.requestedFps == null ? 0 : (o.requestedFps >>> 0);
    if (!exports) return fallback.clockPlan(mode, tier, showSeconds, hasEffects, requestedFps);
    return {
      clockRefreshMs: wClock('clockRefreshMs', mode, tier, showSeconds, hasEffects, requestedFps),
      effectFps: wClock('effectFps', mode, tier, showSeconds, hasEffects, requestedFps),
      effectDensityPct: wClock('effectDensityPct', mode, tier, showSeconds, hasEffects, requestedFps),
      cacheClockLayer: wClock('cacheClockLayer', mode, tier, showSeconds, hasEffects, requestedFps),
      pauseWhenHidden: mode !== 0 ? true : true,
      reduceEffects: mode === 2 || mode === 3 || (mode === 1 && tier !== 1),
      mode: o.mode || 'auto',
    };
  }

  function optimizedDimensions(w, h, tier, modeName) {
    const t = (tier || currentTier) >>> 0;
    const m = modeCodeFor(modeName || 'auto');
    if (exports) {
      return [
        exports.sc_optimized_width(w >>> 0, h >>> 0, t, m) || 1,
        exports.sc_optimized_height(w >>> 0, h >>> 0, t, m) || 1,
      ];
    }
    return fallback.optimizedDimensions(w, h, t, m);
  }

  function stepPlaylist(current, count, direction) {
    if (exports) return exports.sc_step_playlist(current >>> 0, count >>> 0, direction | 0) >>> 0;
    return fallback.stepPlaylist(current, count, direction);
  }

  window.SplitEngine = {
    version: '1.0.0',
    backend: backend,
    hasWasm: !!exports,
    tierNames: TIER_NAMES,
    classifyTier: function (partial) { return setFacts(partial); },
    detectFacts: detectFacts,
    setFacts: setFacts,
    getTier: function () { return currentTier; },
    getTierName: function () { return TIER_NAMES[currentTier] || 'Standard'; },
    getFacts: function () { return Object.assign({}, currentFacts, { tier: currentTier }); },
    profile: profile,
    clockPlan: clockPlan,
    optimizedDimensions: optimizedDimensions,
    stepPlaylist: stepPlaylist,
  };
})();
