//! Static desktop wallpaper application + previous-wallpaper capture/restore.
//!
//! Uses `IDesktopWallpaper` for per-monitor / duplicate / span layouts and
//! falls back to `SystemParametersInfoW` + desktop registry style values when
//! the COM interface is unavailable.

use std::ffi::c_void;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

use windows::core::PCWSTR;
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL, COINIT_APARTMENTTHREADED};
use windows::Win32::UI::Shell::{
    DesktopWallpaper, IDesktopWallpaper, DESKTOP_WALLPAPER_POSITION, DWPOS_CENTER, DWPOS_FILL,
    DWPOS_FIT, DWPOS_SPAN, DWPOS_STRETCH, DWPOS_TILE,
};

use crate::state;
use crate::util::{decode_data_url, to_wide, DataUrl};
use crate::win32;

const MAX_IMAGE_BYTES: usize = 40 * 1024 * 1024;

pub struct ApplyOutcome {
    pub ok: bool,
    pub message: String,
    pub want_live: bool,
}

struct ComGuard {
    initialized: bool,
}

impl ComGuard {
    fn new() -> Self {
        let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        Self {
            initialized: hr.0 >= 0,
        }
    }
}

impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.initialized {
            unsafe { CoUninitialize() };
        }
    }
}

fn com_wallpaper() -> Option<IDesktopWallpaper> {
    unsafe { CoCreateInstance::<_, IDesktopWallpaper>(&DesktopWallpaper, None, CLSCTX_ALL).ok() }
}

unsafe fn take_pwstr(pw: windows::core::PWSTR) -> String {
    if pw.0.is_null() {
        return String::new();
    }
    let text = pw.to_string().unwrap_or_default();
    CoTaskMemFree(Some(pw.0 as *const c_void));
    text
}

// ───────────────────────── Image helpers ─────────────────────────

fn sniff_ext(mime: &str, bytes: &[u8]) -> &'static str {
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        "jpg"
    } else if bytes.len() >= 8 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        "png"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "webp"
    } else if bytes.len() >= 2 && &bytes[0..2] == b"BM" {
        "bmp"
    } else {
        match mime {
            "image/png" => "png",
            "image/webp" => "webp",
            "image/bmp" => "bmp",
            _ => "jpg",
        }
    }
}

fn decode_image(url: &str) -> Option<DataUrl> {
    let d = decode_data_url(url, MAX_IMAGE_BYTES)?;
    if !d.mime.starts_with("image/") {
        return None;
    }
    Some(d)
}

/// Write image bytes into the wallpaper folder, converting unsupported formats
/// (WebP/BMP) into JPEG through the image crate when needed.
fn write_image_file(data: &DataUrl, dir: &Path, stem: &str) -> Option<PathBuf> {
    let ext = sniff_ext(&data.mime, &data.bytes);
    if ext == "webp" || ext == "bmp" {
        if let Ok(img) = image::load_from_memory(&data.bytes) {
            let path = dir.join(format!("{}.jpg", stem));
            if img.save_with_format(&path, image::ImageFormat::Jpeg).is_ok() {
                return Some(path);
            }
        }
        return None;
    }
    let path = dir.join(format!("{}.{}", stem, ext));
    fs::write(&path, &data.bytes).ok()?;
    Some(path)
}

fn plain(path: &Path) -> String {
    win32::plain_path(path)
}

// ───────────────────────── Registry style mapping ─────────────────────────

fn style_from_registry(style: &str, tile: &str) -> (u32, u32) {
    if tile == "1" {
        return (0, 1);
    }
    match style {
        "10" => (10, 0),
        "6" => (6, 0),
        "2" => (2, 0),
        "22" => (22, 0),
        "1" => (0, 1),
        _ => (0, 0),
    }
}

fn position_from_registry(style: &str, tile: &str) -> DESKTOP_WALLPAPER_POSITION {
    if tile == "1" {
        DWPOS_TILE
    } else {
        match style {
            "10" => DWPOS_FILL,
            "6" => DWPOS_FIT,
            "2" => DWPOS_STRETCH,
            "22" => DWPOS_SPAN,
            _ => DWPOS_CENTER,
        }
    }
}

fn style_for_position(pos: i32) -> (u32, u32) {
    match pos {
        1 => (0, 1),   // tile
        2 => (2, 0),   // stretch
        3 => (6, 0),   // fit
        4 => (10, 0),  // fill
        5 => (22, 0),  // span
        _ => (0, 0),   // center
    }
}

