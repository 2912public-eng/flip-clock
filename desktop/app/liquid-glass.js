/* ═══════════════════════════════════════════════════════
   LIQUID GLASS OPTICS — real WebGL refraction material
   Shader & material model adapted from the Liquid Glass
   Optical UI Studio reference (SDF bevel refraction,
   dispersion, frost, caustics, fresnel rim).

   Performance design:
   - refraction texture re-composited from the live backdrop every
     rAF frame (no artificial frame-skip cadence, no getImageData probe)
   - texture capped at tier max dimension (1280px; 640px on software GL)
   - element rects: full pass every 2nd frame, dynamic elements
     (dock thumb, toast) measured per frame
   - software rasterizer detection: lower internal render scale and
     texture tier; tiered auto-degrade → CSS fallback only if the
     renderer stalls below ~18 fps
   - MutationObserver instead of polling for new surfaces

   Fallback: the CSS glass material in style.css whenever
   WebGL / motion / wallpaper conditions are not met.
   ═══════════════════════════════════════════════════════ */
(() => {
  'use strict';

  const STORE_KEY = 'flipclock.liquid.v1';
  const body = document.body;
  const root = document.documentElement;
  const reduceMQ = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* ── Preference ── */
  let pref = 'on';
  try {
    const v = localStorage.getItem(STORE_KEY);
    if (v === 'on' || v === 'off') pref = v;
  } catch (e) { /* private mode */ }

  /* ── WebGL context ── */
  const canvas = document.createElement('canvas');
  canvas.id = 'lg-gl';
  canvas.setAttribute('aria-hidden', 'true');
  const glOpts = {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'default',
  };
  let gl = null;
  try {
    gl = canvas.getContext('webgl', glOpts) || canvas.getContext('experimental-webgl', glOpts);
  } catch (e) { gl = null; }
  let supported = !!gl;
  let degradedOff = false;

  /* Software rasterizers (Basic Render Driver, SwiftShader, llvmpipe)
     pay per-pixel CPU cost, so start on the lowest tier and render the
     refraction canvas at a reduced internal resolution. */
  let softwareGL = false;
  if (gl) {
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const rn = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
      softwareGL = /basic render driver|swiftshader|llvmpipe|softpipe|software/i.test(rn);
    } catch (e) { softwareGL = false; }
  }

  /* ── Surface registry (draw order = paint order) ──
     [selector, type (0 = panel, 1 = lens bubble), frost, veil, zoom, rim, dispersion]
     Panels FIRST so controls inside them (pills in cards)
     are painted on top instead of being veiled over. */
  const RULES = [
    ['.settings-card, .world-card, .alarm-card, .lap-panel, .focus-config-card, .empty-state, .shortcuts-strip, .wx-preview-stage, .ring-content, .wg-glass, .wg-drawer, .wg-empty-card', 0, 0.9, 0.48, 1, 0, 1],
    ['.main-nav', 0, 0.4, 0.16, 1, 0, 1],
    ['.dock-thumb', 1, 0.15, 0.05, 1.3, 0.6, 1],
    ['.pill-toggle, .btn-secondary, .btn-ghost, .minimal-exit', 0, 0.55, 0.3, 1, 0, 0],
    ['.toast', 0, 0.7, 0.35, 1, 0, 1],
  ];
  const MAX_SURFACES = 140;
  let surfaces = [];

  function cssRadiusPx(el) {
    try {
      const v = parseFloat(getComputedStyle(el).borderTopLeftRadius);
      return isFinite(v) && v > 0 ? v : 0;
    } catch (e) { return 0; }
  }

  function collect() {
    const next = [];
    for (const rule of RULES) {
      const sel = rule[0];
      const dyn = sel.indexOf('dock-thumb') >= 0 || sel.indexOf('toast') >= 0 || sel.indexOf('wg-') >= 0;
      document.querySelectorAll(sel).forEach((el) => {
        next.push({
          el,
          type: rule[1], frost: rule[2], veil: rule[3],
          zoom: rule[4], rim: rule[5], disp: rule[6],
          dyn,
          radPx: cssRadiusPx(el), rad: 0.06,
          vis: false, x: 0, y: 0, w: 0, h: 0,
        });
      });
    }
    surfaces = next.length > MAX_SURFACES ? next.slice(0, MAX_SURFACES) : next;
  }

  /* ── Shaders (GLSL ES 1.0) ── */
  const VS = [
    'attribute vec2 p;',
    'uniform vec4 r;',
    'varying vec2 v;',
    'void main(){',
    '  v=p;',
    '  vec2 s=r.xy+p*r.zw;',
    '  gl_Position=vec4(s.x*2.-1.,1.-s.y*2.,0.,1.);',
    '}',
  ].join('\n');

  const FS = [
    'precision highp float;',
    'varying vec2 v;',
    'uniform sampler2D bg;',
    'uniform vec4 r;',
    'uniform vec2 sz;',
    'uniform float ior,thk,bev,dsp,frs,cst,zoom,td,spc,fres,lm,lightM,eb,mr,va,tp,rad;',
    'uniform vec3 tint,ld;',
    'float smax(float a,float b,float k){float h=max(k-abs(a-b),0.)/max(k,.0005);return max(a,b)+h*h*k*.25;}',
    'float sd(vec2 p,vec2 b,float rd){vec2 q=abs(p)-b+rd;return min(max(q.x,q.y),0.)+length(max(q,0.))-rd;}',
    'float sdS(vec2 p,vec2 b,float rd,float k){vec2 q=abs(p)-b+rd;return min(smax(q.x,q.y,k),0.)+length(max(q,0.))-rd;}',
    'vec3 samp(vec2 uv,float b){vec2 u=clamp(uv,.002,.998);if(b<.0005)return texture2D(bg,u).rgb;float o=b*.78;',
    '  return texture2D(bg,clamp(uv+vec2(o,o),.002,.998)).rgb*.25+texture2D(bg,clamp(uv+vec2(-o,o),.002,.998)).rgb*.25',
    '  +texture2D(bg,clamp(uv+vec2(o,-o),.002,.998)).rgb*.25+texture2D(bg,clamp(uv+vec2(-o,-o),.002,.998)).rgb*.25;}',
    'vec3 sampD(vec2 uv,float b){vec2 u=clamp(uv,.002,.998);if(b<.0005)return texture2D(bg,u).rgb;float o=b*.85;',
    '  return (texture2D(bg,clamp(uv+vec2(0.,o),.002,.998)).rgb+texture2D(bg,clamp(uv+vec2(o*.866,-o*.5),.002,.998)).rgb',
    '  +texture2D(bg,clamp(uv+vec2(-o*.866,-o*.5),.002,.998)).rgb)*.3333333;}',
    'void main(){',
    '  float a=sz.x/max(sz.y,1.);vec2 p=(v-.5)*vec2(a,1.),h=vec2(a*.5,.5);float rd=clamp(rad,.018,.46);',
    '  float isD=(tp>.5&&tp<1.5)?1.:0.;float ins=isD>.5?mix(.006,.03,clamp(lm*.45,0.,1.)):.005;vec2 hb=h-ins;',
    '  float d=sd(p,hb,rd);float al=1.-smoothstep(-.009,.009,d);if(al<=.001)discard;',
    '  float minD=min(sz.x,sz.y),bw=mix(5.,min(26.,minD*.44),bev)/max(sz.y,1.),ed=clamp(-d/max(bw,.02),0.,1.);',
    '  vec2 bu=r.xy+v*r.zw;float br=frs*.013,thS=thk/16.;',
    '  if(ed>=.995&&isD<.5){vec3 col=samp(bu,br);float op=.18*td;if(op>.001)col=col*exp(-(1.-tint)*op*2.8)+tint*(op*.22);',
    '    if(va>.001)col=mix(col,lightM>.5?mix(vec3(.96),tint,.14):mix(vec3(.04,.04,.06),tint,.12),va);',
    '    gl_FragColor=vec4(clamp(col,0.,1.)*al,al);return;}',
    '  float sk=max(rd*0.720,bw*.9),e=.004,d0=sdS(p,hb,rd,sk);',
    '  vec2 g=vec2(sdS(p+vec2(e,0.),hb,rd,sk)-d0,sdS(p+vec2(0.,e),hb,rd,sk)-d0);float gl2=length(g);g=gl2>.0001?(g/gl2):vec2(0.);',
    '  float sl=pow(1.-ed,1.2)*(1.-smoothstep(.65,1.,ed))*.94;vec3 N=normalize(vec3(g*sl,sqrt(max(.08,1.-sl*sl)))),V=vec3(0.,0.,1.);',
    '  bu-=(v-.5)*r.zw*(clamp((zoom-1.)*.24,0.,.16)*(1.-ed*.35));vec3 col;float dp=dsp*.055,rs=.068*thS;',
    '  if(dp<.001||(ed>.82&&isD<.5)){col=samp(bu+refract(-V,N,1./max(1.01,ior)).xy*rs,br);}else{',
    '    col.r=sampD(bu+refract(-V,N,1./max(1.01,ior-dp)).xy*rs,br).r;',
    '    col.g=sampD(bu+refract(-V,N,1./max(1.01,ior)).xy*rs,br).g;',
    '    col.b=sampD(bu+refract(-V,N,1./max(1.01,ior+dp)).xy*rs,br).b;}',
    '  float op=mix(.18,1.,pow(1.-ed,1.45))*td;if(op>.001)col=col*exp(-(1.-tint)*op*2.8)+tint*(op*.22);',
    '  if(va>.001)col=mix(col,lightM>.5?mix(vec3(.96),tint,.14):mix(vec3(.04,.04,.06),tint,.12),va);',
    '  if(lightM>.5)col-=(1.-smoothstep(0.,.24,ed))*.07;',
    '  vec3 L=normalize(ld),H=normalize(L+V);float es=max(spc,mr*.55),ef=max(fres,mr),rm=smoothstep(.09,0.,abs(ed-.045));',
    '  col+=pow(max(dot(N,H),0.),64.)*1.05*es+pow(1.-max(dot(N,V),0.),3.)*ef*.52;',
    '  col+=(lightM>.5?vec3(.16):vec3(1.))*rm*max(eb,mr)*.5;',
    '  col+=pow(max(dot(N,normalize(vec3(-L.xy,.45))),0.),6.)*(1.-ed)*.28*cst*(isD>.5?1.:.4);',
    '  gl_FragColor=vec4(clamp(col,0.,1.)*al,al);',
    '}',
  ].join('\n');

  let prog = null;
  let tex = null;
  const U = {};

  function setupGL() {
    if (!gl) return false;
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.warn('[liquid-glass] shader compile failed:', gl.getShaderInfoLog(s));
        return null;
      }
      return s;
    };
    const vs = sh(gl.VERTEX_SHADER, VS);
    const fs = sh(gl.FRAGMENT_SHADER, FS);
    if (!vs || !fs) return false;

    prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn('[liquid-glass] program link failed:', gl.getProgramInfoLog(prog));
      return false;
    }
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW);
    const pl = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(pl);
    gl.vertexAttribPointer(pl, 2, gl.FLOAT, false, 0, 0);

    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    ['bg', 'r', 'sz', 'ior', 'thk', 'bev', 'dsp', 'frs', 'cst', 'zoom', 'td', 'spc', 'fres', 'lm', 'lightM', 'eb', 'mr', 'va', 'tint', 'ld', 'tp', 'rad']
      .forEach((k) => { U[k] = gl.getUniformLocation(prog, k); });
    return true;
  }

  if (supported) supported = setupGL();

  /* ── Texture pipeline: composite the live backdrop (+ weather) each frame ──
     No throttling and no getImageData probe: the backdrop drifts every frame,
     so the refraction texture must follow on the same rAF beat to stay in
     sync with the canvas behind the glass. */
  const src = document.createElement('canvas');
  const sctx = src.getContext('2d', { alpha: true });

  let texDirty = true;
  let texReady = false;

  /* Perf tiers: [max texture dimension, dispersion on] */
  const TIERS = [
    { max: 1280, disp: true },
    { max: 960, disp: false },
    { max: 640, disp: false },
  ];
  let tier = softwareGL ? TIERS.length - 1 : 0;

  const RECT_INTERVAL = 30;  // full rect pass every 2nd 60 Hz frame, every frame at 30 Hz

  let backEl = null;
  let wxEl = null;
  let wxActive = false;
  let wxCheckedAt = -1e9;

  function weatherActive(now) {
    if (now - wxCheckedAt > 400) {
      wxCheckedAt = now;
      try {
        const c = window.SplitWeather && window.SplitWeather.getConfig ? window.SplitWeather.getConfig() : null;
        wxActive = !!(c && c.enabled && (c.primary !== 'none' || (c.secondaries && c.secondaries.length)));
      } catch (e) { wxActive = false; }
    }
    return wxActive;
  }

  function uploadTexture(now) {
    if (!backEl) backEl = document.getElementById('glass-backdrop');
    const back = backEl;
    if (!back || !back.width || !back.height) return;
    let wx = null;
    if (weatherActive(now)) {
      if (!wxEl) wxEl = document.getElementById('weather-canvas');
      if (wxEl && wxEl.width && wxEl.height) wx = wxEl;
    }

    // Composite at tier-capped resolution.
    const maxDim = TIERS[Math.min(tier, TIERS.length - 1)].max;
    const k = Math.min(1, maxDim / Math.max(back.width, back.height));
    const tw = Math.max(1, Math.round(back.width * k));
    const th = Math.max(1, Math.round(back.height * k));
    if (src.width !== tw || src.height !== th) {
      src.width = tw;
      src.height = th;
      texDirty = true;
    }
    // Backdrop is opaque and fills the canvas — no clear needed.
    sctx.drawImage(back, 0, 0, tw, th);
    if (wx) sctx.drawImage(wx, 0, 0, tw, th);

    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (texDirty) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      texDirty = false;
      texReady = true;
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
    }
  }

  /* ── Sizing ── */
  function sizeCanvas() {
    // Software rasterizers draw on the CPU, so the refraction canvas renders
    // at 0.75× CSS resolution (bilinear-upscaled by CSS): edges, bevels and
    // the full-quality frost sampling stay smooth without a heavy fill cost.
    const cap = softwareGL ? 0.75 : 1.5;
    const dpr = Math.min(window.devicePixelRatio || 1, cap);
    const w = Math.max(1, Math.round(window.innerWidth * dpr));
    const h = Math.max(1, Math.round(window.innerHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
  }

  /* ── Light direction (studio reference: azimuth 275°, elevation 10°) ── */
  const AZ = (275 * Math.PI) / 180;
  const EL = (10 * Math.PI) / 180;
  const LD = [Math.cos(AZ) * Math.cos(EL), Math.sin(AZ) * Math.cos(EL), Math.max(0.15, Math.sin(EL))];

  /* ── Element rects ── */
  function measure(s, vw, vh) {
    if (typeof s.el.checkVisibility === 'function') {
      if (!s.el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) { s.vis = false; return; }
    } else if (parseFloat(getComputedStyle(s.el).opacity) < 0.01) {
      s.vis = false;
      return;
    }
    const r = s.el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) {
      s.vis = false;
      return;
    }
    s.vis = true;
    s.x = r.left;
    s.y = r.top;
    s.w = r.width;
    s.h = r.height;
    // Shader shape follows the element's real CSS corner radius
    // (pill radii like 999px clamp to .46 → capsule/circle).
    s.rad = Math.max(0.018, Math.min(0.46, s.radPx / Math.max(1, r.height)));
  }

  /* ── Performance monitor → tiered degrade ──
     Note: some environments (software compositing, remote preview panes)
     already run at ~30 Hz with a blank page. Only genuinely stalling
     frames (>55 ms sustained) should trigger the CSS fallback; mild
     overhead just drops the texture tier. */
  let perfEma = 16.7;
  let badTier = 0;
  let badOff = 0;
  let lastT = 0;

  function perf(t) {
    if (!lastT) { lastT = t; return; }
    const dt = Math.min(120, t - lastT);
    perfEma += (dt - perfEma) * 0.05;
    if (perfEma > 55) {
      badOff++;
      badTier = 0;
    } else {
      badOff = Math.max(0, badOff - 2);
      if (perfEma > 38) badTier++;
      else badTier = Math.max(0, badTier - 2);
      if (badTier > 60) badTier = 60;
    }
    if (badOff > 150) {
      badOff = 0;
      perfEma = 16.7;
      degradedOff = true;
      evaluate();
      syncUI();
    } else if (badTier > 60 && tier < TIERS.length - 1) {
      badTier = 0;
      perfEma = 16.7;
      tier++;
    }
    lastT = t;
  }

  /* ── Render loop ── */
  let active = false;
  let lastFull = -1e9;

  function draw(vw, vh) {
    if (!texReady) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(prog);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(U.bg, 0);
    gl.uniform1f(U.ior, 2.4);
    gl.uniform1f(U.thk, 40);
    gl.uniform1f(U.bev, 1);
    gl.uniform1f(U.cst, 1.5);
    gl.uniform1f(U.td, 0);
    gl.uniform1f(U.spc, 0.3);
    gl.uniform1f(U.fres, 0.1);
    gl.uniform1f(U.lm, 0.45);
    gl.uniform1f(U.lightM, root.getAttribute('data-theme') === 'light' ? 1 : 0);
    gl.uniform1f(U.eb, 0.24);
    gl.uniform3f(U.tint, 1, 1, 1);
    gl.uniform3f(U.ld, LD[0], LD[1], LD[2]);
    const dispTier = TIERS[Math.min(tier, TIERS.length - 1)].disp;

    for (const s of surfaces) {
      if (!s.vis) continue;
      gl.uniform4f(U.r, s.x / vw, s.y / vh, s.w / vw, s.h / vh);
      gl.uniform2f(U.sz, s.w, s.h);
      gl.uniform1f(U.tp, s.type);
      gl.uniform1f(U.zoom, s.zoom);
      gl.uniform1f(U.mr, s.rim);
      gl.uniform1f(U.va, s.veil);
      gl.uniform1f(U.frs, s.frost);
      gl.uniform1f(U.rad, s.rad);
      gl.uniform1f(U.dsp, dispTier && s.disp ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
  }

  function frame(t) {
    if (!active) return;

    perf(t);
    sizeCanvas();

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (t - lastFull >= RECT_INTERVAL) {
      for (const s of surfaces) measure(s, vw, vh);
      lastFull = t;
    } else {
      for (const s of surfaces) if (s.dyn) measure(s, vw, vh);
    }

    uploadTexture(t);
    draw(vw, vh);
  }

  /* ── Activation ── */
  function evaluate() {
    const want = supported
      && pref === 'on'
      && !degradedOff
      && !reduceMQ.matches
      && root.dataset.perf !== 'lite'
      && !root.classList.contains('perf-lite')
      && !body.classList.contains('has-wallpaper');

    if (want && !active) {
      active = true;
      body.classList.add('lg-active');
      collect();
      sizeCanvas();
      lastFull = -1e9;
      window.SplitFrame.wake();
    } else if (!want && active) {
      active = false;
      body.classList.remove('lg-active');
      lastT = 0;
      if (gl && !gl.isContextLost()) {
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
    }
    syncUI();
  }

  /* ── Settings toggle ── */
  const btnOn = document.querySelector('[data-liquid="on"]');
  const btnOff = document.querySelector('[data-liquid="off"]');

  function syncUI() {
    if (!btnOn || !btnOff) return;
    btnOn.classList.toggle('is-active', pref === 'on');
    btnOff.classList.toggle('is-active', pref === 'off');
    if (!supported) {
      btnOn.disabled = true;
      btnOff.disabled = true;
      const note = 'WebGL is unavailable — CSS glass is used instead';
      btnOn.title = note;
      btnOff.title = note;
    } else if (degradedOff) {
      btnOn.title = 'GPU could not sustain the effect — CSS glass is being used';
    } else {
      btnOn.title = '';
      btnOff.title = '';
    }
  }

  function setPref(v) {
    pref = v;
    if (v === 'on') {
      // explicit user opt-in re-arms the effect after a perf fallback
      degradedOff = false;
      tier = softwareGL ? TIERS.length - 1 : 0;
      perfEma = 16.7;
      badTier = 0;
      badOff = 0;
    }
    try { localStorage.setItem(STORE_KEY, v); } catch (e) { /* ignore */ }
    evaluate();
  }

  if (btnOn) btnOn.addEventListener('click', () => setPref('on'));
  if (btnOff) btnOff.addEventListener('click', () => setPref('off'));

  const resetBtn = document.getElementById('btn-reset-settings');
  if (resetBtn) resetBtn.addEventListener('click', () => setPref('on'));

  /* ── Environment watchers ── */
  new MutationObserver(() => evaluate()).observe(body, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('split-perf-changed', () => evaluate());
  if (reduceMQ.addEventListener) reduceMQ.addEventListener('change', () => evaluate());

  // New surfaces (alarms, laps, world cards, toasts) → re-collect, debounced.
  let collectTimer = 0;
  new MutationObserver(() => {
    if (collectTimer) return;
    collectTimer = setTimeout(() => {
      collectTimer = 0;
      if (active) collect();
    }, 200);
  }).observe(body, { childList: true, subtree: true });

  window.addEventListener('resize', () => { if (active) sizeCanvas(); }, { passive: true });
  // Scrolling moves every rect → force a full pass on the next frame.
  window.addEventListener('scroll', () => { lastFull = -1e9; }, { passive: true });

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    supported = false;
    evaluate();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    if (setupGL()) {
      supported = true;
      texDirty = true;
      texReady = false;
      lastSig = null;
      evaluate();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) lastT = 0; // don't count hidden time as a frame gap
  });

  /* ── Boot ── */
  document.body.appendChild(canvas);
  collect();
  window.SplitFrame.add('liquid-glass', frame, () => active);
  evaluate();
})();
