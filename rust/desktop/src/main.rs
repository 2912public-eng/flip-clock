//! SPLIT Flip Clock — native Windows desktop host.
//!
//! A lightweight Rust shell around WebView2 (wry + tao) that serves the shared
//! glassmorphism web UI from embedded assets and provides the native desktop
//! bridge (`window.splitDesktop`): static + live wallpapers, multi-display
//! application, telemetry, global hotkeys, power/media helpers and the offline
//! video optimizer. All long-running work happens on worker threads; window and
//! live-wallpaper state is owned exclusively by the event-loop thread.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod assets;
mod optimizer;
mod state;
mod telemetry;
mod util;
mod wallpaper;
mod win32;

use std::path::PathBuf;
use std::thread;
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{json, Value};

use tao::dpi::{LogicalSize, PhysicalPosition, PhysicalSize};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy, EventLoopWindowTarget};
use tao::platform::windows::{WindowBuilderExtWindows, WindowExtWindows};
use tao::window::{Icon, Window, WindowBuilder};

use wry::{NewWindowResponse, WebContext, WebView, WebViewBuilder};

use crate::util::to_wide;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WebSource {
    Main,
    Live,
    WidgetClock,
    WidgetCalendar,
}

impl WebSource {
    fn widget_kind(self) -> Option<&'static str> {
        match self {
            WebSource::WidgetClock => Some("clock"),
            WebSource::WidgetCalendar => Some("calendar"),
            _ => None,
        }
    }

    fn for_widget(kind: &str) -> Self {
        if kind == "calendar" {
            WebSource::WidgetCalendar
        } else {
            WebSource::WidgetClock
        }
    }
}

const WIDGET_KINDS: [&str; 2] = ["clock", "calendar"];

pub enum UserEvent {
    Call {
        source: WebSource,
        id: String,
        method: String,
        args: Vec<Value>,
    },
    Respond {
        source: WebSource,
        id: String,
        payload: Value,
    },
    FinishApply {
        source: WebSource,
        id: String,
        ok: bool,
        message: String,
        want_live: bool,
        hotkeys: Option<bool>,
    },
    Hotkey(String),
    ShowMain,
}

#[derive(Deserialize)]
struct IpcMessage {
    #[serde(default)]
    id: String,
    #[serde(default)]
    method: String,
    #[serde(default)]
    args: Vec<Value>,
}

fn parse_ipc(body: &str) -> Option<IpcMessage> {
    serde_json::from_str::<IpcMessage>(body)
        .ok()
        .filter(|m| !m.id.is_empty() && !m.method.is_empty())
}

struct LiveWindow {
    webview: WebView,
    attached: bool,
    _context: WebContext,
    window: Window,
}

struct WidgetWindow {
    kind: &'static str,
    webview: WebView,
    _context: WebContext,
    window: Window,
    always_on_top: bool,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    ready: bool,
    last_save: Instant,
}

struct Host {
    proxy: EventLoopProxy<UserEvent>,
    telemetry: telemetry::Telemetry,
    main_webview: WebView,
    _main_context: WebContext,
    main_window: Window,
    live: Option<LiveWindow>,
    widgets: Vec<WidgetWindow>,
    hotkeys: win32::HotkeyManager,
    shown: bool,
    restored_widgets: bool,
    last_bounds: (i32, i32, u32, u32),
    closing: bool,
}

fn load_icon() -> Option<Icon> {
    let img = image::load_from_memory(assets::ICON_PNG).ok()?;
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    Icon::from_rgba(rgba.into_raw(), w, h).ok()
}

fn fatal_dialog(message: &str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
    let text = to_wide(message);
    let caption = to_wide("SPLIT Flip Clock");
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            caption.as_ptr(),
            MB_OK | MB_ICONERROR,
        );
    }
}

fn position_on_screen(x: i32, y: i32, displays: &[win32::DisplayInfo]) -> bool {
    displays.iter().any(|d| {
        let left = d.x - 40;
        let top = d.y - 40;
        let right = d.x + d.width as i32 + 40;
        let bottom = d.y + d.height as i32 + 40;
        x >= left && x <= right && y >= top && y <= bottom
    })
}

fn persist_window_state(host: &Host) {
    let (x, y, width, height) = host.last_bounds;
    let payload = json!({
        "x": x,
        "y": y,
        "width": width,
        "height": height,
        "maximized": host.main_window.is_maximized(),
    });
    state::save_window_state(&payload);
}

fn capture_bounds(host: &mut Host) {
    if let Ok(pos) = host.main_window.outer_position() {
        let size = host.main_window.inner_size();
        if size.width >= 320 && size.height >= 300 {
            host.last_bounds = (pos.x, pos.y, size.width, size.height);
        }
    }
}

fn respond(host: &Host, source: WebSource, id: &str, payload: &Value) {
    let id_json = serde_json::to_string(id).unwrap_or_else(|_| "\"\"".to_string());
    let payload_json = serde_json::to_string(payload).unwrap_or_else(|_| "null".to_string());
    let script = format!(
        "window.__splitHost && window.__splitHost.resolve({}, {});",
        id_json, payload_json
    );
    let target = match source {
        WebSource::Main => Some(&host.main_webview),
        WebSource::Live => host.live.as_ref().map(|l| &l.webview),
        WebSource::WidgetClock => host
            .widgets
            .iter()
            .find(|w| w.kind == "clock")
            .map(|w| &w.webview),
        WebSource::WidgetCalendar => host
            .widgets
            .iter()
            .find(|w| w.kind == "calendar")
            .map(|w| &w.webview),
    };
    if let Some(webview) = target {
        let _ = webview.evaluate_script(&script);
    }
}

fn emit_main_event(host: &Host, kind: &str, payload: &Value) {
    let payload_json = serde_json::to_string(payload).unwrap_or_else(|_| "null".to_string());
    let kind_json = serde_json::to_string(kind).unwrap_or_else(|_| "\"\"".to_string());
    let script = format!(
        "window.__splitHost && window.__splitHost.emit({}, {});",
        kind_json, payload_json
    );
    let _ = host.main_webview.evaluate_script(&script);
}

