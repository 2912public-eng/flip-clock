/* ═══════════════════════════════════════════════════════════
   Chronos — All-in-One Clock · Application logic
   Modules: Core · Clock/Dashboard · World · Sound · Alarms
            Stopwatch · Timers · Calendar · Focus · Settings
   ═══════════════════════════════════════════════════════════ */
(() => {
  "use strict";

  /* ───────────────────────── Core helpers ───────────────────────── */
  const $  = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const pad = (n, len = 2) => String(n).padStart(len, "0");
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const icon = (name, cls = "") => `<svg class="icon ${cls}"><use href="#i-${name}"/></svg>`;
  const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const DAY_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const MS = { sec: 1000, min: 60000, hour: 3600000, day: 86400000 };
  const LS = "chronos.";

  /* ───────────────────────── Storage ───────────────────────── */
  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(LS + key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(LS + key, JSON.stringify(value)); return true; }
      catch { toast("Could not save — browser storage may be full or blocked.", "error"); return false; }
    },
    remove(key) { try { localStorage.removeItem(LS + key); } catch {} },
    keys() { return Object.keys(localStorage).filter((k) => k.startsWith(LS)); }
  };

  /* ───────────────────────── Settings ───────────────────────── */
  const DEFAULT_SETTINGS = {
    theme: "dark", accent: "#4f8cff", design: "classic", fontScale: 100,
    showSeconds: true, use24: false, analogSeconds: true, volume: 70,
    notifications: false, focusNotify: true, snoozeMin: 5, alarmStopMin: 2
  };
  let settings = Object.assign({}, DEFAULT_SETTINGS, store.get("settings", {}));
  const saveSettings = () => store.set("settings", settings);

  function readableInk(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
    if (!m) return "#ffffff";
    const n = parseInt(m[1], 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    return lum > 0.62 ? "#0b1220" : "#ffffff";
  }

  function applyTheme() {
    const root = document.documentElement;
    root.dataset.theme = settings.theme === "light" ? "light" : "dark";
    root.dataset.hideAnalogSec = settings.analogSeconds ? "0" : "1";
    const st = root.style;
    st.setProperty("--accent", settings.accent);
    st.setProperty("--accent-ink", readableInk(settings.accent));
    st.setProperty("--clock-scale", String((Number(settings.fontScale) || 100) / 100));
    $$(".digital").forEach((el) => {
      el.classList.remove("clock-design-classic", "clock-design-light", "clock-design-mono", "clock-design-bold");
      el.classList.add("clock-design-" + settings.design);
    });
    const tUse = $("#themeToggle use");
    if (tUse) tUse.setAttribute("href", settings.theme === "light" ? "#i-moon" : "#i-sun");
    $("#themeToggle").title = settings.theme === "light" ? "Switch to dark theme (T)" : "Switch to light theme (T)";
    syncSettingsUI();
  }

  function syncSettingsUI() {
    const setSeg = (id, attr, val) => $$("#" + id + " button").forEach((b) => b.classList.toggle("active", b.dataset[attr] === val));
    setSeg("setTheme", "theme", settings.theme);
    $$("#accentSwatches .swatch[data-accent]").forEach((b) => b.classList.toggle("active", b.dataset.accent.toLowerCase() === String(settings.accent).toLowerCase()));
    const custom = $("#accentCustom");
    if (custom && /^#[0-9a-f]{6}$/i.test(settings.accent)) custom.value = settings.accent;
    const map = {
      setDesign: settings.design,
      setFontScale: settings.fontScale,
      setVolume: settings.volume,
      setSnooze: settings.snoozeMin,
      setAlarmStop: settings.alarmStopMin
    };
    for (const id in map) { const el = $("#" + id); if (el) el.value = map[id]; }
    const checks = {
      setShowSeconds: settings.showSeconds, set24: settings.use24, setAnalogSeconds: settings.analogSeconds,
      setNotifications: settings.notifications, setFocusNotify: settings.focusNotify
    };
    for (const id in checks) { const el = $("#" + id); if (el) el.checked = !!checks[id]; }
    const fsVal = $("#setFontScaleVal"); if (fsVal) fsVal.textContent = settings.fontScale + "%";
    const volVal = $("#setVolumeVal"); if (volVal) volVal.textContent = settings.volume + "%";
    const alarmVol = $("#alarmVol"); if (alarmVol) { alarmVol.value = settings.volume; $("#alarmVolVal").textContent = settings.volume + "%"; }
    updateNotifUI();
  }

  function toggleTheme() {
    settings.theme = settings.theme === "dark" ? "light" : "dark";
    saveSettings(); applyTheme();
  }

  /* ───────────────────────── Notifications ───────────────────────── */
  const notifSupported = "Notification" in window;

  function notifPermission() { return notifSupported ? Notification.permission : "unsupported"; }

  function updateNotifUI() {
    const el = $("#notifStatus");
    if (!el) return;
    const perm = notifPermission();
    if (!notifSupported) el.textContent = "This browser does not support notifications. In-app alerts will still appear.";
    else if (perm === "granted") el.textContent = settings.notifications ? "Notifications are enabled for this browser." : "Permission granted, but notifications are switched off below.";
    else if (perm === "denied") el.textContent = "Notifications are blocked by the browser. Allow them in site settings to turn them on.";
    else el.textContent = "Turn on the switch to allow your browser to show reminders.";
  }

  async function requestNotifPermission() {
    if (!notifSupported) { toast("This browser does not support notifications.", "error"); return "unsupported"; }
    try { return await Notification.requestPermission(); }
    catch { return Notification.permission; }
  }

  function notify(title, body, tag = "chronos") {
    if (!settings.notifications || !notifSupported || Notification.permission !== "granted") return false;
    try { new Notification(title, { body, tag, silent: true }); return true; }
    catch { return false; }
  }

  /* ───────────────────────── Toasts & confirm ───────────────────────── */
  function toast(message, type = "info", ms = 3400) {
    const wrap = $("#toasts");
    if (!wrap) return;
    while (wrap.children.length >= 4) wrap.firstElementChild.remove();
    const el = document.createElement("div");
    el.className = "toast " + type;
    const ic = type === "success" ? "check" : type === "error" ? "x" : "bell";
    el.innerHTML = `${icon(ic)}<span>${esc(message)}</span>`;
    wrap.appendChild(el);
    setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 260); }, ms);
  }

  let confirmResolve = null;
  function askConfirm(title, text, okLabel = "Confirm") {
    return new Promise((resolve) => {
      confirmResolve = resolve;
      $("#confirmTitle").textContent = title;
      $("#confirmText").textContent = text;
      $("#confirmOk").textContent = okLabel;
      $("#confirmOverlay").hidden = false;
      $("#confirmOk").focus();
    });
  }
  function closeConfirm(value) {
    $("#confirmOverlay").hidden = true;
    if (confirmResolve) { const r = confirmResolve; confirmResolve = null; r(!!value); }
  }
  $("#confirmOk").addEventListener("click", () => closeConfirm(true));
  $("#confirmCancel").addEventListener("click", () => closeConfirm(false));
  $("#confirmOverlay").addEventListener("click", (e) => { if (e.target.id === "confirmOverlay") closeConfirm(false); });

  /* ───────────────────────── Time & zone helpers ───────────────────────── */
  const LOCAL_TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } })();

  const partsCache = new Map();
  function zonedParts(date, tz) {
    let dtf = partsCache.get(tz);
    if (!dtf) {
      dtf = new Intl.DateTimeFormat("en-GB", {
        timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
        weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit"
      });
      partsCache.set(tz, dtf);
    }
    const o = {};
    for (const p of dtf.formatToParts(date)) o[p.type] = p.value;
    return { y: +o.year, mo: +o.month, d: +o.day, h: (+o.hour) % 24, mi: +o.minute, s: +o.second, wd: o.weekday };
  }

  function utcOffsetMinutes(tz, date = new Date()) {
    try {
      const p = zonedParts(date, tz);
      const asUTC = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
      return Math.round((asUTC - (date.getTime() - date.getMilliseconds())) / 60000);
    } catch { return -date.getTimezoneOffset(); }
  }

  function utcOffsetLabel(tz, date = new Date()) {
    const m = utcOffsetMinutes(tz, date);
    const sign = m < 0 ? "−" : "+";
    const a = Math.abs(m);
    return `UTC${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
  }

  function tzAbbrev(tz, date = new Date()) {
    try {
      const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(date).find((x) => x.type === "timeZoneName");
      return p ? p.value : "";
    } catch { return ""; }
  }

  function dayNumber(y, mo, d) { return Math.floor(Date.UTC(y, mo - 1, d) / MS.day); }

  function fmtHM(h, mi, use24, ampmInline = true) {
    if (use24) return `${pad(h)}:${pad(mi)}`;
    const h12 = h % 12 || 12;
    return `${h12}:${pad(mi)}${ampmInline ? (h >= 12 ? " PM" : " AM") : ""}`;
  }

  const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseDateKey = (k) => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
  const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  function relTime(ms) {
    const abs = Math.abs(ms);
    const d = Math.floor(abs / MS.day), h = Math.floor((abs % MS.day) / MS.hour), m = Math.floor((abs % MS.hour) / MS.min);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m`;
    return `${Math.max(0, Math.round(abs / 1000))}s`;
  }

  /* ───────────────────────── Navigation ───────────────────────── */
  const VIEW_ORDER = ["dashboard", "world", "alarm", "stopwatch", "timer", "calendar", "focus", "settings"];
  let currentView = "dashboard";

  function switchView(view, opts = {}) {
    if (!VIEW_ORDER.includes(view)) return;
    currentView = view;
    $$(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + view));
    $$(".nav-item").forEach((b) => {
      const on = b.dataset.view === view;
      b.classList.toggle("active", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    const sec = $("#view-" + view);
    $("#viewTitle").textContent = (sec && sec.dataset.title) || view;
    if (!opts.silent) { try { history.replaceState(null, "", "#" + view); } catch {} }
    $("#content").scrollTop = 0;
    document.dispatchEvent(new CustomEvent("viewchange", { detail: view }));
  }
  $$(".nav-item").forEach((b) => b.addEventListener("click", () => switchView(b.dataset.view)));
  window.addEventListener("hashchange", () => {
    const v = location.hash.slice(1);
    if (VIEW_ORDER.includes(v) && v !== currentView) switchView(v, { silent: true });
  });

  /* ───────────────────────── Global ticker ───────────────────────── */
  const tickers = [];
  const onTick = (fn) => tickers.push(fn);
  let lastTickDay = dateKey();
  function tick() {
    const now = new Date();
    for (const fn of tickers) { try { fn(now, Date.now()); } catch (err) { console.error(err); } }
    const dk = dateKey(now);
    if (dk !== lastTickDay) {
      lastTickDay = dk;
      document.dispatchEvent(new CustomEvent("daychange"));
    }
  }
  setInterval(tick, 200);
  setInterval(() => { try { tick(); } catch {} }, 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });

  /* ───────────────────────── Dashboard clock ───────────────────────── */
  const el = {
    greeting: $("#greeting"), dashDate: $("#dashDate"), digH: $("#digH"), digM: $("#digM"), digS: $("#digS"),
    digSecWrap: $("#digSecWrap"), digAmPm: $("#digAmPm"), dayNightBadge: $("#dayNightBadge"),
    dayNightText: $("#dayNightText"), dayNightIcon: $("#dayNightIcon use"), dayDot: $("#dayDot"),
    tzText: $("#tzText"), sideTz: $("#sideTz"), miniTime: $("#miniTime"), miniDate: $("#miniDate"),
    dashFormatLabel: $("#dashFormatLabel"), dashFormatBtn: $("#dashFormatBtn"),
    aHour: $("#aHour"), aMin: $("#aMin"), aSec: $("#aSec"),
    cmDate: $("#cmDate"), cmH: $("#cmH"), cmM: $("#cmM"), cmS: $("#cmS"), cmSecWrap: $("#cmSecWrap"),
    cmAmPm: $("#cmAmPm"), cmTz: $("#cmTz"), cmClock: $("#cmClock")
  };

  function buildAnalog() {
    const ticks = $("#aTicks"), nums = $("#aNumerals");
    let t = "";
    for (let i = 0; i < 60; i++) {
      const major = i % 5 === 0;
      const ang = (i * 6 * Math.PI) / 180;
      const r1 = major ? 80 : 85, r2 = 90;
      const x1 = 100 + Math.sin(ang) * r1, y1 = 100 - Math.cos(ang) * r1;
      const x2 = 100 + Math.sin(ang) * r2, y2 = 100 - Math.cos(ang) * r2;
      t += `<line class="a-tick${major ? " major" : ""}" x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}"/>`;
    }
    ticks.innerHTML = t;
    let n = "";
    for (let k = 1; k <= 12; k++) {
      const ang = (k * 30 * Math.PI) / 180;
      const x = 100 + Math.sin(ang) * 67, y = 100 - Math.cos(ang) * 67;
      n += `<text class="a-num" x="${x.toFixed(2)}" y="${y.toFixed(2)}">${k}</text>`;
    }
    nums.innerHTML = n;
  }

  function greetingFor(h) {
    if (h >= 5 && h < 12) return "Good morning";
    if (h >= 12 && h < 17) return "Good afternoon";
    if (h >= 17 && h < 21) return "Good evening";
    return "Good night";
  }

  function updateClock(now) {
    const h = now.getHours(), mi = now.getMinutes(), s = now.getSeconds(), ms = now.getMilliseconds();
    const use24 = !!settings.use24;
    const hh = use24 ? pad(h) : String(h % 12 || 12);

    /* digital */
    if (el.digH.textContent !== hh) el.digH.textContent = hh;
    el.digM.textContent = pad(mi);
    el.digS.textContent = pad(s);
    el.digSecWrap.hidden = !settings.showSeconds;
    el.digAmPm.hidden = use24;
    if (!use24) el.digAmPm.textContent = h >= 12 ? "PM" : "AM";
    el.dashFormatLabel.textContent = use24 ? "Switch to 12-hour" : "Switch to 24-hour";

    /* date & greeting */
    el.greeting.textContent = greetingFor(h);
    const dateStr = `${DAY_FULL[now.getDay()]}, ${now.getDate()} ${MONTHS[now.getMonth()]} ${now.getFullYear()}`;
    if (el.dashDate.textContent !== dateStr) el.dashDate.textContent = dateStr;

    /* day / night indicator (daytime = 06:00–17:59) */
    const isDay = h >= 6 && h < 18;
    if (el.dayNightBadge.dataset.mode !== (isDay ? "day" : "night")) {
      el.dayNightBadge.dataset.mode = isDay ? "day" : "night";
      el.dayNightBadge.classList.toggle("day", isDay);
      el.dayNightText.textContent = isDay ? "Daytime" : "Night";
      el.dayNightIcon.setAttribute("href", isDay ? "#i-sun" : "#i-moon");
    }
    const dayPct = ((h * 3600 + mi * 60 + s + ms / 1000) / 86400) * 100;
    el.dayDot.style.left = dayPct.toFixed(2) + "%";

    /* timezone */
    const tzLabel = utcOffsetLabel(LOCAL_TZ, now);
    if (el.tzText.textContent !== tzLabel) {
      el.tzText.textContent = tzLabel;
      el.sideTz.textContent = `${LOCAL_TZ.replace(/_/g, " ")} · ${tzLabel}`;
      el.cmTz.textContent = `${LOCAL_TZ.replace(/_/g, " ")} · ${tzLabel}`;
    }

    /* analog */
    const secFloat = s + ms / 1000;
    const secDeg = secFloat * 6;
    const minDeg = (mi + secFloat / 60) * 6;
    const hourDeg = ((h % 12) + mi / 60 + secFloat / 3600) * 30;
    el.aHour.setAttribute("transform", `rotate(${hourDeg.toFixed(2)} 100 100)`);
    el.aMin.setAttribute("transform", `rotate(${minDeg.toFixed(2)} 100 100)`);
    el.aSec.setAttribute("transform", `rotate(${secDeg.toFixed(2)} 100 100)`);

    /* mini clock in topbar */
    const mins = use24 ? `${pad(h)}:${pad(mi)}` : `${h % 12 || 12}:${pad(mi)} ${h >= 12 ? "PM" : "AM"}`;
    if (el.miniTime.textContent !== mins) el.miniTime.textContent = mins;
    const miniDateStr = `${DAY_NAMES[now.getDay()]}, ${now.getDate()} ${MONTHS[now.getMonth()].slice(0, 3)}`;
    if (el.miniDate.textContent !== miniDateStr) el.miniDate.textContent = miniDateStr;

    /* fullscreen clock mode */
    if (clockModeOn) {
      el.cmH.textContent = hh;
      el.cmM.textContent = pad(mi);
      el.cmS.textContent = pad(s);
      el.cmSecWrap.hidden = !settings.showSeconds;
      el.cmAmPm.hidden = use24;
      if (!use24) el.cmAmPm.textContent = h >= 12 ? "PM" : "AM";
      if (el.cmDate.textContent !== dateStr) el.cmDate.textContent = `${greetingFor(h)} · ${dateStr}`;
    }
  }

  /* ───────────────────────── Fullscreen clock mode ───────────────────────── */
  let clockModeOn = false;
  function setClockMode(on) {
    clockModeOn = on;
    $("#clockMode").hidden = !on;
    if (on) { updateClock(new Date()); }
    try {
      if (on && !document.fullscreenElement && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
      } else if (!on && document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    } catch {}
  }
  $("#clockModeExit").addEventListener("click", () => setClockMode(false));
  $("#dashFullscreen").addEventListener("click", () => setClockMode(true));
  $("#fsBtn").addEventListener("click", async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
      else toast("Fullscreen is not supported in this browser.", "error");
    } catch { toast("Fullscreen was blocked by the browser.", "error"); }
  });
  document.addEventListener("fullscreenchange", () => {
    const on = !!document.fullscreenElement;
    const use = $("#fsBtn use");
    if (use) use.setAttribute("href", on ? "#i-x" : "#i-expand");
    $("#fsBtn").title = on ? "Exit fullscreen (F)" : "Fullscreen (F)";
  });

  $("#dashFormatBtn").addEventListener("click", () => {
    settings.use24 = !settings.use24;
    saveSettings(); syncSettingsUI(); updateClock(new Date());
    toast(`Switched to ${settings.use24 ? "24-hour" : "12-hour"} time.`, "info", 1800);
  });
  $("#themeToggle").addEventListener("click", toggleTheme);

  /* ───────────────────────── Keyboard shortcuts ───────────────────────── */
  document.addEventListener("keydown", (e) => {
    const t = e.target;
    const tag = (t && t.tagName ? t.tagName : "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || (t && t.isContentEditable)) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key >= "1" && e.key <= "8") {
      e.preventDefault(); switchView(VIEW_ORDER[Number(e.key) - 1]); return;
    }
    if (e.ctrlKey || e.metaKey) return;
    if (!$("#confirmOverlay").hidden) { if (e.key === "Escape") closeConfirm(false); return; }
    if (!$("#alarmOverlay").hidden) return;
    if (clockModeOn) { if (e.key === "Escape" || e.key.toLowerCase() === "f") { e.preventDefault(); setClockMode(false); } return; }
    const key = e.key.toLowerCase();
    if (key === "t") { toggleTheme(); }
    else if (key === "f") { e.preventDefault(); setClockMode(true); }
    else if (e.key === " ") {
      if (currentView === "stopwatch") { e.preventDefault(); Stopwatch.toggle(); }
      else if (currentView === "focus") { e.preventDefault(); Focus.toggle(); }
    }
    else if (key === "l" && currentView === "stopwatch") { Stopwatch.lap(); }
    else if (e.key === "Escape" && document.fullscreenElement) { try { document.exitFullscreen(); } catch {} }
  });

  /* ───────────────────────── World Clock ───────────────────────── */
  const CITIES = [
    { city: "UTC", country: "Coordinated Universal Time", tz: "UTC" },
    { city: "New Delhi", country: "India", tz: "Asia/Kolkata" },
    { city: "Mumbai", country: "India", tz: "Asia/Kolkata" },
    { city: "Bengaluru", country: "India", tz: "Asia/Kolkata" },
    { city: "Dubai", country: "United Arab Emirates", tz: "Asia/Dubai" },
    { city: "Riyadh", country: "Saudi Arabia", tz: "Asia/Riyadh" },
    { city: "Doha", country: "Qatar", tz: "Asia/Qatar" },
    { city: "Tehran", country: "Iran", tz: "Asia/Tehran" },
    { city: "Karachi", country: "Pakistan", tz: "Asia/Karachi" },
    { city: "Dhaka", country: "Bangladesh", tz: "Asia/Dhaka" },
    { city: "Kathmandu", country: "Nepal", tz: "Asia/Kathmandu" },
    { city: "Colombo", country: "Sri Lanka", tz: "Asia/Colombo" },
    { city: "Bangkok", country: "Thailand", tz: "Asia/Bangkok" },
    { city: "Singapore", country: "Singapore", tz: "Asia/Singapore" },
    { city: "Kuala Lumpur", country: "Malaysia", tz: "Asia/Kuala_Lumpur" },
    { city: "Jakarta", country: "Indonesia", tz: "Asia/Jakarta" },
    { city: "Manila", country: "Philippines", tz: "Asia/Manila" },
    { city: "Hong Kong", country: "Hong Kong", tz: "Asia/Hong_Kong" },
    { city: "Shanghai", country: "China", tz: "Asia/Shanghai" },
    { city: "Beijing", country: "China", tz: "Asia/Shanghai" },
    { city: "Taipei", country: "Taiwan", tz: "Asia/Taipei" },
    { city: "Seoul", country: "South Korea", tz: "Asia/Seoul" },
    { city: "Tokyo", country: "Japan", tz: "Asia/Tokyo" },
    { city: "London", country: "United Kingdom", tz: "Europe/London" },
    { city: "Dublin", country: "Ireland", tz: "Europe/Dublin" },
    { city: "Lisbon", country: "Portugal", tz: "Europe/Lisbon" },
    { city: "Paris", country: "France", tz: "Europe/Paris" },
    { city: "Brussels", country: "Belgium", tz: "Europe/Brussels" },
    { city: "Amsterdam", country: "Netherlands", tz: "Europe/Amsterdam" },
    { city: "Berlin", country: "Germany", tz: "Europe/Berlin" },
    { city: "Zurich", country: "Switzerland", tz: "Europe/Zurich" },
    { city: "Rome", country: "Italy", tz: "Europe/Rome" },
    { city: "Madrid", country: "Spain", tz: "Europe/Madrid" },
    { city: "Vienna", country: "Austria", tz: "Europe/Vienna" },
    { city: "Prague", country: "Czechia", tz: "Europe/Prague" },
    { city: "Warsaw", country: "Poland", tz: "Europe/Warsaw" },
    { city: "Stockholm", country: "Sweden", tz: "Europe/Stockholm" },
    { city: "Oslo", country: "Norway", tz: "Europe/Oslo" },
    { city: "Copenhagen", country: "Denmark", tz: "Europe/Copenhagen" },
    { city: "Athens", country: "Greece", tz: "Europe/Athens" },
    { city: "Istanbul", country: "Türkiye", tz: "Europe/Istanbul" },
    { city: "Moscow", country: "Russia", tz: "Europe/Moscow" },
    { city: "Reykjavik", country: "Iceland", tz: "Atlantic/Reykjavik" },
    { city: "Cairo", country: "Egypt", tz: "Africa/Cairo" },
    { city: "Casablanca", country: "Morocco", tz: "Africa/Casablanca" },
    { city: "Accra", country: "Ghana", tz: "Africa/Accra" },
    { city: "Lagos", country: "Nigeria", tz: "Africa/Lagos" },
    { city: "Nairobi", country: "Kenya", tz: "Africa/Nairobi" },
    { city: "Addis Ababa", country: "Ethiopia", tz: "Africa/Addis_Ababa" },
    { city: "Johannesburg", country: "South Africa", tz: "Africa/Johannesburg" },
    { city: "New York", country: "United States", tz: "America/New_York" },
    { city: "Toronto", country: "Canada", tz: "America/Toronto" },
    { city: "Chicago", country: "United States", tz: "America/Chicago" },
    { city: "Mexico City", country: "Mexico", tz: "America/Mexico_City" },
    { city: "Denver", country: "United States", tz: "America/Denver" },
    { city: "Los Angeles", country: "United States", tz: "America/Los_Angeles" },
    { city: "Vancouver", country: "Canada", tz: "America/Vancouver" },
    { city: "Anchorage", country: "United States", tz: "America/Anchorage" },
    { city: "Honolulu", country: "United States", tz: "Pacific/Honolulu" },
    { city: "Bogotá", country: "Colombia", tz: "America/Bogota" },
    { city: "Lima", country: "Peru", tz: "America/Lima" },
    { city: "Santiago", country: "Chile", tz: "America/Santiago" },
    { city: "Buenos Aires", country: "Argentina", tz: "America/Argentina/Buenos_Aires" },
    { city: "São Paulo", country: "Brazil", tz: "America/Sao_Paulo" },
    { city: "Sydney", country: "Australia", tz: "Australia/Sydney" },
    { city: "Melbourne", country: "Australia", tz: "Australia/Melbourne" },
    { city: "Brisbane", country: "Australia", tz: "Australia/Brisbane" },
    { city: "Perth", country: "Australia", tz: "Australia/Perth" },
    { city: "Auckland", country: "New Zealand", tz: "Pacific/Auckland" },
    { city: "Fiji", country: "Fiji", tz: "Pacific/Fiji" }
  ];

  const norm = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const prettyTz = (tz) => tz.split("/").pop().replace(/_/g, " ");

  function localCityEntry() {
    const match = CITIES.find((c) => c.tz === LOCAL_TZ);
    return match
      ? { city: match.city, country: match.country, tz: LOCAL_TZ }
      : { city: prettyTz(LOCAL_TZ), country: "Your location", tz: LOCAL_TZ };
  }

  let worldCities = store.get("world", null);
  const saveWorld = () => store.set("world", worldCities);
  if (!Array.isArray(worldCities)) {
    worldCities = [Object.assign({ id: uid(), fav: false }, localCityEntry())];
    saveWorld();
  }
  let worldRefs = new Map();

  function renderWorld() {
    const grid = $("#worldGrid");
    worldRefs = new Map();
    if (!worldCities.length) {
      grid.innerHTML = `<div class="empty" style="grid-column:1/-1">No cities saved yet. Search for a city above, or add your current location to start a world clock.</div>`;
    } else {
      grid.innerHTML = worldCities.map((c) => {
        const isLocal = c.tz === LOCAL_TZ;
        return `<article class="card city-card ${c.fav ? "fav" : ""}" data-id="${c.id}">
          <div class="city-card-top">
            <div>
              <div class="city-name">${esc(c.city)}</div>
              <div class="city-country">${esc(c.country)}${isLocal ? ' · <span class="local-tag">Local</span>' : ""}</div>
            </div>
            <div class="city-actions">
              <button type="button" class="icon-btn fav-btn ${c.fav ? "active" : ""}" data-act="fav" title="${c.fav ? "Remove from favourites" : "Mark as favourite"}" aria-label="Favourite ${esc(c.city)}" aria-pressed="${c.fav}">${icon("star")}</button>
              <button type="button" class="icon-btn danger" data-act="remove" title="Remove city" aria-label="Remove ${esc(c.city)}">${icon("trash")}</button>
            </div>
          </div>
          <div class="city-time"><span class="ct-time">--:--</span><small class="ct-ampm"></small></div>
          <div class="city-meta"><span class="ct-date">—</span><span class="ct-off">UTC</span><span class="city-daydiff ct-diff">Same day</span></div>
        </article>`;
      }).join("");
      $$(".city-card", grid).forEach((card) => {
        worldRefs.set(card.dataset.id, {
          time: $(".ct-time", card), ampm: $(".ct-ampm", card), date: $(".ct-date", card),
          off: $(".ct-off", card), diff: $(".ct-diff", card)
        });
      });
    }
    populateCompareSelects();
    updateWorld(new Date());
    updateCompare(new Date());
  }

  function updateWorld(now) {
    if (!worldRefs.size) return;
    const use24 = !!settings.use24;
    const lp = zonedParts(now, LOCAL_TZ);
    const lday = dayNumber(lp.y, lp.mo, lp.d);
    for (const c of worldCities) {
      const r = worldRefs.get(c.id);
      if (!r) continue;
      let p;
      try { p = zonedParts(now, c.tz); } catch { continue; }
      r.time.textContent = use24 ? `${pad(p.h)}:${pad(p.mi)}` : `${p.h % 12 || 12}:${pad(p.mi)}`;
      r.ampm.textContent = use24 ? "" : (p.h >= 12 ? "PM" : "AM");
      r.date.textContent = `${p.wd}, ${p.d} ${MONTHS[p.mo - 1].slice(0, 3)}`;
      r.off.textContent = utcOffsetLabel(c.tz, now);
      const dd = dayNumber(p.y, p.mo, p.d) - lday;
      r.diff.classList.toggle("ahead", dd > 0);
      r.diff.textContent = dd === 0 ? "Same day" : dd === 1 ? "Tomorrow (+1)" : dd === -1 ? "Yesterday (−1)" : dd > 0 ? `+${dd} days` : `${dd} days`;
    }
  }

  function populateCompareSelects() {
    const a = $("#cmpA"), b = $("#cmpB");
    const prevA = a.value, prevB = b.value;
    if (!worldCities.length) {
      a.innerHTML = `<option value="">No cities yet</option>`;
      b.innerHTML = `<option value="">No cities yet</option>`;
      return;
    }
    const options = worldCities.map((c) => `<option value="${c.id}">${esc(c.city)}${c.tz === LOCAL_TZ ? " (local)" : ""}</option>`).join("");
    a.innerHTML = options; b.innerHTML = options;
    const ids = worldCities.map((c) => c.id);
    a.value = ids.includes(prevA) ? prevA : ids[0];
    let bVal = ids.includes(prevB) ? prevB : (ids[1] || ids[0]);
    if (bVal === a.value && ids.length > 1) bVal = ids.find((id) => id !== a.value);
    b.value = bVal;
  }

  function updateCompare(now) {
    const out = $("#cmpResult");
    const A = worldCities.find((c) => c.id === $("#cmpA").value);
    const B = worldCities.find((c) => c.id === $("#cmpB").value);
    if (!A || !B) { out.textContent = "Add at least two cities to compare time zones."; return; }
    const use24 = !!settings.use24;
    const pa = zonedParts(now, A.tz), pb = zonedParts(now, B.tz);
    const offA = utcOffsetMinutes(A.tz, now), offB = utcOffsetMinutes(B.tz, now);
    if (A.id === B.id) {
      out.innerHTML = `Pick two different cities to compare. <b>${esc(A.city)}</b> is currently <b>${fmtHM(pa.h, pa.mi, use24)}</b> (${utcOffsetLabel(A.tz, now)}).`;
      return;
    }
    const diff = offB - offA, abs = Math.abs(diff);
    const h = Math.floor(abs / 60), m = abs % 60;
    const diffTxt = `${h}h${m ? " " + m + "m" : ""}`;
    const dd = dayNumber(pb.y, pb.mo, pb.d) - dayNumber(pa.y, pa.mo, pa.d);
    const dayNote = dd === 1 ? " (next day)" : dd === -1 ? " (previous day)" : dd > 1 ? ` (${dd} days ahead)` : dd < -1 ? ` (${-dd} days behind)` : "";
    if (diff === 0) {
      out.innerHTML = `<b>${esc(B.city)}</b> and <b>${esc(A.city)}</b> are in the same time zone — both show <b>${fmtHM(pb.h, pb.mi, use24)}</b>.`;
    } else {
      out.innerHTML = `<b>${esc(B.city)}</b> is <span class="hl">${diffTxt} ${diff > 0 ? "ahead of" : "behind"}</span> <b>${esc(A.city)}</b> · right now it’s <b>${fmtHM(pb.h, pb.mi, use24)}</b>${dayNote} in ${esc(B.city)} and <b>${fmtHM(pa.h, pa.mi, use24)}</b> in ${esc(A.city)}.`;
    }
  }

  function addCity(entry, silent = false) {
    if (worldCities.some((c) => c.tz === entry.tz)) {
      if (!silent) toast(`${entry.city} is already on your world clock.`, "info", 2200);
      return null;
    }
    const city = { id: uid(), city: entry.city, country: entry.country, tz: entry.tz, fav: false };
    worldCities.push(city);
    saveWorld(); renderWorld();
    if (!silent) toast(`${entry.city} added to your world clock.`, "success", 2200);
    return city;
  }

  function removeCity(id) {
    const i = worldCities.findIndex((c) => c.id === id);
    if (i < 0) return;
    const [removed] = worldCities.splice(i, 1);
    saveWorld(); renderWorld();
    toast(`${removed.city} removed.`, "info", 2000);
  }

  function toggleFav(id) {
    const c = worldCities.find((x) => x.id === id);
    if (!c) return;
    c.fav = !c.fav;
    worldCities.sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0));
    saveWorld(); renderWorld();
  }

  function renderCityResults() {
    const input = $("#citySearch");
    const box = $("#cityResults");
    const raw = input.value.trim();
    const q = norm(raw);
    if (!q) { box.hidden = true; box.innerHTML = ""; return; }
    const matches = CITIES.filter((c) => norm(`${c.city} ${c.country} ${c.tz}`).includes(q)).slice(0, 14);
    box.hidden = false;
    if (!matches.length) {
      box.innerHTML = `<p class="empty" style="border:0;padding:14px 10px">No cities found for “${esc(raw)}”. Try a country name like “Japan”.</p>`;
      return;
    }
    const now = new Date();
    box.innerHTML = matches.map((c) => {
      const added = worldCities.some((w) => w.tz === c.tz);
      let time = "";
      try { const p = zonedParts(now, c.tz); time = fmtHM(p.h, p.mi, settings.use24); } catch {}
      return `<button type="button" class="city-result" data-tz="${esc(c.tz)}" ${added ? "disabled" : ""}>
        <span class="cr-main"><span class="cr-name">${esc(c.city)}</span><span class="cr-country">${esc(c.country)}</span></span>
        <span class="cr-time">${time}</span>
        <span class="cr-add">${added ? icon("check") + "Added" : icon("plus") + "Add"}</span>
      </button>`;
    }).join("");
  }

  $("#citySearch").addEventListener("input", renderCityResults);
  $("#citySearch").addEventListener("focus", () => { if ($("#citySearch").value.trim()) renderCityResults(); });
  $("#citySearch").addEventListener("keydown", (e) => {
    if (e.key === "Escape") { $("#citySearch").value = ""; $("#cityResults").hidden = true; }
    if (e.key === "Enter") {
      const first = $("#cityResults .city-result:not(:disabled)");
      if (first) first.click();
    }
  });
  $("#cityResults").addEventListener("click", (e) => {
    const btn = e.target.closest(".city-result");
    if (!btn || btn.disabled) return;
    const c = CITIES.find((x) => x.tz === btn.dataset.tz);
    if (c) addCity(c);
    renderCityResults();
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".search-row") && !e.target.closest("#cityResults")) $("#cityResults").hidden = true;
  });
  $("#addLocalCity").addEventListener("click", () => addCity(localCityEntry()));

  $("#worldGrid").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const card = btn.closest(".city-card");
    if (!card) return;
    if (btn.dataset.act === "fav") toggleFav(card.dataset.id);
    else if (btn.dataset.act === "remove") removeCity(card.dataset.id);
  });
  $("#cmpA").addEventListener("change", () => updateCompare(new Date()));
  $("#cmpB").addEventListener("change", () => updateCompare(new Date()));
  $("#cmpSwap").addEventListener("click", () => {
    const a = $("#cmpA"), b = $("#cmpB");
    const t = a.value; a.value = b.value; b.value = t;
    updateCompare(new Date());
  });

  onTick((now) => { if (currentView === "world") { updateWorld(now); updateCompare(now); } });
  document.addEventListener("viewchange", (e) => {
    if (e.detail === "world") { renderWorld(); }
    if (e.detail === "world" && $("#citySearch").value.trim()) renderCityResults();
  });
  renderWorld();

  /* ───────────────────────── Sound engine (Web Audio) ───────────────────────── */
  const Sound = (() => {
    let ctx = null;
    let loop = null;

    function getCtx() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        try { ctx = new AC(); } catch { return null; }
      }
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      return ctx;
    }
    function unlock() { const c = getCtx(); if (c && c.state === "suspended") c.resume().catch(() => {}); }
    ["pointerdown", "keydown", "touchstart"].forEach((ev) => window.addEventListener(ev, unlock, { passive: true }));

    function tone(c, { freq, start = 0, dur = 0.3, type = "sine", gain = 0.3 }) {
      const t0 = c.currentTime + Math.max(0, start);
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      const peak = Math.max(0.0002, Math.min(1, gain));
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(peak, t0 + Math.min(0.04, dur * 0.25));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(c.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.06);
    }

    const PATTERNS = {
      chime: { len: 2.3, play(c, v) { [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(c, { freq: f, start: i * 0.16, dur: 0.85, gain: 0.4 * v })); } },
      bell: { len: 2.6, play(c, v) { [0, 0.5].forEach((st) => { tone(c, { freq: 880, start: st, dur: 1.5, gain: 0.45 * v, type: "triangle" }); tone(c, { freq: 1320, start: st, dur: 0.9, gain: 0.14 * v }); }); } },
      digital: { len: 2.2, play(c, v) { [0, 0.16, 0.32, 0.7, 0.86, 1.02].forEach((st) => tone(c, { freq: 1174.66, start: st, dur: 0.085, gain: 0.22 * v, type: "square" })); } },
      pulse: { len: 2.3, play(c, v) { [0, 0.5, 1.0].forEach((st, i) => tone(c, { freq: i === 1 ? 587.33 : 440, start: st, dur: 0.55, gain: 0.4 * v })); } }
    };

    function play(name, volume) {
      const c = getCtx();
      if (!c) return false;
      const pat = PATTERNS[name] || PATTERNS.chime;
      const v = clamp(volume == null ? settings.volume / 100 : volume, 0, 1);
      try { pat.play(c, v); return true; } catch { return false; }
    }
    function stopLoop() {
      if (loop) { clearInterval(loop.int); clearTimeout(loop.to); loop = null; }
    }
    function startLoop(name, volume, stopAfterMs) {
      stopLoop();
      const pat = PATTERNS[name] || PATTERNS.chime;
      play(name, volume);
      const int = setInterval(() => play(name, volume), pat.len * 1000);
      const to = setTimeout(stopLoop, Math.max(5000, stopAfterMs));
      loop = { int, to, name };
    }
    return { play, startLoop, stopLoop, unlock, isLooping: () => !!loop };
  })();

  /* ───────────────────────── Alarms ───────────────────────── */
  const SOUND_LABELS = { chime: "Chime", bell: "Bell", digital: "Digital", pulse: "Pulse" };
  const soundLabel = (s) => SOUND_LABELS[s] || "Chime";

  let alarms = store.get("alarms", []);
  if (!Array.isArray(alarms)) alarms = [];
  const saveAlarms = () => store.set("alarms", alarms);

  const ringEls = {
    overlay: $("#alarmOverlay"), time: $("#ringTime"), label: $("#ringLabel"), sub: $("#ringSub"),
    snooze: $("#ringSnooze"), dismiss: $("#ringDismiss"), stop: $("#ringStop")
  };
  const alarmForm = {
    form: $("#alarmForm"), time: $("#alarmTime"), label: $("#alarmLabel"), sound: $("#alarmSound"),
    snooze: $("#alarmSnoozeEnabled"), title: $("#alarmFormTitle"), submit: $("#alarmSubmit"),
    cancel: $("#alarmCancel"), hint: $("#alarmDaysHint")
  };
  let editingAlarmId = null;
  let activeRing = null;
  let lastAlarmMinute = "";

  const alarmDaysSelected = () => $$("#alarmDays .day-chip.active").map((b) => Number(b.dataset.day)).sort((a, b) => a - b);

  function repeatLabel(days) {
    if (!days || !days.length) return "Rings once";
    if (days.length === 7) return "Every day";
    const s = [...days].sort((x, y) => x - y);
    if (s.join() === "1,2,3,4,5") return "Weekdays";
    if (s.join() === "0,6") return "Weekends";
    return s.map((i) => DAY_NAMES[i]).join(", ");
  }

  function updateAlarmDaysHint() {
    const d = alarmDaysSelected();
    let text;
    if (!d.length) text = "No days selected — rings once.";
    else if (d.length === 7) text = "Every day";
    else if (d.join() === "1,2,3,4,5") text = "Weekdays (Mon–Fri)";
    else if (d.join() === "0,6") text = "Weekends (Sat–Sun)";
    else text = d.map((i) => DAY_NAMES[i]).join(", ");
    alarmForm.hint.textContent = text;
  }
  $$("#alarmDays .day-chip").forEach((b) => b.addEventListener("click", () => {
    const on = !b.classList.contains("active");
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
    updateAlarmDaysHint();
  }));

  function resetAlarmForm() {
    editingAlarmId = null;
    alarmForm.time.value = "";
    alarmForm.label.value = "";
    alarmForm.sound.value = "chime";
    alarmForm.snooze.checked = true;
    $$("#alarmDays .day-chip").forEach((b) => { b.classList.remove("active"); b.setAttribute("aria-pressed", "false"); });
    alarmForm.title.textContent = "New alarm";
    alarmForm.submit.querySelector("span").textContent = "Add alarm";
    alarmForm.submit.querySelector("use").setAttribute("href", "#i-plus");
    alarmForm.cancel.hidden = true;
    updateAlarmDaysHint();
  }

  function nextOccurrence(a, now = new Date()) {
    if (!a.enabled || !/^\d{2}:\d{2}$/.test(a.time)) return null;
    if (a.snoozeUntil && a.snoozeUntil > now.getTime()) return new Date(a.snoozeUntil);
    const [h, mi] = a.time.split(":").map(Number);
    for (let off = 0; off <= 7; off++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + off, h, mi, 0, 0);
      if (d.getTime() <= now.getTime()) continue;
      if (a.days.length && !a.days.includes(d.getDay())) continue;
      return d;
    }
    return null;
  }
  function nextAlarm(now = new Date()) {
    let best = null, bestAt = null;
    for (const a of alarms) {
      const d = nextOccurrence(a, now);
      if (d && (!bestAt || d < bestAt)) { best = a; bestAt = d; }
    }
    return best ? { alarm: best, at: bestAt } : null;
  }

  function renderAlarms(now = new Date()) {
    const list = $("#alarmList");
    const sorted = [...alarms].sort((a, b) => a.time.localeCompare(b.time));
    if (!sorted.length) {
      list.innerHTML = `<p class="empty">No alarms yet. Set a time on the left and add your first alarm.</p>`;
    } else {
      const use24 = !!settings.use24;
      list.innerHTML = sorted.map((a) => {
        const [h, mi] = a.time.split(":").map(Number);
        const timeStr = use24 ? `${pad(h)}:${pad(mi)}` : `${h % 12 || 12}:${pad(mi)}`;
        const ampm = use24 ? "" : (h >= 12 ? "PM" : "AM");
        const snoozed = !!(a.snoozeUntil && a.snoozeUntil > now.getTime());
        return `<div class="alarm-item ${a.enabled ? "" : "off"} ${snoozed ? "snoozed" : ""}" data-id="${a.id}">
          <div class="alarm-info">
            <div class="alarm-time">${timeStr}${ampm ? `<small>${ampm}</small>` : ""}</div>
            <div class="alarm-label">${esc(a.label || "Alarm")}</div>
            <div class="alarm-repeat">${esc(repeatLabel(a.days))} · ${esc(soundLabel(a.sound))}${snoozed ? ' · <span style="color:var(--accent)">Snoozed until ' + fmtHM(new Date(a.snoozeUntil).getHours(), new Date(a.snoozeUntil).getMinutes(), use24) + "</span>" : ""}</div>
          </div>
          <div class="alarm-actions">
            <button type="button" class="icon-btn" data-act="edit" title="Edit alarm" aria-label="Edit alarm">${icon("edit")}</button>
            <button type="button" class="icon-btn danger" data-act="delete" title="Delete alarm" aria-label="Delete alarm">${icon("trash")}</button>
            <label class="switch" title="${a.enabled ? "Disable" : "Enable"} alarm"><input type="checkbox" data-act="toggle" ${a.enabled ? "checked" : ""} aria-label="Enable alarm ${esc(a.label || a.time)}"><span></span></label>
          </div>
        </div>`;
      }).join("");
    }
    updateAlarmSummary(now);
  }

  function updateAlarmSummary(now = new Date()) {
    const pill = $("#nextAlarmPill");
    const nx = nextAlarm(now);
    if (activeRing) {
      pill.textContent = "Alarm ringing…";
      $("#dashAlarmValue").textContent = "Ringing now";
      $("#dashAlarmSub").textContent = "Open Alarm to snooze or dismiss";
    } else if (nx) {
      const [h, mi] = nx.alarm.time.split(":").map(Number);
      const t = fmtHM(h, mi, !!settings.use24);
      const when = relTime(nx.at.getTime() - now.getTime());
      pill.textContent = `Next: ${t} · in ${when}`;
      $("#dashAlarmValue").textContent = `${t} · ${nx.alarm.label || "Alarm"}`;
      $("#dashAlarmSub").textContent = `Rings in ${when}`;
    } else {
      pill.textContent = "No upcoming alarms";
      $("#dashAlarmValue").textContent = "No alarms";
      $("#dashAlarmSub").textContent = "Tap to add an alarm";
    }
    const dot = $("#navAlarmDot");
    if (dot) dot.hidden = !(activeRing || alarms.some((a) => a.enabled && (a.snoozeUntil || 0) > now.getTime()));
  }

  function startEditAlarm(a) {
    editingAlarmId = a.id;
    alarmForm.time.value = a.time;
    alarmForm.label.value = a.label || "";
    alarmForm.sound.value = SOUND_LABELS[a.sound] ? a.sound : "chime";
    alarmForm.snooze.checked = a.snooze !== false;
    $$("#alarmDays .day-chip").forEach((b) => {
      const on = (a.days || []).includes(Number(b.dataset.day));
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    });
    alarmForm.title.textContent = "Edit alarm";
    alarmForm.submit.querySelector("span").textContent = "Save changes";
    alarmForm.submit.querySelector("use").setAttribute("href", "#i-check");
    alarmForm.cancel.hidden = false;
    updateAlarmDaysHint();
    alarmForm.form.scrollIntoView({ behavior: "smooth", block: "nearest" });
    alarmForm.time.focus({ preventScroll: true });
  }

  alarmForm.form.addEventListener("submit", (e) => {
    e.preventDefault();
    const time = alarmForm.time.value;
    if (!/^\d{2}:\d{2}$/.test(time)) {
      toast("Please choose a time for the alarm.", "error");
      alarmForm.time.focus();
      return;
    }
    const data = {
      time,
      label: alarmForm.label.value.trim().slice(0, 40) || "Alarm",
      days: alarmDaysSelected(),
      sound: alarmForm.sound.value,
      snooze: alarmForm.snooze.checked,
      enabled: true
    };
    const [h, mi] = time.split(":").map(Number);
    const pretty = fmtHM(h, mi, !!settings.use24);
    if (editingAlarmId) {
      const a = alarms.find((x) => x.id === editingAlarmId);
      if (a) Object.assign(a, data, { snoozeUntil: null, lastFired: "" });
      saveAlarms(); renderAlarms();
      toast(`Alarm saved — ${pretty}, ${repeatLabel(data.days).toLowerCase()}.`, "success");
    } else {
      alarms.push(Object.assign({ id: uid(), lastFired: "", snoozeUntil: null }, data));
      saveAlarms(); renderAlarms();
      toast(`Alarm set for ${pretty}${data.days.length ? " · " + repeatLabel(data.days) : ""}.`, "success");
    }
    resetAlarmForm();
  });
  alarmForm.cancel.addEventListener("click", () => { resetAlarmForm(); toast("Edit cancelled.", "info", 1600); });

  $("#alarmList").addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const item = btn.closest(".alarm-item");
    const a = item && alarms.find((x) => x.id === item.dataset.id);
    if (!a) return;
    if (btn.dataset.act === "edit") startEditAlarm(a);
    else if (btn.dataset.act === "delete") {
      const ok = await askConfirm("Delete alarm?", `“${a.label || "Alarm"}” at ${a.time} will be removed permanently.`, "Delete alarm");
      if (!ok) return;
      alarms = alarms.filter((x) => x.id !== a.id);
      if (editingAlarmId === a.id) resetAlarmForm();
      saveAlarms(); renderAlarms();
      toast("Alarm deleted.", "info", 2000);
    }
  });
  $("#alarmList").addEventListener("change", (e) => {
    const cb = e.target.closest('input[data-act="toggle"]');
    if (!cb) return;
    const item = cb.closest(".alarm-item");
    const a = item && alarms.find((x) => x.id === item.dataset.id);
    if (!a) return;
    a.enabled = cb.checked;
    if (!a.enabled) { a.snoozeUntil = null; a.lastFired = ""; }
    saveAlarms(); renderAlarms(/* now */ new Date());
    toast(`${a.label || "Alarm"} ${a.enabled ? "enabled" : "disabled"}.`, "info", 1800);
  });

  $("#alarmVol").addEventListener("input", (e) => {
    settings.volume = clamp(Number(e.target.value) || 0, 0, 100);
    $("#alarmVolVal").textContent = settings.volume + "%";
    $("#setVolume").value = settings.volume;
    $("#setVolumeVal").textContent = settings.volume + "%";
    saveSettings();
  });

  /* ringing overlay */
  function triggerAlarm(a, wasSnoozed) {
    if (activeRing) Sound.stopLoop();
    activeRing = { id: a.id };
    const [h, mi] = a.time.split(":").map(Number);
    ringEls.time.textContent = fmtHM(h, mi, !!settings.use24);
    ringEls.label.textContent = a.label || "Alarm";
    ringEls.sub.textContent = wasSnoozed ? "Snoozed alarm" : "Alarm is ringing";
    ringEls.snooze.hidden = !a.snooze;
    ringEls.snooze.querySelector("span").textContent = `Snooze ${Math.max(1, Number(settings.snoozeMin) || 5)} min`;
    ringEls.stop.hidden = false;
    ringEls.overlay.hidden = false;
    Sound.startLoop(SOUND_LABELS[a.sound] ? a.sound : "chime", settings.volume / 100, Math.max(1, Number(settings.alarmStopMin) || 2) * MS.min);
    notify(a.label || "Alarm", `It's ${fmtHM(h, mi, !!settings.use24)} — your alarm is ringing.`, "chronos-alarm-" + a.id);
    updateAlarmSummary(new Date());
    ringEls.dismiss.focus();
  }
  function closeRing() {
    Sound.stopLoop();
    ringEls.overlay.hidden = true;
    activeRing = null;
  }
  ringEls.dismiss.addEventListener("click", () => {
    const a = activeRing ? alarms.find((x) => x.id === activeRing.id) : null;
    closeRing();
    if (a) {
      a.snoozeUntil = null;
      if (!a.days.length) a.enabled = false;
      saveAlarms(); renderAlarms();
    }
    updateAlarmSummary(new Date());
  });
  ringEls.snooze.addEventListener("click", () => {
    const a = activeRing ? alarms.find((x) => x.id === activeRing.id) : null;
    closeRing();
    if (!a) return;
    const mins = Math.max(1, Number(settings.snoozeMin) || 5);
    a.snoozeUntil = Date.now() + mins * MS.min;
    a.enabled = true;
    saveAlarms(); renderAlarms();
    toast(`${a.label || "Alarm"} snoozed for ${mins} minute${mins > 1 ? "s" : ""}.`, "info", 2600);
  });
  ringEls.stop.addEventListener("click", () => {
    Sound.stopLoop();
    ringEls.stop.hidden = true;
    ringEls.sub.textContent = "Sound stopped — dismiss or snooze the alarm.";
  });

  function checkAlarms(now) {
    const key = `${dateKey(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const nowMs = now.getTime();
    for (const a of alarms) {
      if (a.enabled && a.snoozeUntil && nowMs >= a.snoozeUntil) {
        a.snoozeUntil = null;
        a.lastFired = key;
        saveAlarms();
        triggerAlarm(a, true);
        return;
      }
    }
    if (key === lastAlarmMinute) return;
    lastAlarmMinute = key;
    const hm = key.slice(11);
    for (const a of alarms) {
      if (!a.enabled || a.snoozeUntil) continue;
      if (a.time !== hm) continue;
      if (a.days.length && !a.days.includes(now.getDay())) continue;
      if (a.lastFired === key) continue;
      a.lastFired = key;
      saveAlarms();
      triggerAlarm(a, false);
      return;
    }
  }

  onTick((now) => { checkAlarms(now); updateAlarmSummary(now); });
  document.addEventListener("viewchange", (e) => { if (e.detail === "alarm") renderAlarms(new Date()); });
  updateAlarmDaysHint();

  /* ───────────────────────── Stopwatch ───────────────────────── */
  const Stopwatch = (() => {
    let running = false, startTs = 0, elapsed = 0, rafId = null, lastLapTotal = 0;
    let laps = [];
    const els = {
      display: $("#swDisplay"), start: $("#swStart"), lap: $("#swLap"), reset: $("#swReset"),
      list: $("#lapList"), summary: $("#swSummary"), copy: $("#swCopy")
    };

    const totalNow = () => elapsed + (running ? performance.now() - startTs : 0);
    function fmt(ms, withMs = true) {
      const t = Math.max(0, ms);
      const h = Math.floor(t / 3600000), m = Math.floor(t / 60000) % 60, s = Math.floor(t / 1000) % 60, milli = Math.floor(t % 1000);
      return `${pad(h)}:${pad(m)}:${pad(s)}` + (withMs ? `.${pad(milli, 3)}` : "");
    }
    function render() {
      const t = totalNow();
      els.display.innerHTML = `${fmt(t, false)}<span class="sw-ms">.${pad(Math.floor(t % 1000), 3)}</span>`;
    }
    function loop() {
      if (!running) return;
      render();
      rafId = requestAnimationFrame(loop);
    }
    function updateButtons() {
      els.start.innerHTML = running ? `${icon("pause")}<span>Pause</span>` : `${icon("play")}<span>${elapsed > 0 ? "Resume" : "Start"}</span>`;
      els.start.classList.toggle("primary", !running);
      els.lap.disabled = !running;
      els.reset.disabled = running || elapsed === 0;
      els.copy.disabled = laps.length === 0;
    }
    function start() {
      if (running) return;
      running = true; startTs = performance.now();
      loop(); updateButtons();
    }
    function pause() {
      if (!running) return;
      elapsed += performance.now() - startTs;
      running = false;
      cancelAnimationFrame(rafId);
      render(); updateButtons();
    }
    function toggle() { running ? pause() : start(); }
    function reset() {
      if (running) return;
      cancelAnimationFrame(rafId);
      elapsed = 0; laps = []; lastLapTotal = 0;
      render(); renderLaps(); updateButtons();
      toast("Stopwatch reset.", "info", 1600);
    }
    function lap() {
      if (!running) return;
      const total = totalNow();
      const split = total - lastLapTotal;
      lastLapTotal = total;
      laps.push({ total, split });
      renderLaps(); updateButtons();
    }
    function renderLaps() {
      if (!laps.length) {
        els.list.innerHTML = `<p class="empty">No laps yet. Start the stopwatch and record your first lap.</p>`;
        els.summary.hidden = true; els.summary.innerHTML = "";
        els.copy.disabled = true;
        return;
      }
      let minIdx = 0, maxIdx = 0;
      laps.forEach((l, i) => {
        if (l.split < laps[minIdx].split) minIdx = i;
        if (l.split > laps[maxIdx].split) maxIdx = i;
      });
      const rows = laps.map((l, i) => {
        const n = laps.length - i;
        let tag = "<span></span>";
        if (laps.length >= 2 && i === minIdx) tag = '<span class="lap-tag fast">Fastest</span>';
        else if (laps.length >= 2 && i === maxIdx) tag = '<span class="lap-tag slow">Slowest</span>';
        return `<div class="lap-row"><span class="lap-num">Lap ${n}</span><span class="lap-total">${fmt(l.total)}</span><span class="lap-split">+ ${fmt(l.split)}</span>${tag}</div>`;
      }).join("");
      els.list.innerHTML = rows; // newest lap first
      els.summary.hidden = false;
      const avg = laps.reduce((a, l) => a + l.split, 0) / laps.length;
      let summary = `<span class="pill">Laps <b>${laps.length}</b></span><span class="pill">Avg <b>${fmt(avg)}</b></span>`;
      if (laps.length >= 2) summary += `<span class="pill">Fastest <b>${fmt(laps[minIdx].split)}</b></span><span class="pill">Slowest <b>${fmt(laps[maxIdx].split)}</b></span>`;
      els.summary.innerHTML = summary;
      els.copy.disabled = false;
    }
    function legacyCopy(text) {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.top = "-1000px"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch {}
      ta.remove();
      return ok;
    }
    async function copyLaps() {
      if (!laps.length) return;
      const lines = ["Chronos stopwatch laps", `Total: ${fmt(laps[laps.length - 1].total)}`];
      laps.forEach((l, i) => lines.push(`Lap ${i + 1}: ${fmt(l.total)}  (split ${fmt(l.split)})`));
      const text = lines.join("\n");
      let ok = false;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); ok = true; }
      } catch {}
      if (!ok) ok = legacyCopy(text);
      if (ok) toast("Lap times copied to clipboard.", "success", 2200);
      else toast("Could not copy automatically — select the lap text and copy it manually.", "error", 4000);
    }

    els.start.addEventListener("click", toggle);
    els.lap.addEventListener("click", lap);
    els.reset.addEventListener("click", reset);
    els.copy.addEventListener("click", copyLaps);
    render(); updateButtons(); renderLaps();

    return { toggle, lap, reset };
  })();

  /* ───────────────────────── Countdown Timers ───────────────────────── */
  const Timers = (() => {
    let timers = store.get("timers", []);
    if (!Array.isArray(timers)) timers = [];
    const save = () => store.set("timers", timers);
    const cards = new Map();
    const remainOf = (t, nowMs) => (t.status === "running" ? Math.max(0, t.endsAt - nowMs) : Math.max(0, t.remaining || 0));

    function fmt(ms) {
      const total = Math.ceil(Math.max(0, ms) / 1000);
      const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
      return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
    }
    function prettyDuration(ms) {
      const total = Math.round(ms / 1000);
      const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
      const parts = [];
      if (h) parts.push(`${h} hr`);
      if (m) parts.push(`${m} min`);
      if (s || !parts.length) parts.push(`${s} sec`);
      return parts.join(" ");
    }

    function paint(t, nowMs) {
      const r = cards.get(t.id);
      if (!r) return;
      const rem = remainOf(t, nowMs);
      r.time.textContent = t.status === "done" ? "00:00" : fmt(rem);
      r.fill.style.width = (t.status === "done" ? 100 : clamp(100 - (rem / t.duration) * 100, 0, 100)).toFixed(2) + "%";
      if (r.status !== t.status) {
        r.status = t.status;
        r.state.className = "t-state " + t.status;
        r.state.textContent = t.status === "running" ? "Running" : t.status === "paused" ? "Paused" : "Done";
        r.card.classList.toggle("done", t.status === "done");
        r.btnStart.innerHTML = t.status === "running" ? `${icon("pause")}<span>Pause</span>` : t.status === "done" ? `${icon("check")}<span>Dismiss</span>` : `${icon("play")}<span>${t.status === "paused" ? "Resume" : "Start"}</span>`;
        r.btnStart.classList.toggle("primary", t.status !== "done");
        r.reset.hidden = t.status === "done";
      }
    }

    function render() {
      const wrap = $("#timerList");
      cards.clear();
      if (!timers.length) {
        wrap.innerHTML = `<div class="empty" style="grid-column:1/-1">No timers yet. Set a duration on the left, or click a preset to start one instantly.</div>`;
      } else {
        wrap.innerHTML = timers.map((t) => `<div class="timer-card ${t.status === "done" ? "done" : ""}" data-id="${t.id}">
          <div class="t-head"><span class="t-label">${esc(t.label)}</span><span class="t-state"></span></div>
          <div class="t-time">--:--</div>
          <div class="t-bar"><div class="t-fill"></div></div>
          <div class="t-actions">
            <button type="button" class="btn primary" data-act="toggle"></button>
            <button type="button" class="btn ghost" data-act="reset">${icon("reset")}<span>Reset</span></button>
            <button type="button" class="btn ghost" data-act="delete" title="Delete timer" aria-label="Delete timer">${icon("trash")}</button>
          </div>
        </div>`).join("");
        const nowMs = Date.now();
        $$(".timer-card", wrap).forEach((card) => {
          cards.set(card.dataset.id, {
            card, time: $(".t-time", card), fill: $(".t-fill", card), state: $(".t-state", card),
            btnStart: $('[data-act="toggle"]', card), reset: $('[data-act="reset"]', card), status: ""
          });
        });
        timers.forEach((t) => paint(t, nowMs));
      }
      updateSummary();
    }

    function updateSummary() {
      const nowMs = Date.now();
      const running = timers.filter((t) => t.status === "running");
      const pill = $("#timerCountPill");
      pill.textContent = `${timers.length} timer${timers.length === 1 ? "" : "s"}`;
      const dot = $("#navTimerDot");
      if (dot) dot.hidden = running.length === 0;
      const dashVal = $("#dashTimerValue"), dashSub = $("#dashTimerSub");
      if (running.length) {
        const soonest = running.reduce((a, b) => (a.endsAt <= b.endsAt ? a : b));
        dashVal.textContent = `${fmt(soonest.endsAt - nowMs)} · ${soonest.label}`;
        dashSub.textContent = running.length > 1 ? `${running.length} timers running` : "Tap to manage timers";
      } else if (timers.some((t) => t.status === "done")) {
        dashVal.textContent = "Timer finished";
        dashSub.textContent = "Dismiss it in Timers";
      } else {
        dashVal.textContent = "None";
        dashSub.textContent = "Tap to start a timer";
      }
    }

    function add(label, durationMs, startNow = true) {
      durationMs = Math.max(1000, Math.round(durationMs));
      const nowMs = Date.now();
      const t = {
        id: uid(), label: (label || "Timer").slice(0, 40), duration: durationMs, remaining: durationMs,
        endsAt: startNow ? nowMs + durationMs : null, status: startNow ? "running" : "paused"
      };
      timers.unshift(t);
      save(); render();
      return t;
    }

    function toggle(id) {
      const t = timers.find((x) => x.id === id);
      if (!t) return;
      const nowMs = Date.now();
      if (t.status === "running") {
        t.remaining = Math.max(0, t.endsAt - nowMs);
        t.endsAt = null; t.status = "paused";
      } else if (t.status === "paused") {
        if (t.remaining <= 0) t.remaining = t.duration;
        t.endsAt = nowMs + t.remaining; t.status = "running";
      } else if (t.status === "done") {
        remove(id, true);
        return;
      }
      save(); paint(t, nowMs); updateSummary();
    }
    function reset(id) {
      const t = timers.find((x) => x.id === id);
      if (!t) return;
      t.status = "paused"; t.remaining = t.duration; t.endsAt = null;
      save(); paint(t, Date.now()); updateSummary();
      toast(`Timer “${t.label}” reset.`, "info", 1800);
    }
    function remove(id, silent = false) {
      const t = timers.find((x) => x.id === id);
      timers = timers.filter((x) => x.id !== id);
      save(); render();
      if (!silent && t) toast(`Timer “${t.label}” removed.`, "info", 1800);
    }
    function finish(t) {
      Sound.play("chime", settings.volume / 100);
      setTimeout(() => { if (timers.some((x) => x.id === t.id && x.status === "done")) Sound.play("chime", settings.volume / 100); }, 2400);
      notify("Timer finished", `“${t.label}” has finished.`, "chronos-timer-" + t.id);
      toast(`Timer “${t.label}” finished!`, "success", 6000);
      const r = cards.get(t.id);
      if (r) {
        r.card.classList.add("flash");
        setTimeout(() => { const cur = cards.get(t.id); if (cur) cur.card.classList.remove("flash"); }, 2200);
      }
    }

    function tick(now) {
      const nowMs = now.getTime();
      let changed = false;
      for (const t of timers) {
        if (t.status === "running") {
          if (!t.endsAt) t.endsAt = nowMs + (t.remaining || t.duration);
          if (t.endsAt - nowMs <= 0) {
            t.status = "done"; t.remaining = 0; t.endsAt = null; changed = true;
            paint(t, nowMs);
            finish(t);
            continue;
          }
        }
        paint(t, nowMs);
      }
      if (changed) save();
      updateSummary();
    }

    /* form & presets */
    $("#timerForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const h = clamp(parseInt($("#tmH").value, 10) || 0, 0, 99);
      const m = clamp(parseInt($("#tmM").value, 10) || 0, 0, 59);
      const s = clamp(parseInt($("#tmS").value, 10) || 0, 0, 59);
      const total = ((h * 60 + m) * 60 + s) * 1000;
      if (total <= 0) { toast("Enter a duration longer than zero seconds.", "error"); $("#tmM").focus(); return; }
      const label = $("#tmLabel").value.trim().slice(0, 40) || `${prettyDuration(total)} timer`;
      add(label, total, true);
      $("#tmLabel").value = "";
      toast(`Timer “${label}” started for ${fmt(total)}.`, "success", 2400);
    });
    $("#timerPresets").addEventListener("click", (e) => {
      const btn = e.target.closest(".preset");
      if (!btn) return;
      const min = clamp(parseInt(btn.dataset.min, 10) || 1, 1, 600);
      const label = min >= 60 && min % 60 === 0 ? `${min / 60} hour timer` : `${min} min timer`;
      add(label, min * 60000, true);
      $("#tmH").value = Math.floor(min / 60); $("#tmM").value = min % 60; $("#tmS").value = 0;
      toast(`${min} minute timer started.`, "success", 2200);
    });
    $("#timerList").addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-act]");
      if (!btn) return;
      const card = btn.closest(".timer-card");
      if (!card) return;
      const id = card.dataset.id;
      if (btn.dataset.act === "toggle") toggle(id);
      else if (btn.dataset.act === "reset") reset(id);
      else if (btn.dataset.act === "delete") remove(id);
    });

    /* recover timers that were running while the page was closed */
    (function recover() {
      const nowMs = Date.now();
      let changed = false, missed = 0;
      for (const t of timers) {
        if (!t.duration || t.duration < 1000) t.duration = Math.max(1000, t.remaining || 60000);
        if (t.status === "running") {
          if (!t.endsAt) { t.endsAt = nowMs + (t.remaining || t.duration); changed = true; }
          if (t.endsAt <= nowMs) { t.status = "done"; t.remaining = 0; t.endsAt = null; changed = true; missed++; }
        } else if (t.status === "done") {
          t.remaining = 0;
        }
      }
      if (changed) save();
      if (missed) setTimeout(() => toast(`${missed} timer${missed > 1 ? "s" : ""} finished while you were away.`, "info", 5000), 700);
    })();

    onTick((now) => tick(now));
    document.addEventListener("viewchange", (e) => { if (e.detail === "timer") updateSummary(); });
    render();

    return { add, remove, toggle };
  })();

  /* ───────────────────────── Calendar & events ───────────────────────── */
  const Calendar = (() => {
    let events = store.get("events", []);
    if (!Array.isArray(events)) events = [];
    const save = () => store.set("events", events);

    const init = new Date();
    let viewYear = init.getFullYear(), viewMonth = init.getMonth();
    let selectedDate = dateKey(init);
    let editingEventId = null;
    let loadingKey = "";
    const todayKey = () => dateKey(new Date());

    /* region for public holidays (derived from browser language) */
    const regionInfo = (() => {
      let cc = "";
      try {
        const lang = navigator.language || "en-US";
        const m = /[-_]([A-Za-z]{2})(?:$|[-_])/.exec(lang);
        cc = m ? m[1].toUpperCase() : "";
      } catch {}
      let name = cc;
      if (cc) { try { name = new Intl.DisplayNames(["en"], { type: "region" }).of(cc) || cc; } catch {} }
      return { cc, name };
    })();

    /* holidays cache: { "CC-YYYY": { fetchedAt, list: [{date, name}] } } */
    let holidayCache = store.get("holidays", {});
    if (!holidayCache || typeof holidayCache !== "object") holidayCache = {};
    const saveHolidays = () => store.set("holidays", holidayCache);
    let holidayStatus = "idle"; // idle | loading | ok | unavailable

    function holidayOn(dateStr) {
      const cc = regionInfo.cc;
      if (!cc) return null;
      const entry = holidayCache[`${cc}-${dateStr.slice(0, 4)}`];
      if (!entry) return null;
      return entry.list.find((h) => h.date === dateStr) || null;
    }

    async function loadHolidays(year) {
      const cc = regionInfo.cc;
      if (!cc) { holidayStatus = "unavailable"; renderHolidayCard(); return; }
      const key = `${cc}-${year}`;
      const cached = holidayCache[key];
      if (cached && Date.now() - cached.fetchedAt < 7 * MS.day) {
        holidayStatus = "ok"; renderHolidayCard(); renderCalendar(); return;
      }
      if (loadingKey === key) return;
      loadingKey = key;
      holidayStatus = "loading"; renderHolidayCard();
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        const res = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/${cc}`, { signal: ctrl.signal });
        clearTimeout(timer);
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        if (!Array.isArray(data)) throw new Error("Unexpected response");
        holidayCache[key] = { fetchedAt: Date.now(), list: data.map((h) => ({ date: h.date, name: h.localName || h.name })) };
        saveHolidays();
        holidayStatus = "ok";
      } catch {
        holidayStatus = cached ? "ok" : "unavailable";
      } finally {
        if (loadingKey === key) loadingKey = "";
      }
      renderHolidayCard();
      renderCalendar();
    }

    function renderHolidayCard() {
      const pill = $("#holidayRegion"), hint = $("#holidayHint"), list = $("#holidayList");
      pill.textContent = regionInfo.cc ? regionInfo.name : "Unavailable";
      if (holidayStatus === "loading") {
        list.innerHTML = `<p class="empty">Loading holidays for ${esc(regionInfo.name)}…</p>`;
        hint.textContent = "Fetching public holidays from date.nager.at…";
        return;
      }
      if (holidayStatus === "unavailable") {
        list.innerHTML = `<p class="empty">Holiday data could not be loaded right now. You can still add your own events offline.</p>`;
        hint.textContent = regionInfo.cc ? "Public holidays are optional and need an internet connection." : "Your browser region could not be detected, so public holidays are skipped.";
        return;
      }
      hint.textContent = `Public holidays for ${regionInfo.name}${regionInfo.cc ? " (" + regionInfo.cc + ")" : ""} · data from Nager.Date.`;
      renderHolidays();
    }

    function renderHolidays() {
      const list = $("#holidayList");
      if (!regionInfo.cc) { list.innerHTML = `<p class="empty">Public holidays are not available for your region.</p>`; return; }
      const entry = holidayCache[`${regionInfo.cc}-${viewYear}`];
      if (!entry) { list.innerHTML = `<p class="empty">No holiday data cached for ${viewYear}.</p>`; return; }
      const tk = todayKey();
      const items = entry.list.filter((h) => h.date >= tk && h.date.startsWith(String(viewYear))).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 8);
      if (!items.length) { list.innerHTML = `<p class="empty">No upcoming public holidays left in ${viewYear}.</p>`; return; }
      list.innerHTML = items.map((h) => {
        const [y, m, d] = h.date.split("-").map(Number);
        const dt = new Date(y, m - 1, d);
        return `<div class="holiday-item">${icon("calendar")}<span class="h-name" title="${esc(h.name)}">${esc(h.name)}</span><span class="h-date">${DAY_NAMES[dt.getDay()]} ${d} ${MONTHS[m - 1].slice(0, 3)}</span></div>`;
      }).join("");
    }

    /* event helpers */
    function eventStart(ev) {
      const [y, m, d] = ev.date.split("-").map(Number);
      if (ev.time) { const [h, mi] = ev.time.split(":").map(Number); return new Date(y, m - 1, d, h, mi, 0, 0); }
      return new Date(y, m - 1, d, 0, 0, 0, 0);
    }
    function eventRemindAt(ev) {
      if (ev.remind == null || Number(ev.remind) < 0) return null;
      const remind = Number(ev.remind);
      if (ev.time) return eventStart(ev).getTime() - remind * MS.min;
      const [y, m, d] = ev.date.split("-").map(Number);
      return new Date(y, m - 1, d, 9, 0, 0, 0).getTime() - remind * MS.min;
    }
    const remindLabel = (r) => (r == null || Number(r) < 0) ? "" : Number(r) === 0 ? "At start time" : Number(r) >= 60 ? "1 hour before" : `${r} min before`;
    const fmtEventWhen = (ev) => ev.time ? fmtHM(Number(ev.time.slice(0, 2)), Number(ev.time.slice(3, 5)), !!settings.use24) : "All day";

    function renderCalendar() {
      const first = new Date(viewYear, viewMonth, 1);
      const startDay = first.getDay();
      const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
      const totalCells = Math.ceil((startDay + daysInMonth) / 7) * 7;
      $("#calTitle").textContent = `${MONTHS[viewMonth]} ${viewYear}`;
      const tk = todayKey();
      let html = "";
      for (let i = 0; i < totalCells; i++) {
        const d = new Date(viewYear, viewMonth, i - startDay);
        const dk = isoDate(d);
        const other = d.getMonth() !== viewMonth;
        const isToday = dk === tk;
        const h = holidayOn(dk);
        const evs = events.filter((ev) => ev.date === dk);
        let dots = "";
        if (evs.length) dots += '<i class="ev"></i>';
        if (h) dots += '<i class="hol"></i>';
        if (evs.length > 1) dots += '<i class="ev"></i>';
        const label = `${DAY_FULL[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}${isToday ? ", today" : ""}${h ? ", " + h.name : ""}${evs.length ? `, ${evs.length} event${evs.length > 1 ? "s" : ""}` : ""}`;
        html += `<button type="button" class="cal-cell${other ? " other" : ""}${isToday ? " today" : ""}${dk === selectedDate ? " selected" : ""}${h ? " holiday" : ""}" data-date="${dk}" role="gridcell" aria-label="${esc(label)}" aria-selected="${dk === selectedDate}">
          <span class="cal-num">${d.getDate()}</span>
          <span class="cal-dots">${dots}</span>
        </button>`;
      }
      $("#calGrid").innerHTML = html;
    }

    function updateDashEvent(nowMs) {
      const next = events.map((ev) => ({ ev, start: eventStart(ev) }))
        .filter((x) => x.start.getTime() >= nowMs && (x.ev.time || x.start.getTime() + MS.day > nowMs))
        .sort((a, b) => a.start - b.start)[0];
      const val = $("#dashEventValue"), sub = $("#dashEventSub");
      if (next) {
        val.textContent = next.ev.title;
        sub.textContent = `in ${relTime(next.start.getTime() - nowMs)} · ${fmtEventWhen(next.ev)}`;
      } else {
        val.textContent = "Nothing planned";
        sub.textContent = "Tap to open calendar";
      }
    }

    function renderUpcoming() {
      const box = $("#upcomingEvents");
      const nowMs = Date.now();
      const upcoming = events.map((ev) => ({ ev, start: eventStart(ev) }))
        .filter((x) => x.start.getTime() >= nowMs || (!x.ev.time && x.ev.date === todayKey()))
        .sort((a, b) => a.start - b.start).slice(0, 12);
      if (!upcoming.length) {
        box.innerHTML = `<p class="empty">No upcoming events. Pick a day in the calendar and add one on the right.</p>`;
      } else {
        box.innerHTML = upcoming.map(({ ev, start }) => {
          const [y, m, d] = ev.date.split("-").map(Number);
          const dt = new Date(y, m - 1, d);
          const rel = start.getTime() >= nowMs ? `in ${relTime(start.getTime() - nowMs)}` : "Happening now";
          const rl = remindLabel(ev.remind);
          return `<div class="event-item" data-id="${ev.id}">
            <span class="event-date-chip"><b>${d}</b><span>${MONTHS[m - 1].slice(0, 3)}</span></span>
            <div class="event-body">
              <div class="event-title">${esc(ev.title)}</div>
              <div class="event-meta"><span>${fmtEventWhen(ev)}</span><span>${rel}</span>${rl ? `<span title="Reminder">${icon("bell")} ${rl}</span>` : ""}</div>
            </div>
            <div class="event-actions">
              <button type="button" class="icon-btn" data-act="edit" title="Edit event" aria-label="Edit event">${icon("edit")}</button>
              <button type="button" class="icon-btn danger" data-act="delete" title="Delete event" aria-label="Delete event">${icon("trash")}</button>
            </div>
          </div>`;
        }).join("");
      }
      updateDashEvent(nowMs);
    }

    function resetEventForm(keepDate = true) {
      editingEventId = null;
      $("#evId").value = "";
      $("#evTitle").value = "";
      $("#evDate").value = keepDate ? selectedDate : "";
      $("#evTime").value = "";
      $("#evRemind").value = "15";
      $("#eventFormTitle").textContent = "Add event";
      $("#evSubmit").innerHTML = `${icon("plus")}<span>Add event</span>`;
      $("#evCancel").hidden = true;
    }

    function startEditEvent(ev) {
      editingEventId = ev.id;
      $("#evId").value = ev.id;
      $("#evTitle").value = ev.title;
      $("#evDate").value = ev.date;
      $("#evTime").value = ev.time || "";
      $("#evRemind").value = String(ev.remind != null && Number(ev.remind) >= 0 ? ev.remind : -1);
      $("#eventFormTitle").textContent = "Edit event";
      $("#evSubmit").innerHTML = `${icon("check")}<span>Save changes</span>`;
      $("#evCancel").hidden = false;
      $("#eventForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
      $("#evTitle").focus({ preventScroll: true });
    }

    /* calendar navigation */
    function goMonth(delta) {
      const d = new Date(viewYear, viewMonth + delta, 1);
      viewYear = d.getFullYear(); viewMonth = d.getMonth();
      selectedDate = isoDate(new Date(viewYear, viewMonth, 1));
      renderCalendar(); renderUpcoming();
      resetEventForm(true);
      if (loadingKey.split("-")[1] !== String(viewYear) || holidayStatus !== "ok") loadHolidays(viewYear);
      else renderHolidays();
    }
    $("#calPrev").addEventListener("click", () => goMonth(-1));
    $("#calNext").addEventListener("click", () => goMonth(1));
    $("#calToday").addEventListener("click", () => {
      const d = new Date();
      viewYear = d.getFullYear(); viewMonth = d.getMonth(); selectedDate = dateKey(d);
      renderCalendar(); renderUpcoming(); resetEventForm(true);
      loadHolidays(viewYear);
    });

    $("#calGrid").addEventListener("click", (e) => {
      const cell = e.target.closest(".cal-cell");
      if (!cell) return;
      const [y, m, d] = cell.dataset.date.split("-").map(Number);
      selectedDate = cell.dataset.date;
      const monthChanged = (m - 1) !== viewMonth || y !== viewYear;
      viewYear = y; viewMonth = m - 1;
      renderCalendar();
      if (!editingEventId) $("#evDate").value = selectedDate;
      if (monthChanged) { renderUpcoming(); if (loadingKey.split("-")[1] !== String(viewYear) || holidayStatus !== "ok") loadHolidays(viewYear); else renderHolidays(); }
    });

    /* event form */
    $("#eventForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const title = $("#evTitle").value.trim();
      const date = $("#evDate").value;
      const time = $("#evTime").value || "";
      const remind = Number($("#evRemind").value);
      if (!title) { toast("Give your event a title.", "error"); $("#evTitle").focus(); return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { toast("Choose a valid date for the event.", "error"); $("#evDate").focus(); return; }
      const [y, m, d] = date.split("-").map(Number);
      if (m < 1 || m > 12 || d < 1 || d > 31) { toast("That date doesn’t look right. Please pick it again.", "error"); return; }
      const data = { title: title.slice(0, 60), date, time, remind };
      const remindAt = eventRemindAt(data);
      data.reminded = remindAt == null || remindAt <= Date.now() + 500;

      if (editingEventId) {
        const ev = events.find((x) => x.id === editingEventId);
        if (ev) Object.assign(ev, data);
        save();
        viewYear = y; viewMonth = m - 1; selectedDate = date;
        renderCalendar(); renderUpcoming();
        if (loadingKey.split("-")[1] !== String(viewYear) || holidayStatus !== "ok") loadHolidays(viewYear);
        toast("Event updated.", "success", 2200);
      } else {
        events.push(Object.assign({ id: uid() }, data));
        save();
        viewYear = y; viewMonth = m - 1; selectedDate = date;
        renderCalendar(); renderUpcoming();
        if (loadingKey.split("-")[1] !== String(viewYear) || holidayStatus !== "ok") loadHolidays(viewYear);
        toast(`Event “${data.title}” added for ${d} ${MONTHS[m - 1].slice(0, 3)} ${y}${time ? " at " + fmtEventWhen(data) : ""}.`, "success", 2800);
      }
      resetEventForm(true);
    });
    $("#evCancel").addEventListener("click", () => { resetEventForm(true); toast("Edit cancelled.", "info", 1600); });

    $("#upcomingEvents").addEventListener("click", async (e) => {
      const btn = e.target.closest("button[data-act]");
      if (!btn) return;
      const item = btn.closest(".event-item");
      const ev = item && events.find((x) => x.id === item.dataset.id);
      if (!ev) return;
      if (btn.dataset.act === "edit") { startEditEvent(ev); return; }
      if (btn.dataset.act === "delete") {
        const ok = await askConfirm("Delete event?", `“${ev.title}” on ${ev.date} will be removed.`, "Delete event");
        if (!ok) return;
        events = events.filter((x) => x.id !== ev.id);
        if (editingEventId === ev.id) resetEventForm(true);
        save(); renderCalendar(); renderUpcoming();
        toast("Event deleted.", "info", 2000);
      }
    });

    /* reminders */
    let lastReminderCheck = 0;
    function checkReminders(nowMs) {
      if (nowMs - lastReminderCheck < 1000) return;
      lastReminderCheck = nowMs;
      let changed = false;
      for (const ev of events) {
        if (ev.reminded) continue;
        const at = eventRemindAt(ev);
        if (at == null) { ev.reminded = true; changed = true; continue; }
        if (nowMs >= at) {
          if (nowMs - at <= 60 * MS.min) {
            const when = ev.time ? fmtEventWhen(ev) : "all day";
            toast(`Reminder: “${ev.title}” — ${when}.`, "info", 8000);
            notify("Event reminder", `${ev.title} · ${when}`, "chronos-event-" + ev.id);
            Sound.play("chime", (settings.volume / 100) * 0.8);
          }
          ev.reminded = true;
          changed = true;
        }
      }
      if (changed) { save(); renderUpcoming(); }
    }

    let lastUpcomingTick = 0;
    onTick((now) => {
      const nowMs = now.getTime();
      checkReminders(nowMs);
      if (currentView === "calendar" && nowMs - lastUpcomingTick > 20000) { lastUpcomingTick = nowMs; renderUpcoming(); }
      if (currentView === "dashboard") updateDashEvent(nowMs);
    });
    document.addEventListener("daychange", () => { renderCalendar(); renderUpcoming(); });
    document.addEventListener("viewchange", (e) => {
      if (e.detail === "calendar") { renderCalendar(); renderUpcoming(); if (holidayStatus === "idle" || holidayStatus === "unavailable") loadHolidays(viewYear); else renderHolidayCard(); }
    });

    resetEventForm(true);
    renderCalendar();
    renderUpcoming();
    loadHolidays(viewYear);

    return { renderCalendar, renderUpcoming };
  })();

  /* ───────────────────────── Focus (Pomodoro) ───────────────────────── */
  const Focus = (() => {
    const RING_C = 2 * Math.PI * 86; // circumference of the progress ring
    const MODE_LABEL = { focus: "Focus session", short: "Short break", long: "Long break" };

    let cfg = Object.assign({ focusMin: 25, shortMin: 5, longMin: 15, interval: 4 }, store.get("focusConfig", {}));
    cfg.focusMin = clamp(Number(cfg.focusMin) || 25, 1, 120);
    cfg.shortMin = clamp(Number(cfg.shortMin) || 5, 1, 60);
    cfg.longMin = clamp(Number(cfg.longMin) || 15, 1, 90);
    cfg.interval = clamp(Number(cfg.interval) || 4, 2, 4);
    const saveCfg = () => store.set("focusConfig", cfg);

    let stats = store.get("focusStats", {});
    if (!stats || typeof stats !== "object") stats = {};
    const saveStats = () => store.set("focusStats", stats);
    const todayStats = () => stats[dateKey()] || { sessions: 0, minutes: 0 };
    function addStat(minutes, sessions) {
      const k = dateKey();
      if (!stats[k]) stats[k] = { sessions: 0, minutes: 0 };
      stats[k].sessions += sessions;
      stats[k].minutes += minutes;
      saveStats();
    }
    function streak() {
      let s = 0;
      const d = new Date();
      if (!(stats[dateKey(d)] && stats[dateKey(d)].sessions > 0)) d.setDate(d.getDate() - 1);
      while (stats[dateKey(d)] && stats[dateKey(d)].sessions > 0) { s++; d.setDate(d.getDate() - 1); }
      return s;
    }
    const durationOf = (mode) => (mode === "focus" ? cfg.focusMin : mode === "short" ? cfg.shortMin : cfg.longMin) * MS.min;

    const savedRuntime = store.get("focusRuntime", null);
    let state = Object.assign({ mode: "focus", running: false, endsAt: null, remaining: null, count: 0 }, savedRuntime && typeof savedRuntime === "object" ? savedRuntime : {});
    if (!MODE_LABEL[state.mode]) state.mode = "focus";
    state.count = clamp(Number(state.count) || 0, 0, cfg.interval);
    state.running = !!state.running && typeof state.endsAt === "number";
    if (state.running && state.endsAt <= Date.now()) { /* handled by recover() below */ }
    if (typeof state.remaining !== "number" || !(state.remaining > 0)) state.remaining = durationOf(state.mode);
    if (!state.running) state.remaining = Math.min(state.remaining, durationOf(state.mode));
    const saveRuntime = () => store.set("focusRuntime", state);

    const els = {
      card: $(".focus-card"), ring: $("#focusRing"), time: $("#focusTime"), label: $("#focusLabel"),
      start: $("#focusStart"), reset: $("#focusReset"), skip: $("#focusSkip"), cycle: $("#focusCycle"),
      dots: $("#focusDots"), statSessions: $("#focusStatSessions"), statMinutes: $("#focusStatMinutes"),
      statStreak: $("#focusStatStreak"), modes: $("#focusModes"),
      form: $("#focusSettings"), fFocus: $("#fFocus"), fShort: $("#fShort"), fLong: $("#fLong"), fInterval: $("#fInterval")
    };
    els.ring.style.strokeDasharray = RING_C.toFixed(2);

    const remainingMs = () => (state.running ? Math.max(0, state.endsAt - Date.now()) : Math.max(0, state.remaining));
    function fmt(ms) {
      const total = Math.ceil(Math.max(0, ms) / 1000);
      const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
      return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
    }
    function progress() {
      const dur = durationOf(state.mode);
      const rem = remainingMs();
      return { dur, rem, frac: clamp(1 - rem / dur, 0, 1) };
    }

    function renderStats() {
      const st = todayStats();
      els.statSessions.textContent = String(st.sessions);
      els.statMinutes.textContent = st.minutes >= 60 ? `${Math.floor(st.minutes / 60)}h ${st.minutes % 60}m` : `${st.minutes}m`;
      els.statStreak.textContent = String(streak());
      // dashboard mini card
      $("#dashFocusValue").textContent = `${st.sessions} session${st.sessions === 1 ? "" : "s"}`;
      $("#dashFocusSub").textContent = st.minutes > 0 ? `${st.minutes} min focused today` : "Tap to start focusing";
    }

    function paintTimer() {
      const { dur, rem, frac } = progress();
      els.time.textContent = fmt(rem);
      els.ring.style.strokeDashoffset = (RING_C * frac).toFixed(2);
      const idle = !state.running && rem >= dur;
      els.label.textContent = state.mode === "focus" ? (state.running ? "Focusing…" : idle ? "Focus session" : "Paused") : state.mode === "short" ? (state.running ? "Short break" : "Short break · paused") : (state.running ? "Long break" : "Long break · paused");
    }

    function render() {
      $$("button", els.modes).forEach((b) => {
        const on = b.dataset.mode === state.mode;
        b.classList.toggle("active", on);
        b.setAttribute("aria-selected", String(on));
      });
      els.card.classList.toggle("break", state.mode !== "focus");
      const { dur, rem } = progress();
      els.start.innerHTML = state.running ? `${icon("pause")}<span>Pause</span>` : `${icon("play")}<span>${rem < dur && rem > 0 ? "Resume" : "Start"}</span>`;
      els.start.classList.toggle("primary", !state.running);
      els.cycle.textContent = state.mode === "focus"
        ? `Focus session ${state.count + 1} of ${cfg.interval}`
        : state.mode === "long" ? "Long break · cycle complete" : `Short break · next is session ${state.count + 1} of ${cfg.interval}`;
      let dots = "";
      for (let i = 0; i < cfg.interval; i++) {
        const cls = i < state.count ? "done" : (i === state.count && state.mode === "focus") ? "current" : "";
        dots += `<i class="${cls}"></i>`;
      }
      els.dots.innerHTML = dots;
      paintTimer();
      renderStats();
    }

    function complete(fromRecovery) {
      const finished = state.mode;
      state.running = false; state.endsAt = null;
      if (finished === "focus") {
        addStat(cfg.focusMin, 1);
        state.count = Math.min(cfg.interval, state.count + 1);
        state.mode = state.count >= cfg.interval ? "long" : "short";
        const msg = state.count >= cfg.interval ? "Focus session complete — time for a long break." : "Focus session complete — take a short break.";
        if (fromRecovery) toast("A focus session finished while you were away.", "info", 5000);
        else { Sound.play("chime", settings.volume / 100); setTimeout(() => Sound.play("bell", settings.volume / 100), 2400); toast(msg, "success", 6000); }
        if (settings.focusNotify) notify("Focus session complete", msg, "chronos-focus");
      } else {
        if (finished === "long") state.count = 0;
        state.mode = "focus";
        const msg = finished === "long" ? "Long break is over — a fresh cycle begins." : "Break is over — ready to focus?";
        if (!fromRecovery) { Sound.play("chime", settings.volume / 100); toast(msg, "success", 5000); }
        if (settings.focusNotify) notify("Break finished", msg, "chronos-focus");
        if (fromRecovery) toast("Your break finished while you were away.", "info", 4500);
      }
      state.remaining = durationOf(state.mode);
      saveRuntime();
      render();
    }

    function toggle() {
      if (state.running) {
        state.remaining = Math.max(1000, state.endsAt - Date.now());
        state.running = false; state.endsAt = null;
      } else {
        if (state.remaining <= 0) state.remaining = durationOf(state.mode);
        state.endsAt = Date.now() + state.remaining;
        state.running = true;
        Sound.unlock();
      }
      saveRuntime(); render();
    }
    function reset() {
      state.running = false; state.endsAt = null;
      state.remaining = durationOf(state.mode);
      saveRuntime(); render();
      toast("Focus timer reset.", "info", 1800);
    }
    function skip() {
      state.running = false; state.endsAt = null;
      if (state.mode === "focus") state.mode = "short";
      else { if (state.mode === "long") state.count = 0; state.mode = "focus"; }
      state.remaining = durationOf(state.mode);
      saveRuntime(); render();
      toast(`Skipped to ${MODE_LABEL[state.mode].toLowerCase()}.`, "info", 1800);
    }
    function setMode(mode) {
      if (!MODE_LABEL[mode] || mode === state.mode) return;
      state.mode = mode; state.running = false; state.endsAt = null;
      state.remaining = durationOf(mode);
      saveRuntime(); render();
    }

    els.start.addEventListener("click", toggle);
    els.reset.addEventListener("click", reset);
    els.skip.addEventListener("click", skip);
    els.modes.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-mode]");
      if (b) setMode(b.dataset.mode);
    });

    function syncForm() {
      els.fFocus.value = cfg.focusMin; els.fShort.value = cfg.shortMin;
      els.fLong.value = cfg.longMin; els.fInterval.value = String(cfg.interval);
    }
    els.form.addEventListener("submit", (e) => {
      e.preventDefault();
      const f = parseInt(els.fFocus.value, 10), s = parseInt(els.fShort.value, 10), l = parseInt(els.fLong.value, 10);
      const iv = parseInt(els.fInterval.value, 10);
      if (![f, s, l, iv].every(Number.isFinite)) { toast("Please enter whole numbers for all durations.", "error"); return; }
      if (f < 1 || f > 120) { toast("Focus length must be between 1 and 120 minutes.", "error"); els.fFocus.focus(); return; }
      if (s < 1 || s > 60) { toast("Short break must be between 1 and 60 minutes.", "error"); els.fShort.focus(); return; }
      if (l < 1 || l > 90) { toast("Long break must be between 1 and 90 minutes.", "error"); els.fLong.focus(); return; }
      if (![2, 3, 4].includes(iv)) { toast("Choose how many sessions come before a long break.", "error"); return; }
      cfg.focusMin = f; cfg.shortMin = s; cfg.longMin = l; cfg.interval = iv;
      saveCfg();
      state.count = Math.min(state.count, iv);
      state.running = false; state.endsAt = null;
      state.remaining = durationOf(state.mode);
      saveRuntime(); render();
      toast("Focus durations saved — current timer was reset.", "success", 2600);
    });

    onTick(() => {
      if (state.running) {
        if (state.endsAt - Date.now() <= 0) complete(false);
        else paintTimer();
      }
    });
    document.addEventListener("daychange", () => renderStats());
    document.addEventListener("viewchange", (e) => { if (e.detail === "focus") render(); });

    syncForm();
    if (state.running && state.endsAt <= Date.now()) complete(true);
    else render();

    return { toggle, reset };
  })();

  /* ───────────────────────── Settings wiring ───────────────────────── */
  $("#setTheme").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-theme]");
    if (!b || settings.theme === b.dataset.theme) return;
    settings.theme = b.dataset.theme;
    saveSettings(); applyTheme();
    toast(`${b.dataset.theme === "dark" ? "Dark" : "Light"} theme applied.`, "info", 1600);
  });
  $("#accentSwatches").addEventListener("click", (e) => {
    const b = e.target.closest(".swatch[data-accent]");
    if (!b) return;
    settings.accent = b.dataset.accent;
    saveSettings(); applyTheme();
  });
  $("#accentCustom").addEventListener("input", (e) => {
    if (!/^#[0-9a-f]{6}$/i.test(e.target.value)) return;
    settings.accent = e.target.value;
    saveSettings(); applyTheme();
  });
  $("#setDesign").addEventListener("change", (e) => {
    settings.design = ["classic", "light", "mono", "bold"].includes(e.target.value) ? e.target.value : "classic";
    saveSettings(); applyTheme();
  });
  $("#setFontScale").addEventListener("input", (e) => {
    settings.fontScale = clamp(Number(e.target.value) || 100, 80, 130);
    saveSettings(); applyTheme();
  });
  $("#setShowSeconds").addEventListener("change", (e) => {
    settings.showSeconds = e.target.checked; saveSettings(); updateClock(new Date());
  });
  $("#set24").addEventListener("change", (e) => {
    settings.use24 = e.target.checked; saveSettings(); updateClock(new Date()); renderAlarms();
  });
  $("#setAnalogSeconds").addEventListener("change", (e) => {
    settings.analogSeconds = e.target.checked; saveSettings(); applyTheme();
  });
  $("#setVolume").addEventListener("input", (e) => {
    settings.volume = clamp(Number(e.target.value) || 0, 0, 100);
    $("#setVolumeVal").textContent = settings.volume + "%";
    $("#alarmVol").value = settings.volume;
    $("#alarmVolVal").textContent = settings.volume + "%";
    saveSettings();
  });
  $("#setTestPlay").addEventListener("click", () => {
    const name = $("#setTestSound").value;
    Sound.unlock();
    if (settings.volume === 0) { toast("Volume is 0% — raise it to hear the test sound.", "info", 2600); return; }
    const ok = Sound.play(name, settings.volume / 100);
    if (!ok) toast("Audio playback is not available in this browser.", "error");
  });
  $("#setNotifications").addEventListener("change", async (e) => {
    if (e.target.checked) {
      if (!notifSupported) {
        settings.notifications = false; e.target.checked = false; updateNotifUI();
        toast("This browser does not support notifications. In-app alerts still work.", "error", 3600);
        return;
      }
      let perm = Notification.permission;
      if (perm === "default") perm = await requestNotifPermission();
      if (perm === "granted") {
        settings.notifications = true; saveSettings(); updateNotifUI();
        toast("Browser notifications enabled.", "success", 2200);
        notify("Chronos notifications are on", "You’ll get reminders for alarms, timers, focus sessions and events.", "chronos-welcome");
      } else {
        settings.notifications = false; e.target.checked = false; saveSettings(); updateNotifUI();
        toast(perm === "denied" ? "Notifications are blocked — allow them for this page in your browser settings." : "Notification permission was not granted.", "error", 4200);
      }
    } else {
      settings.notifications = false; saveSettings(); updateNotifUI();
      toast("Browser notifications turned off.", "info", 1800);
    }
  });
  $("#setFocusNotify").addEventListener("change", (e) => { settings.focusNotify = e.target.checked; saveSettings(); });
  $("#setSnooze").addEventListener("change", (e) => {
    settings.snoozeMin = clamp(parseInt(e.target.value, 10) || 5, 1, 30);
    e.target.value = settings.snoozeMin; saveSettings();
  });
  $("#setAlarmStop").addEventListener("change", (e) => {
    settings.alarmStopMin = clamp(parseInt(e.target.value, 10) || 2, 1, 10);
    e.target.value = settings.alarmStopMin; saveSettings();
  });

  $("#setResetSettings").addEventListener("click", async () => {
    const ok = await askConfirm("Reset settings?", "Theme, accent color, clock options and sound settings return to their defaults. Your alarms, events, timers and cities are kept.", "Reset settings");
    if (!ok) return;
    settings = Object.assign({}, DEFAULT_SETTINGS);
    if (!notifSupported || Notification.permission !== "granted") settings.notifications = false;
    saveSettings(); applyTheme(); updateClock(new Date()); renderAlarms();
    toast("Settings restored to defaults.", "success", 2400);
  });
  $("#setResetAll").addEventListener("click", async () => {
    const ok = await askConfirm("Erase all data?", "This permanently deletes all alarms, events, timers, saved cities, focus statistics and preferences from this browser. It cannot be undone.", "Erase everything");
    if (!ok) return;
    store.keys().forEach((k) => { try { localStorage.removeItem(k); } catch {} });
    try { history.replaceState(null, "", location.pathname); } catch {}
    location.reload();
  });

  /* ───────────────────────── Dashboard quick links ───────────────────────── */
  $("#dashNextAlarm").addEventListener("click", () => switchView("alarm"));
  $("#dashNextEvent").addEventListener("click", () => switchView("calendar"));
  $("#dashFocus").addEventListener("click", () => switchView("focus"));
  $("#dashTimers").addEventListener("click", () => switchView("timer"));

  /* ───────────────────────── Boot ───────────────────────── */
  if (settings.notifications && (!notifSupported || Notification.permission !== "granted")) settings.notifications = false;
  if (settings.theme !== "light" && settings.theme !== "dark") settings.theme = "dark";
  if (!/^#[0-9a-f]{6}$/i.test(settings.accent)) settings.accent = "#4f8cff";
  if (!["classic", "light", "mono", "bold"].includes(settings.design)) settings.design = "classic";
  settings.fontScale = clamp(Number(settings.fontScale) || 100, 80, 130);
  settings.volume = clamp(Number(settings.volume) || 0, 0, 100);
  settings.snoozeMin = clamp(Number(settings.snoozeMin) || 5, 1, 30);
  settings.alarmStopMin = clamp(Number(settings.alarmStopMin) || 2, 1, 10);

  buildAnalog();
  $("#alarmVol").value = settings.volume;
  $("#alarmVolVal").textContent = settings.volume + "%";
  applyTheme();
  onTick((now) => updateClock(now));
  updateClock(new Date());
  renderAlarms(new Date());

  const initialView = location.hash.slice(1);
  switchView(VIEW_ORDER.includes(initialView) ? initialView : "dashboard", { silent: true });

  setTimeout(() => {
    if (!store.get("visited", false)) {
      store.set("visited", true);
      toast("Welcome to Chronos! Press Alt + 1…8 to jump between sections.", "info", 5200);
    }
  }, 900);
})();