/// Apply an image through SystemParametersInfoW with BMP conversion fallback.
fn apply_spi_with_fallback(image_path: &Path, style: u32, tile: u32) -> bool {
    if win32::set_wallpaper_spi(image_path, style, tile) {
        return true;
    }
    let bmp_path = image_path.with_extension("bmp");
    if let Ok(img) = image::open(image_path) {
        if img.save_with_format(&bmp_path, image::ImageFormat::Bmp).is_ok() {
            if win32::set_wallpaper_spi(&bmp_path, style, tile) {
                return true;
            }
        }
    }
    false
}

// ───────────────────────── Previous wallpaper capture ─────────────────────────

fn capture_previous(desktop: Option<&IDesktopWallpaper>) -> Value {
    let (wallpaper, style, tile) = win32::read_desktop_registry();
    let (reg_style, reg_tile) = style_from_registry(&style, &tile);
    let mut prev = Map::new();
    prev.insert("wallpaper".into(), json!(wallpaper));
    prev.insert("style".into(), json!(style));
    prev.insert("tile".into(), json!(tile));
    prev.insert("capturedAt".into(), json!(state::now_ms()));
    prev.insert("monitors".into(), json!([]));

    if let Some(w) = desktop {
        unsafe {
            if let Ok(pos) = w.GetPosition() {
                prev.insert("position".into(), json!(pos.0));
            } else {
                prev.insert("position".into(), json!(position_from_registry(&style, &tile).0));
            }
            let mut monitors: Vec<Value> = Vec::new();
            if let Ok(count) = w.GetMonitorDevicePathCount() {
                for i in 0..count {
                    if let Ok(id_pw) = w.GetMonitorDevicePathAt(i) {
                        let id = take_pwstr(id_pw);
                        if id.is_empty() {
                            continue;
                        }
                        let wide = to_wide(&id);
                        let path = match w.GetWallpaper(PCWSTR(wide.as_ptr())) {
                            Ok(pw) => take_pwstr(pw),
                            Err(_) => String::new(),
                        };
                        let rect = match w.GetMonitorRECT(PCWSTR(wide.as_ptr())) {
                            Ok(r) => json!({
                                "left": r.left,
                                "top": r.top,
                                "right": r.right,
                                "bottom": r.bottom,
                            }),
                            Err(_) => Value::Null,
                        };
                        monitors.push(json!({
                            "id": id,
                            "path": path,
                            "rect": rect,
                        }));
                    }
                }
            }
            prev.insert("monitors".into(), json!(monitors));
        }
    } else {
        prev.insert("position".into(), json!(position_from_registry(&style, &tile).0));
    }
    let _ = (reg_style, reg_tile);
    Value::Object(prev)
}

fn position_i32(prev: &Value) -> Option<i32> {
    prev.get("position").and_then(|v| v.as_i64()).map(|n| n as i32)
}

// ───────────────────────── COM apply helpers ─────────────────────────

struct ComMonitor {
    id: String,
    rect: (i32, i32, i32, i32),
}

fn com_monitors(w: &IDesktopWallpaper) -> Vec<ComMonitor> {
    let mut out = Vec::new();
    unsafe {
        let Ok(count) = w.GetMonitorDevicePathCount() else {
            return out;
        };
        for i in 0..count {
            let Ok(id_pw) = w.GetMonitorDevicePathAt(i) else {
                continue;
            };
            let id = take_pwstr(id_pw);
            if id.is_empty() {
                continue;
            }
            let wide = to_wide(&id);
            let rect = match w.GetMonitorRECT(PCWSTR(wide.as_ptr())) {
                Ok(r) => (r.left, r.top, r.right - r.left, r.bottom - r.top),
                Err(_) => (0, 0, 0, 0),
            };
            out.push(ComMonitor { id, rect });
        }
    }
    out
}

fn set_com_wallpaper(w: &IDesktopWallpaper, monitor: Option<&str>, path: &Path) -> bool {
    let path_str = plain(path);
    if path_str.is_empty() {
        return false;
    }
    let wide_path = to_wide(&path_str);
    unsafe {
        match monitor {
            Some(id) => {
                let wide_id = to_wide(id);
                let pid = PCWSTR(wide_id.as_ptr());
                w.SetWallpaper(Some(&pid), PCWSTR(wide_path.as_ptr())).is_ok()
            }
            None => w
                .SetWallpaper(None::<&PCWSTR>, PCWSTR(wide_path.as_ptr()))
                .is_ok(),
        }
    }
}

