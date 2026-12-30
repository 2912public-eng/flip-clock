//! Small JSON state helpers stored under `%APPDATA%\SPLIT Flip Clock`.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn data_dir() -> PathBuf {
    if let Ok(appdata) = std::env::var("APPDATA") {
        if !appdata.trim().is_empty() {
            return PathBuf::from(appdata).join("SPLIT Flip Clock");
        }
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        if !profile.trim().is_empty() {
            return PathBuf::from(profile)
                .join("AppData")
                .join("Roaming")
                .join("SPLIT Flip Clock");
        }
    }
    std::env::temp_dir().join("SPLIT Flip Clock")
}

pub fn ensure_data_dirs() -> PathBuf {
    let dir = data_dir();
    let _ = fs::create_dir_all(&dir);
    let _ = fs::create_dir_all(dir.join("wallpaper"));
    let _ = fs::create_dir_all(dir.join("webview"));
    let _ = fs::create_dir_all(dir.join("webview-live"));
    let _ = fs::create_dir_all(dir.join("webview-widget-clock"));
    let _ = fs::create_dir_all(dir.join("webview-widget-calendar"));
    let _ = fs::create_dir_all(dir.join("cache"));
    dir
}

pub fn wallpaper_dir() -> PathBuf {
    data_dir().join("wallpaper")
}

pub fn wallpaper_state_path() -> PathBuf {
    wallpaper_dir().join("state.json")
}

pub fn window_state_path() -> PathBuf {
    data_dir().join("window-state.json")
}

pub fn tools_config_path() -> PathBuf {
    data_dir().join("desktop-tools.json")
}

pub fn webview_dir() -> PathBuf {
    data_dir().join("webview")
}

pub fn webview_live_dir() -> PathBuf {
    data_dir().join("webview-live")
}

pub fn widget_webview_dir(kind: &str) -> PathBuf {
    data_dir().join(format!("webview-widget-{}", kind))
}

pub fn widgets_state_path() -> PathBuf {
    data_dir().join("desktop-widgets.json")
}

pub fn read_widgets_state() -> Value {
    let v = read_json(&widgets_state_path());
    if v.is_object() {
        v
    } else {
        Value::Object(Default::default())
    }
}

pub fn write_widgets_state(v: &Value) -> bool {
    write_json(&widgets_state_path(), v)
}

pub fn cache_dir() -> PathBuf {
    data_dir().join("cache")
}

pub fn read_json(path: &Path) -> Value {
    match fs::read_to_string(path) {
        Ok(raw) => serde_json::from_str::<Value>(&raw).unwrap_or(Value::Null),
        Err(_) => Value::Null,
    }
}

pub fn write_json(path: &Path, value: &Value) -> bool {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let text = match serde_json::to_string(value) {
        Ok(t) => t,
        Err(_) => return false,
    };
    let tmp = path.with_extension(format!(
        "{}.tmp",
        path.extension().and_then(|s| s.to_str()).unwrap_or("json")
    ));
    if fs::write(&tmp, text.as_bytes()).is_err() {
        return false;
    }
    if fs::rename(&tmp, path).is_err() {
        let _ = fs::remove_file(&tmp);
        return false;
    }
    true
}

pub fn write_text(path: &Path, text: &str) -> bool {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(path, text.as_bytes()).is_ok()
}

pub fn read_window_state() -> Value {
    let v = read_json(&window_state_path());
    if v.is_object() {
        v
    } else {
        Value::Null
    }
}

pub fn save_window_state(v: &Value) {
    write_json(&window_state_path(), v);
}

pub fn read_wallpaper_state() -> Value {
    let v = read_json(&wallpaper_state_path());
    if v.is_object() {
        v
    } else {
        Value::Object(Default::default())
    }
}

pub fn write_wallpaper_state(v: &Value) -> bool {
    write_json(&wallpaper_state_path(), v)
}

pub fn write_tools_config(v: &Value) -> bool {
    write_json(&tools_config_path(), v)
}