fn emit_event(host: &Host, kind: &str, payload: &Value) {
    let payload_json = serde_json::to_string(payload).unwrap_or_else(|_| "null".to_string());
    let kind_json = serde_json::to_string(kind).unwrap_or_else(|_| "\"\"".to_string());
    let script = format!(
        "window.__splitHost && window.__splitHost.emit({}, {});",
        kind_json, payload_json
    );
    let _ = host.main_webview.evaluate_script(&script);
    if let Some(live) = host.live.as_ref() {
        let _ = live.webview.evaluate_script(&script);
    }
    for widget in &host.widgets {
        let _ = widget.webview.evaluate_script(&script);
    }
}

fn emit_widget_data(webview: &WebView, payload: &Value) {
    let payload_json = serde_json::to_string(payload).unwrap_or_else(|_| "{}".to_string());
    let script = format!(
        "window.__splitHost && window.__splitHost.emit('widgetData', {});",
        payload_json
    );
    let _ = webview.evaluate_script(&script);
}

fn broadcast_widget_data(host: &Host, payload: &Value) {
    for widget in &host.widgets {
        emit_widget_data(&widget.webview, payload);
    }
}

fn widget_size_limits(kind: &str) -> (u32, u32, u32, u32) {
    if kind == "calendar" {
        (300, 760, 240, 680)
    } else {
        (280, 760, 150, 440)
    }
}

fn widget_default_rect(kind: &str) -> (i32, i32, u32, u32) {
    let d = win32::primary_display();
    let scale = if d.scale_factor > 0.5 && d.scale_factor < 4.0 {
        d.scale_factor
    } else {
        1.0
    };
    let (lw, lh, offset_y) = if kind == "calendar" {
        (384.0, 344.0, 306.0)
    } else {
        (388.0, 204.0, 76.0)
    };
    let width = (lw * scale).round().max(280.0) as u32;
    let height = (lh * scale).round().max(150.0) as u32;
    let x = d.x + d.width as i32 - width as i32 - ((34.0 * scale).round() as i32).max(12);
    let y = d.y + ((offset_y * scale).round() as i32).max(20);
    (x, y, width, height)
}