// ───────────────────────── Public apply API ─────────────────────────

fn write_state_with_common(
    state: &mut Value,
    config: &Value,
    bg: Option<&str>,
    image_name: &str,
    want_live: bool,
) {
    if !state.is_object() {
        *state = json!({});
    }
    state["config"] = config.clone();
    state["bgImageDataUrl"] = match bg {
        Some(b) => json!(b),
        None => Value::Null,
    };
    state["imageName"] = json!(image_name);
    state["liveWindow"] = json!(want_live);
    state["updatedAt"] = json!(state::now_ms());
}

fn ensure_previous(state: &mut Value, desktop: Option<&IDesktopWallpaper>) {
    let has_prev = state
        .get("previous")
        .map(|v| v.is_object())
        .unwrap_or(false);
    if !has_prev {
        let prev = capture_previous(desktop);
        if !state.is_object() {
            *state = json!({});
        }
        state["previous"] = prev;
    }
}

pub fn apply_single(payload: &Value) -> ApplyOutcome {
    let config = payload.get("config").cloned().unwrap_or(Value::Null);
    let want_live = payload
        .get("liveWindow")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if !config.is_object() {
        return ApplyOutcome {
            ok: false,
            message: "Wallpaper configuration was missing.".to_string(),
            want_live: false,
        };
    }
    let bg = payload
        .get("bgImageDataUrl")
        .and_then(|v| v.as_str())
        .filter(|s| s.starts_with("data:image/"));
    let image_name: String = payload
        .get("imageName")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .chars()
        .take(120)
        .collect();

    let image_url = payload
        .get("imageDataUrl")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let Some(image) = decode_image(image_url) else {
        return ApplyOutcome {
            ok: false,
            message: "The rendered wallpaper image could not be processed.".to_string(),
            want_live: false,
        };
    };

    let dir = state::wallpaper_dir();
    let _ = fs::create_dir_all(&dir);
    let Some(path) = write_image_file(&image, &dir, "wallpaper") else {
        return ApplyOutcome {
            ok: false,
            message: "The rendered wallpaper image could not be saved.".to_string(),
            want_live: false,
        };
    };

    let _com = ComGuard::new();
    let desktop = com_wallpaper();
    let mut state = state::read_wallpaper_state();
    ensure_previous(&mut state, desktop.as_ref());
    write_state_with_common(&mut state, &config, bg, &image_name, want_live);

    let applied = apply_spi_with_fallback(&path, 10, 0);
    if applied {
        state["applied"] = json!({
            "mode": "single",
            "position": DWPOS_FILL.0,
            "path": plain(&path),
            "at": state::now_ms(),
        });
        state::write_wallpaper_state(&state);
        ApplyOutcome {
            ok: true,
            message: "Desktop wallpaper applied.".to_string(),
            want_live,
        }
    } else {
        state["liveWindow"] = json!(false);
        state::write_wallpaper_state(&state);
        ApplyOutcome {
            ok: false,
            message: "Windows did not accept the wallpaper update (SystemParametersInfo failed).".to_string(),
            want_live: false,
        }
    }
}