/// (open, x, y, width, height, alwaysOnTop) from the persisted widget file.
fn widget_cfg(file: &Value, kind: &str, displays: &[win32::DisplayInfo]) -> (bool, i32, i32, u32, u32, bool) {
    let def = widget_default_rect(kind);
    let entry = file.get(kind);
    let open = entry
        .and_then(|e| e.get("open"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let always_on_top = entry
        .and_then(|e| e.get("alwaysOnTop"))
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let (min_w, max_w, min_h, max_h) = widget_size_limits(kind);
    let width = entry
        .and_then(|e| e.get("width"))
        .and_then(|v| v.as_u64())
        .map(|v| v as u32)
        .unwrap_or(def.2)
        .clamp(min_w, max_w);
    let height = entry
        .and_then(|e| e.get("height"))
        .and_then(|v| v.as_u64())
        .map(|v| v as u32)
        .unwrap_or(def.3)
        .clamp(min_h, max_h);
    let mut x = entry
        .and_then(|e| e.get("x"))
        .and_then(|v| v.as_i64())
        .map(|v| v as i32)
        .unwrap_or(def.0);
    let mut y = entry
        .and_then(|e| e.get("y"))
        .and_then(|v| v.as_i64())
        .map(|v| v as i32)
        .unwrap_or(def.1);
    if !position_on_screen(x, y, displays) {
        x = def.0;
        y = def.1;
    }
    (open, x, y, width, height, always_on_top)
}

fn current_widget_data() -> Value {
    let file = state::read_widgets_state();
    file.get("data")
        .cloned()
        .filter(|v| v.is_object())
        .unwrap_or_else(|| json!({}))
}

fn persist_widgets_state(host: &Host) {
    let mut file = state::read_widgets_state();
    if !file.is_object() {
        file = json!({});
    }
    for kind in WIDGET_KINDS {
        let next = if let Some(w) = host.widgets.iter().find(|w| w.kind == kind) {
            json!({
                "open": true,
                "x": w.x,
                "y": w.y,
                "width": w.width,
                "height": w.height,
                "alwaysOnTop": w.always_on_top,
            })
        } else {
            let mut existing = file
                .get(kind)
                .cloned()
                .filter(|v| v.is_object())
                .unwrap_or_else(|| json!({}));
            existing["open"] = json!(false);
            existing
        };
        file[kind] = next;
    }
    file["updatedAt"] = json!(state::now_ms());
    state::write_widgets_state(&file);
}

fn widgets_payload(host: &Host) -> Value {
    let file = state::read_widgets_state();
    let displays = win32::enumerate_displays();
    let mut list = Vec::new();
    for kind in WIDGET_KINDS {
        let (_, saved_x, saved_y, saved_w, saved_h, saved_top) = widget_cfg(&file, kind, &displays);
        let (open, x, y, width, height, always_on_top) =
            if let Some(w) = host.widgets.iter().find(|w| w.kind == kind) {
                (true, w.x, w.y, w.width, w.height, w.always_on_top)
            } else {
                (false, saved_x, saved_y, saved_w, saved_h, saved_top)
            };
        let ready = host
            .widgets
            .iter()
            .find(|w| w.kind == kind)
            .map(|w| w.ready)
            .unwrap_or(false);
        list.push(json!({
            "kind": kind,
            "title": if kind == "clock" { "Clock" } else { "Calendar" },
            "open": open,
            "ready": ready,
            "alwaysOnTop": always_on_top,
            "x": x,
            "y": y,
            "width": width,
            "height": height,
        }));
    }
    json!({ "ok": true, "widgets": list })
}

struct LivePayload {
    config: Value,
    bg: Value,
    image_name: String,
}

fn current_live_payload() -> LivePayload {
    let st = state::read_wallpaper_state();
    LivePayload {
        config: st
            .get("config")
            .cloned()
            .filter(|v| v.is_object())
            .unwrap_or(Value::Null),
        bg: st
            .get("bgImageDataUrl")
            .cloned()
            .unwrap_or(Value::Null),
        image_name: st
            .get("imageName")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
    }
}

impl Host {
    fn close_live(&mut self) {
        if let Some(live) = self.live.take() {
            let hwnd = live.window.hwnd();
            win32::detach_from_desktop(hwnd);
            let LiveWindow {
                webview,
                attached: _,
                _context,
                window,
            } = live;
            drop(webview);
            drop(window);
        }
    }

    fn ensure_live(
        &mut self,
        elwt: &EventLoopWindowTarget<UserEvent>,
        payload: &LivePayload,
    ) -> bool {
        if self.live.is_some() {
            let attached = self.live.as_ref().map(|l| l.attached).unwrap_or(false);
            if attached {
                let update = json!({
                    "config": payload.config,
                    "bgImageDataUrl": payload.bg,
                    "imageName": payload.image_name,
                });
                if let Some(live) = self.live.as_ref() {
                    if let Ok(js) = serde_json::to_string(&update) {
                        let script = format!(
                            "window.__splitHost && window.__splitHost.emit('update', {});",
                            js
                        );
                        let _ = live.webview.evaluate_script(&script);
                    }
                }
                return true;
            }
            self.close_live();
        }

        let display = win32::primary_display();
        let width = display.width.max(64);
        let height = display.height.max(64);
        let builder = WindowBuilder::new()
            .with_title("SPLIT Live Wallpaper")
            .with_inner_size(PhysicalSize::new(width, height))
            .with_position(PhysicalPosition::new(display.x, display.y))
            .with_resizable(false)
            .with_decorations(false)
            .with_focusable(false)
            .with_visible(false)
            .with_skip_taskbar(true);
        let window = match builder.build(elwt) {
            Ok(w) => w,
            Err(_) => return false,
        };
        let _ = window.set_ignore_cursor_events(true);
        let hwnd = window.hwnd();

        let mut live_context = WebContext::new(Some(state::webview_live_dir()));
        let proxy = self.proxy.clone();
        let webview_builder = WebViewBuilder::new_with_web_context(&mut live_context)
            .with_custom_protocol("split".to_string(), |_id, req| assets::serve(&req))
            .with_url("http://split.localhost/live.html")
            .with_initialization_script(include_str!("bridge.js"))
            .with_ipc_handler(move |req: wry::http::Request<String>| {
                if let Some(msg) = parse_ipc(req.body()) {
                    let _ = proxy.send_event(UserEvent::Call {
                        source: WebSource::Live,
                        id: msg.id,
                        method: msg.method,
                        args: msg.args,
                    });
                }
            })
            .with_navigation_handler(|url| {
                if assets::navigation_allowed(&url) {
                    true
                } else {
                    if (url.starts_with("http://") || url.starts_with("https://"))
                        && !url.starts_with("http://split.localhost")
                    {
                        let _ = win32::shell_open(&url, None);
                    }
                    false
                }
            })
            .with_new_window_req_handler(|url, _features| {
                if (url.starts_with("http://") || url.starts_with("https://"))
                    && !url.starts_with("http://split.localhost")
                {
                    let _ = win32::shell_open(&url, None);
                }
                NewWindowResponse::Deny
            })
            .with_background_color((3, 5, 10, 255))
            .with_autoplay(true)
            .with_clipboard(false)
            .with_devtools(false);

        let webview = match webview_builder.build(&window) {
            Ok(w) => w,
            Err(_) => {
                drop(window);
                return false;
            }
        };

        let attached = win32::attach_to_desktop(hwnd, width as i32, height as i32);
        if !attached {
            win32::detach_from_desktop(hwnd);
            drop(webview);
            drop(window);
            return false;
        }

        self.live = Some(LiveWindow {
            webview,
            attached: true,
            _context: live_context,
            window,
        });
        true
    }

    fn persist_widgets(&self) {
        persist_widgets_state(self);
    }

    fn open_widget(
        &mut self,
        elwt: &EventLoopWindowTarget<UserEvent>,
        kind: &'static str,
        opts: Option<&Value>,
    ) -> Value {
        if self.widgets.iter().any(|w| w.kind == kind) {
            let mut changed = false;
            if let Some(w) = self.widgets.iter_mut().find(|w| w.kind == kind) {
                if let Some(patch) = opts.filter(|v| v.is_object()) {
                    let (min_w, max_w, min_h, max_h) = widget_size_limits(kind);
                    if let Some(on) = patch.get("alwaysOnTop").and_then(|v| v.as_bool()) {
                        w.always_on_top = on;
                        w.window.set_always_on_top(on);
                        changed = true;
                    }
                    let mut nw = w.width;
                    let mut nh = w.height;
                    if let Some(v) = patch.get("width").and_then(|v| v.as_u64()) {
                        nw = (v as u32).clamp(min_w, max_w);
                    }
                    if let Some(v) = patch.get("height").and_then(|v| v.as_u64()) {
                        nh = (v as u32).clamp(min_h, max_h);
                    }
                    if nw != w.width || nh != w.height {
                        w.width = nw;
                        w.height = nh;
                        let _ = w.window.set_inner_size(PhysicalSize::new(nw, nh));
                        changed = true;
                    }
                    if let (Some(x), Some(y)) = (
                        patch.get("x").and_then(|v| v.as_i64()),
                        patch.get("y").and_then(|v| v.as_i64()),
                    ) {
                        w.x = x as i32;
                        w.y = y as i32;
                        w.window
                            .set_outer_position(PhysicalPosition::new(w.x, w.y));
                        changed = true;
                    }
                }
                w.window.set_visible(true);
                let _ = w.window.set_focus();
            }
            if changed {
                self.persist_widgets();
            }
            let mut payload = widgets_payload(self);
            payload["alreadyOpen"] = json!(true);
            payload["ok"] = json!(true);
            return payload;
        }

        let file = state::read_widgets_state();
        let displays = win32::enumerate_displays();
        let (_, mut x, mut y, mut width, mut height, mut always_on_top) =
            widget_cfg(&file, kind, &displays);
        if let Some(patch) = opts.filter(|v| v.is_object()) {
            let (min_w, max_w, min_h, max_h) = widget_size_limits(kind);
            if let Some(on) = patch.get("alwaysOnTop").and_then(|v| v.as_bool()) {
                always_on_top = on;
            }
            if let Some(v) = patch.get("width").and_then(|v| v.as_u64()) {
                width = (v as u32).clamp(min_w, max_w);
            }
            if let Some(v) = patch.get("height").and_then(|v| v.as_u64()) {
                height = (v as u32).clamp(min_h, max_h);
            }
            if let Some(v) = patch.get("x").and_then(|v| v.as_i64()) {
                x = v as i32;
            }
            if let Some(v) = patch.get("y").and_then(|v| v.as_i64()) {
                y = v as i32;
            }
            if !position_on_screen(x, y, &displays) {
                let def = widget_default_rect(kind);
                x = def.0;
                y = def.1;
            }
        }

        let title = if kind == "calendar" {
            "SPLIT Calendar Widget"
        } else {
            "SPLIT Clock Widget"
        };
        let builder = WindowBuilder::new()
            .with_title(title)
            .with_inner_size(PhysicalSize::new(width, height))
            .with_position(PhysicalPosition::new(x, y))
            .with_resizable(false)
            .with_decorations(false)
            .with_always_on_top(always_on_top)
            .with_visible(false)
            .with_skip_taskbar(true);
        let window = match builder.build(elwt) {
            Ok(w) => w,
            Err(e) => {
                return json!({
                    "ok": false,
                    "open": false,
                    "message": format!("Windows could not create the {} widget window: {}", kind, e),
                    "widgets": widgets_payload(self)["widgets"],
                });
            }
        };
        let _ = window.set_always_on_top(always_on_top);

        let _ = std::fs::create_dir_all(state::widget_webview_dir(kind));
        let mut context = WebContext::new(Some(state::widget_webview_dir(kind)));
        let proxy = self.proxy.clone();
        let source = WebSource::for_widget(kind);
        let url = format!(
            "http://split.localhost/desktop-widget.html?kind={}",
            kind
        );
        let devtools = std::env::var("SPLIT_DEVTOOLS")
            .map(|v| v == "1")
            .unwrap_or(false);
        let webview_builder = WebViewBuilder::new_with_web_context(&mut context)
            .with_custom_protocol("split".to_string(), |_id, req| assets::serve(&req))
            .with_url(&url)
            .with_initialization_script(include_str!("bridge.js"))
            .with_ipc_handler(move |req: wry::http::Request<String>| {
                if let Some(msg) = parse_ipc(req.body()) {
                    let _ = proxy.send_event(UserEvent::Call {
                        source,
                        id: msg.id,
                        method: msg.method,
                        args: msg.args,
                    });
                }
            })
            .with_navigation_handler(|url| {
                url.starts_with("http://split.localhost") || url.starts_with("about:blank")
            })
            .with_new_window_req_handler(|_url, _features| NewWindowResponse::Deny)
            .with_background_color((10, 13, 20, 255))
            .with_autoplay(true)
            .with_clipboard(false)
            .with_devtools(devtools);

        let webview = match webview_builder.build(&window) {
            Ok(w) => w,
            Err(e) => {
                drop(window);
                return json!({
                    "ok": false,
                    "open": false,
                    "message": format!("Could not embed the {} desktop widget (WebView2: {}).", kind, e),
                    "widgets": widgets_payload(self)["widgets"],
                });
            }
        };
        let pos = window.outer_position().map(|p| (p.x, p.y)).unwrap_or((x, y));
        let size = window.inner_size();
        let ww = if size.width > 0 { size.width } else { width };
        let wh = if size.height > 0 { size.height } else { height };
        window.set_visible(true);
        self.widgets.push(WidgetWindow {
            kind,
            webview,
            _context: context,
            window,
            always_on_top,
            x: pos.0,
            y: pos.1,
            width: ww,
            height: wh,
            ready: false,
            last_save: Instant::now() - Duration::from_secs(5),
        });
        self.persist_widgets();
        let data = current_widget_data();
        if let Some(w) = self.widgets.last() {
            emit_widget_data(&w.webview, &data);
        }
        let mut payload = widgets_payload(self);
        payload["alreadyOpen"] = json!(false);
        payload["ok"] = json!(true);
        payload["message"] = json!(format!(
            "{} desktop widget opened. Drag it by the top strip and resize from the bottom-right grip.",
            if kind == "calendar" { "Calendar" } else { "Clock" }
        ));
        payload
    }

    fn close_widget(&mut self, kind: &str) -> Value {
        let before = self.widgets.len();
        self.widgets.retain(|w| w.kind != kind);
        let closed = self.widgets.len() < before;
        self.persist_widgets();
        let mut payload = widgets_payload(self);
        payload["closed"] = json!(closed);
        payload["alreadyClosed"] = json!(!closed);
        payload["message"] = json!(if closed {
            format!("{} desktop widget closed.", if kind == "calendar" { "Calendar" } else { "Clock" })
        } else {
            "That widget was already closed.".to_string()
        });
        payload
    }

    fn close_widget_window(&mut self, window_id: tao::window::WindowId) {
        if let Some(kind) = self
            .widgets
            .iter()
            .find(|w| w.window.id() == window_id)
            .map(|w| w.kind)
        {
            let _ = self.close_widget(kind);
        }
    }

    fn update_widget(&mut self, kind: &str, patch: &Value) -> Value {
        let mut changed = false;
        if let Some(w) = self.widgets.iter_mut().find(|w| w.kind == kind) {
            if let Some(on) = patch.get("alwaysOnTop").and_then(|v| v.as_bool()) {
                w.always_on_top = on;
                w.window.set_always_on_top(on);
                changed = true;
            }
            let (min_w, max_w, min_h, max_h) = widget_size_limits(kind);
            let mut nw = w.width;
            let mut nh = w.height;
            if let Some(v) = patch.get("width").and_then(|v| v.as_u64()) {
                nw = (v as u32).clamp(min_w, max_w);
            }
            if let Some(v) = patch.get("height").and_then(|v| v.as_u64()) {
                nh = (v as u32).clamp(min_h, max_h);
            }
            if nw != w.width || nh != w.height {
                w.width = nw;
                w.height = nh;
                let _ = w.window.set_inner_size(PhysicalSize::new(nw, nh));
                changed = true;
            }
            if let (Some(x), Some(y)) = (
                patch.get("x").and_then(|v| v.as_i64()),
                patch.get("y").and_then(|v| v.as_i64()),
            ) {
                w.x = x as i32;
                w.y = y as i32;
                w.window
                    .set_outer_position(PhysicalPosition::new(w.x, w.y));
                changed = true;
            }
            if changed {
                self.persist_widgets();
            }
            let mut payload = widgets_payload(self);
            payload["updated"] = json!(true);
            payload
        } else {
            let mut file = state::read_widgets_state();
            if !file.is_object() {
                file = json!({});
            }
            let mut entry = file
                .get(kind)
                .cloned()
                .filter(|v| v.is_object())
                .unwrap_or_else(|| json!({}));
            if !entry.is_object() {
                entry = json!({});
            }
            if let Some(on) = patch.get("alwaysOnTop").and_then(|v| v.as_bool()) {
                entry["alwaysOnTop"] = json!(on);
            }
            for key in ["x", "y", "width", "height"] {
                if let Some(v) = patch.get(key).and_then(|v| v.as_i64()) {
                    entry[key] = json!(v);
                }
            }
            file[kind] = entry;
            state::write_widgets_state(&file);
            let mut payload = widgets_payload(self);
            payload["updated"] = json!(false);
            payload["message"] = json!("Widget is closed; its settings were saved for next launch.");
            payload
        }
    }

    fn widget_resize(&mut self, kind: &str, phase: &str, dx: f64, dy: f64) -> Value {
        let mut save = false;
        let mut result = json!({ "ok": false, "message": "That widget is not open." });
        if let Some(w) = self.widgets.iter_mut().find(|w| w.kind == kind) {
            let scale = w.window.scale_factor();
            let (min_w, max_w, min_h, max_h) = widget_size_limits(kind);
            let nw = ((w.width as f64) + dx * scale)
                .round()
                .clamp(min_w as f64, max_w as f64) as u32;
            let nh = ((w.height as f64) + dy * scale)
                .round()
                .clamp(min_h as f64, max_h as f64) as u32;
            if nw != w.width || nh != w.height {
                w.width = nw;
                w.height = nh;
                let _ = w.window.set_inner_size(PhysicalSize::new(nw, nh));
            }
            if phase == "end" {
                w.last_save = Instant::now() - Duration::from_secs(5);
                save = true;
            }
            result = json!({
                "ok": true,
                "kind": kind,
                "width": w.width,
                "height": w.height,
            });
        }
        if save {
            self.persist_widgets();
        }
        result
    }

    fn drag_widget(&mut self, kind: &str) -> Value {
        if let Some(w) = self.widgets.iter().find(|w| w.kind == kind) {
            let ok = w.window.drag_window().is_ok();
            json!({ "ok": ok, "message": if ok { "" } else { "The widget window could not start dragging." } })
        } else {
            json!({ "ok": false, "message": "That widget is not open." })
        }
    }

    fn focus_main_for_view(&mut self, view: &str) -> Value {
        self.main_window.set_visible(true);
        let _ = self.main_window.set_minimized(false);
        let _ = self.main_webview.focus();
        self.shown = true;
        let view = match view {
            "calendar" | "designs" | "wallpaper" | "widgets" | "clock" => view,
            _ => "clock",
        };
        emit_main_event(self, "navigate", &json!({ "view": view }));
        json!({ "ok": true, "view": view })
    }

    fn note_widget_bounds(&mut self, window_id: tao::window::WindowId) -> bool {
        let mut should_persist = false;
        if let Some(w) = self.widgets.iter_mut().find(|w| w.window.id() == window_id) {
            let old = (w.x, w.y, w.width, w.height);
            if let Ok(pos) = w.window.outer_position() {
                w.x = pos.x;
                w.y = pos.y;
            }
            let size = w.window.inner_size();
            if size.width > 0 && size.height > 0 {
                w.width = size.width;
                w.height = size.height;
            }
            if old != (w.x, w.y, w.width, w.height)
                && w.last_save.elapsed() > Duration::from_millis(320)
            {
                w.last_save = Instant::now();
                should_persist = true;
            }
        }
        should_persist
    }

    fn capture_widget_bounds(&mut self) {
        for w in self.widgets.iter_mut() {
            if let Ok(pos) = w.window.outer_position() {
                w.x = pos.x;
                w.y = pos.y;
            }
            let size = w.window.inner_size();
            if size.width > 0 && size.height > 0 {
                w.width = size.width;
                w.height = size.height;
            }
        }
    }
}

fn arg_at(args: &[Value], idx: usize) -> Value {
    args.get(idx).cloned().unwrap_or(Value::Null)
}

fn handle_call(
    host: &mut Host,
    elwt: &EventLoopWindowTarget<UserEvent>,
    source: WebSource,
    id: String,
    method: String,
    args: Vec<Value>,
) {
    let proxy = host.proxy.clone();
    match method.as_str() {
        "getWallpaperConfig" => {
            let st = state::read_wallpaper_state();
            let payload = json!({
                "config": st.get("config").cloned().filter(|v| v.is_object()).unwrap_or(Value::Null),
                "bgImageDataUrl": st.get("bgImageDataUrl").cloned().unwrap_or(Value::Null),
            });
            respond(host, source, &id, &payload);
        }
        "getWallpaperState" => {
            let st = state::read_wallpaper_state();
            respond(host, source, &id, &st);
        }
        "getScreenSize" => {
            let d = win32::primary_display();
            let payload = json!({
                "width": d.width,
                "height": d.height,
                "scaleFactor": d.scale_factor,
            });
            respond(host, source, &id, &payload);
        }
        "getDisplays" => {
            let list = win32::enumerate_displays();
            let payload = serde_json::to_value(list).unwrap_or_else(|_| json!([]));
            respond(host, source, &id, &payload);
        }
        "getForegroundApp" => {
            let payload = win32::foreground_app();
            respond(host, source, &id, &payload);
        }
        "getTelemetry" => {
            let telem = host.telemetry.clone();
            thread::spawn(move || {
                let payload = telem.snapshot();
                let _ = proxy.send_event(UserEvent::Respond {
                    source,
                    id,
                    payload,
                });
            });
        }
        "setDesktopTools" => {
            let cfg = arg_at(&args, 0);
            let saved = state::write_tools_config(&cfg);
            let payload = json!({
                "ok": saved,
                "message": if saved {
                    "Desktop Tools preview settings saved. Taskbar and Start styling stay inside the SPLIT preview; Explorer is not modified."
                } else {
                    "Desktop Tools settings could not be saved."
                },
            });
            respond(host, source, &id, &payload);
        }
        "applyWallpaper" => {
            let payload = arg_at(&args, 0);
            let hotkeys = payload
                .get("config")
                .and_then(|c| c.get("hotkeys"))
                .and_then(|v| v.as_bool());
            let proxy = host.proxy.clone();
            thread::spawn(move || {
                let out = wallpaper::apply_single(&payload);
                let _ = proxy.send_event(UserEvent::FinishApply {
                    source,
                    id,
                    ok: out.ok,
                    message: out.message,
                    want_live: out.want_live,
                    hotkeys,
                });
            });
        }
        "applyWallpaperMulti" => {
            let payload = arg_at(&args, 0);
            let hotkeys = payload
                .get("config")
                .and_then(|c| c.get("hotkeys"))
                .and_then(|v| v.as_bool());
            let proxy = host.proxy.clone();
            thread::spawn(move || {
                let out = wallpaper::apply_multi(&payload);
                let _ = proxy.send_event(UserEvent::FinishApply {
                    source,
                    id,
                    ok: out.ok,
                    message: out.message,
                    want_live: out.want_live,
                    hotkeys,
                });
            });
        }
        "restoreWallpaper" => {
            host.close_live();
            let proxy = host.proxy.clone();
            thread::spawn(move || {
                let payload = wallpaper::restore();
                let _ = proxy.send_event(UserEvent::Respond {
                    source,
                    id,
                    payload,
                });
            });
        }
        "setLiveWindow" => {
            let enabled = args.first().and_then(|v| v.as_bool()).unwrap_or(false);
            let payload = args.get(1).cloned().unwrap_or(Value::Null);
            let mut st = state::read_wallpaper_state();
            if !st.is_object() {
                st = json!({});
            }
            if payload.is_object() {
                if let Some(cfg) = payload.get("config").filter(|v| v.is_object()) {
                    st["config"] = cfg.clone();
                }
                if let Some(bg) = payload.get("bgImageDataUrl").and_then(|v| v.as_str()) {
                    if bg.starts_with("data:image/") {
                        st["bgImageDataUrl"] = json!(bg);
                    }
                }
                if let Some(name) = payload.get("imageName").and_then(|v| v.as_str()) {
                    let limited: String = name.chars().take(120).collect();
                    st["imageName"] = json!(limited);
                }
            }
            st["liveWindow"] = json!(enabled);
            st["updatedAt"] = json!(state::now_ms());
            state::write_wallpaper_state(&st);

            let result = if !enabled {
                host.close_live();
                json!({
                    "ok": true,
                    "attached": false,
                    "message": "Live desktop window closed.",
                })
            } else if !st.get("config").map(|v| v.is_object()).unwrap_or(false) {
                json!({
                    "ok": false,
                    "attached": false,
                    "message": "Apply a wallpaper first before enabling the live desktop window.",
                })
            } else {
                let live_payload = LivePayload {
                    config: st
                        .get("config")
                        .cloned()
                        .filter(|v| v.is_object())
                        .unwrap_or(Value::Null),
                    bg: st.get("bgImageDataUrl").cloned().unwrap_or(Value::Null),
                    image_name: st
                        .get("imageName")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                };
                if host.ensure_live(elwt, &live_payload) {
                    json!({
                        "ok": true,
                        "attached": true,
                        "message": "Live desktop window enabled behind your desktop icons on the primary display.",
                    })
                } else {
                    json!({
                        "ok": false,
                        "attached": false,
                        "message": "Windows did not allow embedding the live layer (WorkerW unavailable). The static wallpaper stays active.",
                    })
                }
            };
            respond(host, source, &id, &result);
        }
        "getWidgets" => {
            let payload = widgets_payload(host);
            respond(host, source, &id, &payload);
        }
        "openWidget" => {
            let raw = args.first().and_then(|v| v.as_str()).unwrap_or("clock");
            let kind = match raw {
                "clock" => Some("clock"),
                "calendar" => Some("calendar"),
                _ => None,
            };
            let payload = match kind {
                Some(k) => {
                    let opts = args.get(1).filter(|v| v.is_object());
                    host.open_widget(elwt, k, opts)
                }
                None => json!({ "ok": false, "message": "Unknown widget kind. Use clock or calendar." }),
            };
            respond(host, source, &id, &payload);
        }
        "closeWidget" => {
            let raw = args.first().and_then(|v| v.as_str()).unwrap_or("");
            let payload = match raw {
                "clock" | "calendar" => host.close_widget(raw),
                _ => json!({ "ok": false, "message": "Unknown widget kind." }),
            };
            respond(host, source, &id, &payload);
        }
        "updateWidget" => {
            let raw = args.first().and_then(|v| v.as_str()).unwrap_or("");
            let patch = args.get(1).cloned().unwrap_or_else(|| json!({}));
            let payload = match raw {
                "clock" | "calendar" => host.update_widget(raw, &patch),
                _ => json!({ "ok": false, "message": "Unknown widget kind." }),
            };
            respond(host, source, &id, &payload);
        }
        "syncWidgetData" => {
            let data = args
                .first()
                .cloned()
                .filter(|v| v.is_object())
                .unwrap_or_else(|| json!({}));
            let mut file = state::read_widgets_state();
            if !file.is_object() {
                file = json!({});
            }
            file["data"] = data.clone();
            file["updatedAt"] = json!(state::now_ms());
            let saved = state::write_widgets_state(&file);
            broadcast_widget_data(host, &data);
            let payload = json!({
                "ok": saved,
                "synced": host.widgets.len(),
                "updatedAt": state::now_ms(),
                "message": if saved {
                    format!("Widget data synced ({} desktop widget{} open).", host.widgets.len(), if host.widgets.len() == 1 { "" } else { "s" })
                } else {
                    "Widget data could not be saved to disk.".to_string()
                },
            });
            respond(host, source, &id, &payload);
        }
        "getWidgetData" => {
            let payload = current_widget_data();
            respond(host, source, &id, &payload);
        }
        "widgetReady" => {
            let raw = args
                .first()
                .and_then(|v| v.as_str())
                .or_else(|| source.widget_kind())
                .unwrap_or("");
            if let Some(w) = host.widgets.iter_mut().find(|w| w.kind == raw) {
                w.ready = true;
            }
            respond(host, source, &id, &json!({ "ok": true }));
        }
        "widgetDrag" => {
            let raw = args
                .first()
                .and_then(|v| v.as_str())
                .or_else(|| source.widget_kind())
                .unwrap_or("clock");
            let payload = host.drag_widget(raw);
            respond(host, source, &id, &payload);
        }
        "widgetResize" => {
            let raw = args
                .first()
                .and_then(|v| v.as_str())
                .or_else(|| source.widget_kind())
                .unwrap_or("clock");
            let phase = args.get(1).and_then(|v| v.as_str()).unwrap_or("move");
            let dx = args.get(2).and_then(|v| v.as_f64()).unwrap_or(0.0);
            let dy = args.get(3).and_then(|v| v.as_f64()).unwrap_or(0.0);
            let payload = host.widget_resize(raw, phase, dx, dy);
            respond(host, source, &id, &payload);
        }
        "openMainView" => {
            let view = args
                .first()
                .and_then(|v| v.as_str())
                .or_else(|| source.widget_kind())
                .unwrap_or("clock")
                .to_string();
            let payload = host.focus_main_for_view(&view);
            respond(host, source, &id, &payload);
        }
        "optimizeVideo" => {
            let payload = arg_at(&args, 0);
            let proxy = host.proxy.clone();
            thread::spawn(move || {
                let payload = optimizer::optimize_video(&payload);
                let _ = proxy.send_event(UserEvent::Respond {
                    source,
                    id,
                    payload,
                });
            });
        }
        "openTarget" => {
            let target = args
                .first()
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let payload = win32::open_target(&target);
            respond(host, source, &id, &payload);
        }
        "setHotkeys" => {
            let enabled = args.first().and_then(|v| v.as_bool()).unwrap_or(true);
            let (ok, message) = host.hotkeys.set_enabled(enabled, host.proxy.clone());
            let payload = json!({
                "ok": ok,
                "enabled": host.hotkeys.is_enabled(),
                "message": message,
            });
            respond(host, source, &id, &payload);
        }
        "savePng" => {
            let data = args
                .first()
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let filename = args
                .get(1)
                .and_then(|v| v.as_str())
                .unwrap_or("split-wallpaper.png")
                .to_string();
            let proxy = host.proxy.clone();
            thread::spawn(move || {
                let payload = match util::b64_decode(&data) {
                    Some(bytes) => win32::save_snapshot_png(&bytes, &filename),
                    None => json!({
                        "ok": false,
                        "message": "The PNG snapshot data could not be decoded.",
                    }),
                };
                let _ = proxy.send_event(UserEvent::Respond {
                    source,
                    id,
                    payload,
                });
            });
        }
        "setLoginItem" => {
            let enabled = args.first().and_then(|v| v.as_bool()).unwrap_or(false);
            let (ok, on, message) = win32::set_login_item(enabled);
            let payload = json!({
                "ok": ok,
                "enabled": on,
                "message": message,
            });
            respond(host, source, &id, &payload);
        }
        "toggleWifi" => {
            let proxy = host.proxy.clone();
            thread::spawn(move || {
                let payload = optimizer::toggle_wifi();
                let _ = proxy.send_event(UserEvent::Respond {
                    source,
                    id,
                    payload,
                });
            });
        }
        "toggleMic" => {
            let proxy = host.proxy.clone();
            thread::spawn(move || {
                let payload = win32::toggle_mic();
                let _ = proxy.send_event(UserEvent::Respond {
                    source,
                    id,
                    payload,
                });
            });
        }
        "sleep" => {
            let proxy = host.proxy.clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(160));
                let payload = win32::power_action("sleep");
                let _ = proxy.send_event(UserEvent::Respond {
                    source,
                    id,
                    payload,
                });
            });
        }
        "lockWorkstation" => {
            let proxy = host.proxy.clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(120));
                let payload = win32::power_action("lock");
                let _ = proxy.send_event(UserEvent::Respond {
                    source,
                    id,
                    payload,
                });
            });
        }
        other => {
            let payload = json!({
                "ok": false,
                "message": format!("Unknown desktop method: {}", other),
            });
            respond(host, source, &id, &payload);
        }
    }
}

fn shutdown(host: &mut Host) {
    if host.closing {
        return;
    }
    host.closing = true;
    if host.shown {
        capture_bounds(host);
        persist_window_state(host);
    }
    host.close_live();
    // Widgets left open are restored on the next launch, so keep their "open"
    // flag while capturing the latest position/size before dropping them.
    host.capture_widget_bounds();
    host.persist_widgets();
    host.widgets.clear();
    host.hotkeys.stop();
}

fn selftest_script() -> Option<String> {
    let out = std::env::var("SPLIT_SELFTEST_OUT").ok()?;
    if out.trim().is_empty() {
        return None;
    }
    let quoted = serde_json::to_string(&out).unwrap_or_else(|_| "\"\"".to_string());
    Some(include_str!("selftest.js").replace("__SPLIT_OUT__", &quoted))
}

fn handle_selftest(args: &[Value]) -> bool {
    let out = std::env::var("SPLIT_SELFTEST_OUT").ok();
    if let (Some(path), Some(result)) = (out, args.first()) {
        if !path.trim().is_empty() {
            let _ = std::fs::write(PathBuf::from(path), serde_json::to_string_pretty(result).unwrap_or_default());
            return true;
        }
    }
    false
}

fn main() {
    let _singleton = match win32::acquire_single_instance() {
        Some(handle) => handle,
        None => return,
    };
    state::ensure_data_dirs();

    let mut builder = EventLoopBuilder::<UserEvent>::with_user_event();
    let event_loop = builder.build();
    let proxy = event_loop.create_proxy();

    let saved = state::read_window_state();
    let displays = win32::enumerate_displays();
    let saved_w = saved
        .get("width")
        .and_then(|v| v.as_u64())
        .unwrap_or(1040)
        .clamp(720, 10000) as f64;
    let saved_h = saved
        .get("height")
        .and_then(|v| v.as_u64())
        .unwrap_or(960)
        .clamp(640, 10000) as f64;
    let saved_max = saved
        .get("maximized")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let saved_pos = match (
        saved.get("x").and_then(|v| v.as_i64()),
        saved.get("y").and_then(|v| v.as_i64()),
    ) {
        (Some(x), Some(y)) if position_on_screen(x as i32, y as i32, &displays) => {
            Some((x as i32, y as i32))
        }
        _ => None,
    };

    let icon = load_icon();
    let mut window_builder = WindowBuilder::new()
        .with_title("SPLIT — Flip Clock")
        .with_inner_size(LogicalSize::new(saved_w, saved_h))
        .with_min_inner_size(LogicalSize::new(720.0, 640.0))
        .with_visible(false)
        .with_window_icon(icon)
        .with_maximized(saved_max);
    if let Some((x, y)) = saved_pos {
        window_builder = window_builder.with_position(PhysicalPosition::new(x, y));
    }
    let window = match window_builder.build(&event_loop) {
        Ok(w) => w,
        Err(e) => {
            fatal_dialog(&format!(
                "SPLIT Flip Clock could not create its main window: {}",
                e
            ));
            return;
        }
    };

    let mut main_context = WebContext::new(Some(state::webview_dir()));
    let proxy_ipc = proxy.clone();
    let devtools = std::env::var("SPLIT_DEVTOOLS")
        .map(|v| v == "1")
        .unwrap_or(false);
    let init_script = match selftest_script() {
        Some(extra) => format!("{}\n{}", include_str!("bridge.js"), extra),
        None => include_str!("bridge.js").to_string(),
    };

    let webview_builder = WebViewBuilder::new_with_web_context(&mut main_context)
        .with_custom_protocol("split".to_string(), |_id, req| assets::serve(&req))
        .with_url("http://split.localhost/index.html")
        .with_initialization_script(init_script)
        .with_ipc_handler(move |req: wry::http::Request<String>| {
            if let Some(msg) = parse_ipc(req.body()) {
                let _ = proxy_ipc.send_event(UserEvent::Call {
                    source: WebSource::Main,
                    id: msg.id,
                    method: msg.method,
                    args: msg.args,
                });
            }
        })
        .with_navigation_handler(|url| {
            if assets::navigation_allowed(&url) {
                true
            } else {
                if (url.starts_with("http://") || url.starts_with("https://"))
                    && !url.starts_with("http://split.localhost")
                {
                    let _ = win32::shell_open(&url, None);
                }
                false
            }
        })
        .with_new_window_req_handler(|url, _features| {
            if (url.starts_with("http://") || url.starts_with("https://"))
                && !url.starts_with("http://split.localhost")
            {
                let _ = win32::shell_open(&url, None);
            }
            NewWindowResponse::Deny
        })
        .with_background_color((5, 13, 20, 255))
        .with_autoplay(true)
        .with_clipboard(true)
        .with_devtools(devtools);

    let webview = match webview_builder.build(&window) {
        Ok(w) => w,
        Err(e) => {
            fatal_dialog(&format!(
                "SPLIT Flip Clock needs the Microsoft Edge WebView2 Runtime, which could not be started:\n\n{}\n\nInstall WebView2 from Microsoft and launch the app again.",
                e
            ));
            return;
        }
    };

    let initial_bounds = {
        let pos = window
            .outer_position()
            .map(|p| (p.x, p.y))
            .unwrap_or((0, 0));
        let size = window.inner_size();
        (pos.0, pos.1, size.width.max(720), size.height.max(640))
    };

    let telemetry = telemetry::Telemetry::start();

    let mut hotkeys = win32::HotkeyManager::new();
    let initial_state = state::read_wallpaper_state();
    let hotkeys_on = initial_state
        .get("config")
        .and_then(|c| c.get("hotkeys"))
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    if hotkeys_on {
        let _ = hotkeys.set_enabled(true, proxy.clone());
    }

    let mut host = Host {
        proxy: proxy.clone(),
        telemetry,
        main_webview: webview,
        _main_context: main_context,
        main_window: window,
        live: None,
        widgets: Vec::new(),
        hotkeys,
        shown: false,
        restored_widgets: false,
        last_bounds: initial_bounds,
        closing: false,
    };

    let show_proxy = proxy.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(450));
        let _ = show_proxy.send_event(UserEvent::ShowMain);
    });

    let main_window_id = host.main_window.id();

    event_loop.run(move |event, elwt, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(user_event) => match user_event {
                UserEvent::Call {
                    source,
                    id,
                    method,
                    args,
                } => {
                    if method == "__selftest" {
                        let _ = handle_selftest(&args);
                    } else {
                        handle_call(&mut host, elwt, source, id, method, args);
                    }
                }
                UserEvent::Respond {
                    source,
                    id,
                    payload,
                } => {
                    respond(&host, source, &id, &payload);
                }
                UserEvent::FinishApply {
                    source,
                    id,
                    ok,
                    message,
                    want_live,
                    hotkeys,
                } => {
                    if let Some(want) = hotkeys {
                        if want != host.hotkeys.is_enabled() {
                            let _ = host.hotkeys.set_enabled(want, host.proxy.clone());
                        }
                    }
                    let mut live_attached = false;
                    let mut final_message = message;
                    if ok && want_live {
                        let payload = current_live_payload();
                        if host.ensure_live(elwt, &payload) {
                            live_attached = true;
                            final_message = "Desktop wallpaper applied. Live desktop layer is running behind your desktop icons on the primary display.".to_string();
                        } else {
                            final_message = "Desktop wallpaper applied. Windows blocked the live desktop layer on this build, so the rendered wallpaper remains active.".to_string();
                        }
                    } else if ok {
                        host.close_live();
                    }
                    let payload = json!({
                        "ok": ok,
                        "live": live_attached,
                        "message": final_message,
                    });
                    respond(&host, source, &id, &payload);
                }
                UserEvent::Hotkey(cmd) => {
                    emit_event(&host, "hotkey", &json!(cmd));
                }
                UserEvent::ShowMain => {
                    if !host.shown {
                        host.main_window.set_visible(true);
                        let _ = host.main_webview.focus();
                        host.shown = true;
                        if !host.main_window.is_maximized() {
                            capture_bounds(&mut host);
                        }
                        if !host.restored_widgets {
                            host.restored_widgets = true;
                            let file = state::read_widgets_state();
                            let displays = win32::enumerate_displays();
                            for kind in WIDGET_KINDS {
                                let (open, ..) = widget_cfg(&file, kind, &displays);
                                if open {
                                    let _ = host.open_widget(elwt, kind, None);
                                }
                            }
                        }
                    }
                }
            },
            Event::WindowEvent {
                window_id, event, ..
            } => {
                let is_main = window_id == main_window_id;
                let is_live = host
                    .live
                    .as_ref()
                    .map(|l| l.window.id() == window_id)
                    .unwrap_or(false);
                let is_widget = host
                    .widgets
                    .iter()
                    .any(|w| w.window.id() == window_id);
                match event {
                    WindowEvent::CloseRequested => {
                        if is_main {
                            shutdown(&mut host);
                            *control_flow = ControlFlow::ExitWithCode(0);
                        } else if is_live {
                            host.close_live();
                        } else if is_widget {
                            host.close_widget_window(window_id);
                        }
                    }
                    WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                        if is_main && host.shown && !host.closing {
                            if !host.main_window.is_maximized() {
                                capture_bounds(&mut host);
                                persist_window_state(&host);
                            }
                        } else if is_widget && !host.closing {
                            if host.note_widget_bounds(window_id) {
                                host.persist_widgets();
                            }
                        }
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    });
}