pub fn apply_multi(payload: &Value) -> ApplyOutcome {
    let config = payload.get("config").cloned().unwrap_or(Value::Null);
    let want_live = payload
        .get("liveWindow")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if !config.is_object() {
        return ApplyOutcome {
            ok: false,
            message: "Wallpaper configuration was missing.".to_string(),
            want_live: false,
        };
    }
    let bg = payload
        .get("bgImageDataUrl")
        .and_then(|v| v.as_str())
        .filter(|s| s.starts_with("data:image/"));
    let image_name: String = payload
        .get("imageName")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .chars()
        .take(120)
        .collect();
    let mode = payload
        .get("mode")
        .and_then(|v| v.as_str())
        .unwrap_or("per-monitor")
        .to_string();
    let displays: Vec<Value> = payload
        .get("displays")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let images: Vec<Value> = payload
        .get("images")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let fallback_url = payload
        .get("imageDataUrl")
        .and_then(|v| v.as_str())
        .unwrap_or("");

    let dir = state::wallpaper_dir();
    let _ = fs::create_dir_all(&dir);

    // Decode + store the files required for the chosen mode.
    let mut saved: Vec<(u32, PathBuf)> = Vec::new(); // (display index, path)
    let mut primary_path: Option<PathBuf> = None;
    let mut span_path: Option<PathBuf> = None;

    if mode == "span" {
        let url = images
            .first()
            .and_then(|im| im.get("imageDataUrl"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(fallback_url);
        let Some(img) = decode_image(url) else {
            return ApplyOutcome {
                ok: false,
                message: "The rendered wallpaper image could not be processed.".to_string(),
                want_live: false,
            };
        };
        let Some(path) = write_image_file(&img, &dir, "wallpaper-span") else {
            return ApplyOutcome {
                ok: false,
                message: "The rendered wallpaper image could not be saved.".to_string(),
                want_live: false,
            };
        };
        span_path = Some(path.clone());
        primary_path = Some(path);
    } else if mode == "duplicate" {
        let url = images
            .first()
            .and_then(|im| im.get("imageDataUrl"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(fallback_url);
        let Some(img) = decode_image(url) else {
            return ApplyOutcome {
                ok: false,
                message: "The rendered wallpaper image could not be processed.".to_string(),
                want_live: false,
            };
        };
        let Some(path) = write_image_file(&img, &dir, "wallpaper") else {
            return ApplyOutcome {
                ok: false,
                message: "The rendered wallpaper image could not be saved.".to_string(),
                want_live: false,
            };
        };
        primary_path = Some(path);
    } else {
        // Per-monitor: one rendered JPEG per display.
        if images.is_empty() {
            if let Some(img) = decode_image(fallback_url) {
                if let Some(path) = write_image_file(&img, &dir, "wallpaper") {
                    primary_path = Some(path);
                }
            }
        } else {
            for (pos, im) in images.iter().enumerate() {
                let idx = im
                    .get("index")
                    .and_then(|v| v.as_u64())
                    .map(|n| n as u32)
                    .unwrap_or(pos as u32);
                let url = im
                    .get("imageDataUrl")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let Some(img) = decode_image(url) else {
                    return ApplyOutcome {
                        ok: false,
                        message: "One of the rendered per-monitor images could not be processed.".to_string(),
                        want_live: false,
                    };
                };
                let Some(path) = write_image_file(&img, &dir, &format!("monitor-{}", idx)) else {
                    return ApplyOutcome {
                        ok: false,
                        message: "One of the rendered per-monitor images could not be saved.".to_string(),
                        want_live: false,
                    };
                };
                let is_primary = im
                    .get("primary")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                if primary_path.is_none() {
                    primary_path = Some(path.clone());
                }
                if is_primary {
                    primary_path = Some(path.clone());
                }
                saved.push((idx, path));
            }
        }
    }

    let Some(primary_path) = primary_path.clone() else {
        return ApplyOutcome {
            ok: false,
            message: "The rendered wallpaper image could not be processed.".to_string(),
            want_live: false,
        };
    };

    let _com = ComGuard::new();
    let desktop = com_wallpaper();
    let mut state = state::read_wallpaper_state();
    ensure_previous(&mut state, desktop.as_ref());
    write_state_with_common(&mut state, &config, bg, &image_name, want_live);

    let display_count = displays.len().max(images.len()).max(1);
    let mut com_applied = false;
    let mut com_note = String::new();
    let mut applied_position = DWPOS_FILL.0;
    let mut monitors_applied: Vec<Value> = Vec::new();

    if let Some(w) = desktop.as_ref() {
        if mode == "span" {
            let path = span_path.as_ref().unwrap_or(&primary_path);
            let pos_ok = unsafe { w.SetPosition(DWPOS_SPAN).is_ok() };
            if pos_ok && set_com_wallpaper(w, None, path) {
                com_applied = true;
                applied_position = DWPOS_SPAN.0;
                monitors_applied.push(json!({ "monitor": Value::Null, "path": plain(path) }));
            } else {
                com_note = "span positioning failed".to_string();
            }
        } else {
            let coms = com_monitors(w);
            if !coms.is_empty() {
                let pos_ok = unsafe { w.SetPosition(DWPOS_FILL).is_ok() };
                if pos_ok {
                    // Sort COM monitors top-to-bottom, left-to-right for stable fallback order.
                    let mut ordered: Vec<&ComMonitor> = coms.iter().collect();
                    ordered.sort_by_key(|m| (m.rect.1, m.rect.0));
                    let mut ok_count = 0usize;
                    for (order_idx, cm) in ordered.iter().enumerate() {
                        let path = if mode == "duplicate" {
                            Some(&primary_path)
                        } else {
                            // Match this COM monitor to a renderer display by geometry,
                            // falling back to ordering.
                            let target_idx = best_display_index(cm, &displays).unwrap_or_else(|| {
                                images
                                    .get(order_idx)
                                    .and_then(|im| im.get("index"))
                                    .and_then(|v| v.as_u64())
                                    .map(|n| n as u32)
                                    .unwrap_or(order_idx as u32)
                            });
                            saved
                                .iter()
                                .find(|(idx, _)| *idx == target_idx)
                                .map(|(_, p)| p)
                                .or_else(|| saved.get(order_idx).map(|(_, p)| p))
                                .or_else(|| saved.first().map(|(_, p)| p))
                        };
                        if let Some(path) = path {
                            if set_com_wallpaper(w, Some(&cm.id), path) {
                                ok_count += 1;
                                monitors_applied.push(json!({ "monitor": cm.id, "path": plain(path) }));
                            }
                        }
                    }
                    if ok_count > 0 {
                        com_applied = true;
                        applied_position = DWPOS_FILL.0;
                        if ok_count < ordered.len() {
                            com_note = format!("{}/{} monitors accepted the update", ok_count, ordered.len());
                        }
                    } else {
                        com_note = "SetWallpaper failed for all monitors".to_string();
                    }
                } else {
                    com_note = "SetPosition failed".to_string();
                }
            } else {
                com_note = "no monitors were reported by IDesktopWallpaper".to_string();
            }
        }
    } else {
        com_note = "IDesktopWallpaper is unavailable".to_string();
    }

    let (ok, message) = if com_applied {
        let msg = if mode == "span" {
            format!(
                "Desktop wallpaper applied across {} display{} in span mode.",
                display_count,
                if display_count == 1 { "" } else { "s" }
            )
        } else if mode == "duplicate" {
            format!(
                "Desktop wallpaper applied to {} display{} in duplicate mode.",
                display_count,
                if display_count == 1 { "" } else { "s" }
            )
        } else {
            format!(
                "Desktop wallpaper applied to {} display{} with per-monitor images.",
                display_count,
                if display_count == 1 { "" } else { "s" }
            )
        };
        (true, msg)
    } else {
        // Fallback: primary image via SystemParametersInfoW.
        let (style, tile, label) = if mode == "span" {
            (22u32, 0u32, "span")
        } else {
            (10u32, 0u32, "Fill")
        };
        let fallback_path = if mode == "span" {
            span_path.as_ref().unwrap_or(&primary_path)
        } else {
            &primary_path
        };
        if apply_spi_with_fallback(fallback_path, style, tile) {
            applied_position = if mode == "span" { DWPOS_SPAN.0 } else { DWPOS_FILL.0 };
            monitors_applied.push(json!({ "monitor": Value::Null, "path": plain(fallback_path) }));
            let reason = if com_note.is_empty() {
                "the multi-display interface was unavailable".to_string()
            } else {
                com_note.clone()
            };
            (
                true,
                format!(
                    "Desktop wallpaper applied to the primary display in {} mode. Multi-display assignment fell back because {}.",
                    label, reason
                ),
            )
        } else {
            (
                false,
                "Windows did not accept the wallpaper update (SystemParametersInfo failed).".to_string(),
            )
        }
    };

    if ok {
        state["applied"] = json!({
            "mode": mode,
            "position": applied_position,
            "monitors": monitors_applied,
            "at": state::now_ms(),
        });
        state::write_wallpaper_state(&state);
        ApplyOutcome {
            ok: true,
            message,
            want_live,
        }
    } else {
        state["liveWindow"] = json!(false);
        state::write_wallpaper_state(&state);
        ApplyOutcome {
            ok: false,
            message,
            want_live: false,
        }
    }
}

fn best_display_index(cm: &ComMonitor, displays: &[Value]) -> Option<u32> {
    if displays.is_empty() || cm.rect.2 == 0 || cm.rect.3 == 0 {
        return None;
    }
    let mut best: Option<(i64, u32)> = None;
    for (i, d) in displays.iter().enumerate() {
        let x = d.get("x").and_then(|v| v.as_i64());
        let y = d.get("y").and_then(|v| v.as_i64());
        let w = d.get("width").and_then(|v| v.as_i64()).unwrap_or(0);
        let h = d.get("height").and_then(|v| v.as_i64()).unwrap_or(0);
        let idx = d
            .get("index")
            .and_then(|v| v.as_u64())
            .map(|n| n as u32)
            .unwrap_or(i as u32);
        let score = match (x, y) {
            (Some(x), Some(y)) => {
                (x - cm.rect.0 as i64).abs()
                    + (y - cm.rect.1 as i64).abs()
                    + (w - cm.rect.2 as i64).abs()
                    + (h - cm.rect.3 as i64).abs()
            }
            _ => (w - cm.rect.2 as i64).abs() + (h - cm.rect.3 as i64).abs(),
        };
        if best.map(|(s, _)| score < s).unwrap_or(true) {
            best = Some((score, idx));
        }
    }
    best.map(|(_, idx)| idx)
}

// ───────────────────────── Restore previous wallpaper ─────────────────────────

pub fn restore() -> Value {
    let mut state = state::read_wallpaper_state();
    let prev = state.get("previous").cloned().unwrap_or(Value::Null);
    if !prev.is_object() {
        return json!({
            "ok": false,
            "message": "No previous wallpaper was recorded to restore.",
        });
    }

    let _com = ComGuard::new();
    let desktop = com_wallpaper();
    let prev_wallpaper = prev
        .get("wallpaper")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let style_str = prev
        .get("style")
        .and_then(|v| v.as_str())
        .unwrap_or("10")
        .to_string();
    let tile_str = prev
        .get("tile")
        .and_then(|v| v.as_str())
        .unwrap_or("0")
        .to_string();
    let (reg_style, reg_tile) = style_from_registry(&style_str, &tile_str);
    let prev_pos = position_i32(&prev);

    let mut restored = false;

    // 1) Preferred: restore through IDesktopWallpaper (positions + per-monitor paths).
    if let Some(w) = desktop.as_ref() {
        let monitors: Vec<(String, String)> = prev
            .get("monitors")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|m| {
                        let id = m.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        let path = m.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        if id.is_empty() || path.is_empty() || !Path::new(&path).exists() {
                            None
                        } else {
                            Some((id, path))
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();

        if !monitors.is_empty() {
            let pos = prev_pos
                .map(DESKTOP_WALLPAPER_POSITION)
                .unwrap_or(DWPOS_FILL);
            let _ = unsafe { w.SetPosition(pos) };
            let mut any = false;
            for (id, path) in &monitors {
                let wide_id = to_wide(id);
                let wide_path = to_wide(path);
                unsafe {
                    let pid = PCWSTR(wide_id.as_ptr());
                    if w.SetWallpaper(Some(&pid), PCWSTR(wide_path.as_ptr())).is_ok() {
                        any = true;
                    }
                }
            }
            restored = any;
        } else if !prev_wallpaper.is_empty() && Path::new(&prev_wallpaper).exists() {
            let pos = prev_pos
                .map(DESKTOP_WALLPAPER_POSITION)
                .unwrap_or_else(|| position_from_registry(&style_str, &tile_str));
            let _ = unsafe { w.SetPosition(pos) };
            restored = set_com_wallpaper(w, None, Path::new(&prev_wallpaper));
        }
    }

    // 2) Fallback: registry style + SystemParametersInfoW with the original file.
    if !restored {
        let candidate = if !prev_wallpaper.is_empty() && Path::new(&prev_wallpaper).exists() {
            Some(prev_wallpaper.clone())
        } else {
            prev.get("monitors")
                .and_then(|v| v.as_array())
                .and_then(|arr| {
                    arr.iter().find_map(|m| {
                        let p = m.get("path").and_then(|v| v.as_str()).unwrap_or("");
                        if !p.is_empty() && Path::new(p).exists() {
                            Some(p.to_string())
                        } else {
                            None
                        }
                    })
                })
        };
        if let Some(candidate) = candidate {
            restored = win32::set_wallpaper_spi(Path::new(&candidate), reg_style, reg_tile);
        }
    }

    if restored {
        if let Some(obj) = state.as_object_mut() {
            obj.remove("previous");
            obj.remove("applied");
            obj.insert("liveWindow".to_string(), json!(false));
            obj.insert("updatedAt".to_string(), json!(state::now_ms()));
        }
        state::write_wallpaper_state(&state);
        json!({
            "ok": true,
            "message": "Previous desktop wallpaper restored.",
        })
    } else {
        json!({
            "ok": false,
            "message": "The previous wallpaper could not be restored automatically. Your saved theme references may no longer exist.",
        })
    }
}

// Keep DWPOS_* imports referenced even if some branches change.
#[allow(dead_code)]
fn _position_constants() -> [DESKTOP_WALLPAPER_POSITION; 5] {
    [DWPOS_CENTER, DWPOS_FILL, DWPOS_FIT, DWPOS_SPAN, DWPOS_STRETCH]
}
