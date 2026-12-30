//! Win32 integrations: displays, desktop wallpaper, WorkerW live layer,
//! foreground app detection, global hotkeys, login item, shell helpers.

use std::ffi::c_void;
use std::mem::{size_of, zeroed};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::thread::{self, JoinHandle};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tao::event_loop::EventLoopProxy;
use winreg::enums::*;
use winreg::RegKey;

use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HANDLE, HWND, LPARAM, RECT,
};
use windows_sys::Win32::Graphics::Gdi::{
    EnumDisplayDevicesW, EnumDisplayMonitors, EnumDisplaySettingsW, GetMonitorInfoW, DISPLAY_DEVICEW,
    DEVMODEW, HDC, HMONITOR, MONITORINFO, MONITORINFOEXW,
};
use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SetSuspendState, SYSTEM_POWER_STATUS};
use windows_sys::Win32::System::Shutdown::LockWorkStation;
use windows_sys::Win32::System::Threading::{
    CreateMutexW, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
    PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows_sys::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT,
};
use windows_sys::Win32::UI::Shell::{ShellExecuteW, FOLDERID_Pictures, KF_FLAG_DEFAULT, SHGetKnownFolderPath};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, FindWindowExW, FindWindowW, GetForegroundWindow, GetMessageW, GetParent,
    GetWindowLongPtrW, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
    PostThreadMessageW, SendMessageTimeoutW, SetForegroundWindow, SetParent, SetWindowLongPtrW,
    SetWindowPos, ShowWindow, SystemParametersInfoW, GWL_STYLE, HWND_BOTTOM, MSG, SMTO_ABORTIFHUNG,
    SPI_SETDESKWALLPAPER, SPIF_SENDCHANGE, SPIF_UPDATEINIFILE, SWP_NOACTIVATE, SWP_SHOWWINDOW,
    SW_RESTORE, SW_SHOWNOACTIVATE, SW_SHOWNORMAL, WM_HOTKEY, WM_QUIT, WS_CHILD, WS_VISIBLE,
};
use windows_sys::Win32::UI::WindowsAndMessaging::MONITORINFOF_PRIMARY;

use crate::util::{from_wide, to_wide};
use crate::UserEvent;

#[derive(Clone, Serialize)]
pub struct DisplayInfo {
    pub index: u32,
    pub primary: bool,
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    pub name: String,
    #[serde(rename = "scaleFactor")]
    pub scale_factor: f64,
    #[serde(rename = "refreshHz")]
    pub refresh_hz: u32,
}

fn monitor_name(sz_device: &[u16], index: u32) -> String {
    let raw = from_wide(sz_device);
    let suffix = raw
        .trim_start_matches("\\\\.\\")
        .trim_start_matches("DISPLAY")
        .trim();
    if suffix.is_empty() {
        format!("Display {}", index + 1)
    } else {
        format!("Display {}", suffix)
    }
}

fn refresh_rate_for(device: &[u16]) -> u32 {
    unsafe {
        let mut dm: DEVMODEW = zeroed();
        dm.dmSize = size_of::<DEVMODEW>() as u16;
        if EnumDisplaySettingsW(device.as_ptr(), 0xFFFF_FFFFu32, &mut dm) != 0 {
            let hz = dm.dmDisplayFrequency;
            if hz > 1 && hz < 1000 {
                return hz;
            }
        }
    }
    60
}

struct DisplayCollect {
    list: Vec<DisplayInfo>,
}

unsafe extern "system" fn enum_monitor_proc(
    hmon: HMONITOR,
    _hdc: HDC,
    _rect: *mut RECT,
    lparam: LPARAM,
) -> i32 {
    let collect = &mut *(lparam as *mut DisplayCollect);
    let mut mi: MONITORINFOEXW = zeroed();
    mi.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
    if GetMonitorInfoW(hmon, &mut mi.monitorInfo as *mut MONITORINFO) == 0 {
        return 1;
    }
    let r = mi.monitorInfo.rcMonitor;
    let mut dx: u32 = 96;
    let mut dy: u32 = 96;
    let scale = if GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, &mut dx, &mut dy) == 0 && dx > 0 {
        (dx as f64 / 96.0 * 1000.0).round() / 1000.0
    } else {
        1.0
    };
    let index = collect.list.len() as u32;
    collect.list.push(DisplayInfo {
        index,
        primary: (mi.monitorInfo.dwFlags & MONITORINFOF_PRIMARY) != 0,
        width: (r.right - r.left).max(0) as u32,
        height: (r.bottom - r.top).max(0) as u32,
        x: r.left,
        y: r.top,
        name: monitor_name(&mi.szDevice, index),
        scale_factor: scale,
        refresh_hz: refresh_rate_for(&mi.szDevice),
    });
    1
}

pub fn enumerate_displays() -> Vec<DisplayInfo> {
    let mut collect = DisplayCollect { list: Vec::new() };
    unsafe {
        EnumDisplayMonitors(
            std::ptr::null_mut(),
            std::ptr::null(),
            Some(enum_monitor_proc),
            &mut collect as *mut DisplayCollect as LPARAM,
        );
    }
    if collect.list.is_empty() {
        return vec![DisplayInfo {
            index: 0,
            primary: true,
            width: 1920,
            height: 1080,
            x: 0,
            y: 0,
            name: "Display 1".to_string(),
            scale_factor: 1.0,
            refresh_hz: 60,
        }];
    }
    collect.list
}

pub fn primary_display() -> DisplayInfo {
    let list = enumerate_displays();
    if let Some(d) = list.iter().find(|d| d.primary) {
        return d.clone();
    }
    list.into_iter().next().unwrap_or(DisplayInfo {
        index: 0,
        primary: true,
        width: 1920,
        height: 1080,
        x: 0,
        y: 0,
        name: "Display 1".to_string(),
        scale_factor: 1.0,
        refresh_hz: 60,
    })
}

pub fn displays_json() -> Value {
    serde_json::to_value(enumerate_displays()).unwrap_or_else(|_| json!([]))
}

/// Adapter description of the primary display adapter (e.g. "NVIDIA GeForce RTX 3050").
pub fn gpu_adapter_name() -> String {
    unsafe {
        let mut primary = String::new();
        let mut fallback = String::new();
        for i in 0..16u32 {
            let mut dd: DISPLAY_DEVICEW = zeroed();
            dd.cb = size_of::<DISPLAY_DEVICEW>() as u32;
            if EnumDisplayDevicesW(std::ptr::null(), i, &mut dd, 0) == 0 {
                break;
            }
            if (dd.StateFlags & 0x0000_0001) == 0 {
                continue;
            }
            let desc = from_wide(&dd.DeviceString).trim().to_string();
            if desc.is_empty() {
                continue;
            }
            let is_primary = (dd.StateFlags & 0x0000_0004) != 0;
            if is_primary && primary.is_empty() {
                primary = desc.clone();
            }
            if fallback.is_empty() || !desc.to_lowercase().contains("basic") {
                fallback = desc;
            }
        }
        if !primary.is_empty() {
            primary
        } else {
            fallback
        }
    }
}

/// Product name of the CPU from the registry, falling back to the environment.
pub fn cpu_name() -> String {
    let key = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey_with_flags(
        "HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0",
        KEY_READ,
    );
    if let Ok(k) = key {
        if let Ok(name) = k.get_value::<String, _>("ProcessorNameString") {
            let clean = name.split_whitespace().collect::<Vec<_>>().join(" ");
            if !clean.is_empty() {
                return clean;
            }
        }
    }
    std::env::var("PROCESSOR_IDENTIFIER").unwrap_or_else(|_| "CPU".to_string())
}

pub fn battery_status() -> Option<(u32, bool)> {
    unsafe {
        let mut st: SYSTEM_POWER_STATUS = zeroed();
        if GetSystemPowerStatus(&mut st) == 0 {
            return None;
        }
        // 128 = no system battery, 255 = unknown percentage.
        if st.BatteryFlag == 128 || st.BatteryLifePercent == 255 {
            return None;
        }
        let pct = (st.BatteryLifePercent as u32).min(100);
        Some((pct, st.ACLineStatus == 1))
    }
}

// ───────────────────────── Foreground app ─────────────────────────

pub fn foreground_app() -> Value {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_null() {
            return json!({ "name": "", "process": "", "exe": "", "title": "" });
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        let mut exe = String::new();
        if pid != 0 {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if !h.is_null() {
                let mut buf = [0u16; 1024];
                let mut len = buf.len() as u32;
                if QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len) != 0 {
                    exe = String::from_utf16_lossy(&buf[..len as usize]);
                }
                CloseHandle(h);
            }
        }
        let name = Path::new(&exe)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();
        let title_len = GetWindowTextLengthW(hwnd);
        let mut title = String::new();
        if title_len > 0 {
            let mut buf = vec![0u16; (title_len as usize).min(512) + 1];
            let n = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
            if n > 0 {
                title = String::from_utf16_lossy(&buf[..n as usize]);
            }
        }
        json!({ "name": name, "process": name, "exe": exe, "title": title })
    }
}

// ───────────────────────── Registry / wallpaper ─────────────────────────

pub fn read_reg_sz(root: RegKey, path: &str, name: &str) -> String {
    root.open_subkey_with_flags(path, KEY_READ)
        .ok()
        .and_then(|k| k.get_value::<String, _>(name).ok())
        .unwrap_or_default()
}

pub fn read_desktop_registry() -> (String, String, String) {
    let wallpaper = read_reg_sz(RegKey::predef(HKEY_CURRENT_USER), "Control Panel\\Desktop", "Wallpaper");
    let style = read_reg_sz(RegKey::predef(HKEY_CURRENT_USER), "Control Panel\\Desktop", "WallpaperStyle");
    let tile = read_reg_sz(RegKey::predef(HKEY_CURRENT_USER), "Control Panel\\Desktop", "TileWallpaper");
    (wallpaper, style, tile)
}

pub fn set_desktop_registry(style: u32, tile: u32) -> bool {
    let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(
        "Control Panel\\Desktop",
        KEY_SET_VALUE,
    );
    match key {
        Ok(k) => {
            let s = k.set_value("WallpaperStyle", &style.to_string());
            let t = k.set_value("TileWallpaper", &tile.to_string());
            s.is_ok() && t.is_ok()
        }
        Err(_) => false,
    }
}

/// Plain filesystem path without the Win32 verbatim prefix (SPI dislikes `\\?\`).
pub fn plain_path(path: &Path) -> String {
    let raw = std::fs::canonicalize(path)
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| path.to_string_lossy().to_string());
    raw.strip_prefix("\\\\?\\").unwrap_or(&raw).to_string()
}

pub fn set_wallpaper_spi(image_path: &Path, style: u32, tile: u32) -> bool {
    let path = plain_path(image_path);
    if path.is_empty() || !Path::new(&path).exists() {
        return false;
    }
    set_desktop_registry(style, tile);
    unsafe {
        let wide = to_wide(&path);
        let ok = SystemParametersInfoW(
            SPI_SETDESKWALLPAPER,
            0,
            wide.as_ptr() as *mut c_void,
            SPIF_UPDATEINIFILE | SPIF_SENDCHANGE,
        );
        ok != 0
    }
}

// ───────────────────────── WorkerW live layer ─────────────────────────

unsafe extern "system" fn find_worker_proc(hwnd: HWND, lparam: LPARAM) -> i32 {
    let found = &mut *(lparam as *mut isize);
    let def_view = FindWindowExW(
        hwnd,
        std::ptr::null_mut(),
        to_wide("SHELLDLL_DefView").as_ptr(),
        std::ptr::null(),
    );
    if !def_view.is_null() {
        let worker = FindWindowExW(
            std::ptr::null_mut(),
            hwnd,
            to_wide("WorkerW").as_ptr(),
            std::ptr::null(),
        );
        if !worker.is_null() {
            *found = worker as isize;
            return 0;
        }
    }
    1
}

pub fn find_worker_w() -> isize {
    let mut found: isize = 0;
    unsafe {
        EnumWindows(
            Some(find_worker_proc),
            &mut found as *mut isize as LPARAM,
        );
    }
    found
}

/// Parent the given top-level window under Explorer's wallpaper WorkerW
/// (falling back to Progman). Returns true when the parent was changed.
pub fn attach_to_desktop(hwnd: isize, width: i32, height: i32) -> bool {
    if hwnd == 0 {
        return false;
    }
    unsafe {
        let child = hwnd as HWND;
        let progman = FindWindowW(to_wide("Progman").as_ptr(), std::ptr::null());
        let mut result: usize = 0;
        if !progman.is_null() {
            SendMessageTimeoutW(progman, 0x052C, 0, 0, SMTO_ABORTIFHUNG, 1000, &mut result);
            SendMessageTimeoutW(progman, 0x052C, 0x0D, 1, SMTO_ABORTIFHUNG, 1000, &mut result);
        }
        let worker = find_worker_w();
        let parent = if worker != 0 { worker as HWND } else { progman };
        if parent.is_null() {
            return false;
        }
        SetParent(child, parent);
        if GetParent(child) != parent {
            return false;
        }
        SetWindowPos(
            child,
            HWND_BOTTOM,
            0,
            0,
            width.max(1),
            height.max(1),
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
        ShowWindow(child, SW_SHOWNOACTIVATE);
        true
    }
}

pub fn detach_from_desktop(hwnd: isize) {
    if hwnd == 0 {
        return;
    }
    unsafe {
        let child = hwnd as HWND;
        // Clearing WS_CHILD is not required; re-parenting to the desktop is enough for close.
        SetParent(child, std::ptr::null_mut());
    }
}

/// Best-effort style reset for a window that was embedded under WorkerW.
pub fn strip_child_style(hwnd: isize) {
    if hwnd == 0 {
        return;
    }
    unsafe {
        let child = hwnd as HWND;
        let style = GetWindowLongPtrW(child, GWL_STYLE);
        let new_style = (style as u32) & !(WS_CHILD | WS_VISIBLE) | WS_VISIBLE;
        SetWindowLongPtrW(child, GWL_STYLE, new_style as isize);
    }
}

// ───────────────────────── Shell / targets / power ─────────────────────────

pub fn shell_open(file: &str, params: Option<&str>) -> bool {
    unsafe {
        let op = to_wide("open");
        let f = to_wide(file);
        let p = params.map(to_wide);
        let h = ShellExecuteW(
            std::ptr::null_mut(),
            op.as_ptr(),
            f.as_ptr(),
            p.as_ref().map(|v| v.as_ptr()).unwrap_or(std::ptr::null()),
            std::ptr::null(),
            SW_SHOWNORMAL,
        );
        (h as isize) > 32
    }
}

pub fn open_target(id: &str) -> Value {
    let result = match id {
        "this-pc" => shell_open("explorer.exe", Some("shell:MyComputerFolder")),
        "browser" => shell_open("https://www.google.com/", None),
        "task-manager" | "taskmgr" => shell_open("taskmgr.exe", None),
        "drive-d" => {
            if Path::new("D:\\").exists() {
                shell_open("explorer.exe", Some("D:\\"))
            } else {
                return json!({ "ok": false, "message": "Drive D: was not found on this PC." });
            }
        }
        "settings" => shell_open("ms-settings:", None),
        _ => {
            return json!({ "ok": false, "message": format!("Unknown desktop target: {}", id) });
        }
    };
    if result {
        let label = match id {
            "this-pc" => "This PC",
            "browser" => "Browser",
            "task-manager" | "taskmgr" => "Task Manager",
            "drive-d" => "Drive D:",
            "settings" => "Settings",
            _ => "Target",
        };
        json!({ "ok": true, "message": format!("Opening {}.", label) })
    } else {
        json!({ "ok": false, "message": format!("Windows could not open {}.", id) })
    }
}

pub fn lock_workstation() -> bool {
    unsafe { LockWorkStation() != 0 }
}

pub fn sleep_now() -> bool {
    unsafe { SetSuspendState(false, false, false) }
}

// ───────────────────────── Login item ─────────────────────────

const RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_NAME: &str = "SPLIT Flip Clock";

pub fn set_login_item(enabled: bool) -> (bool, bool, String) {
    let run = match RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(RUN_KEY, KEY_READ | KEY_SET_VALUE) {
        Ok(k) => k,
        Err(e) => {
            return (
                false,
                false,
                format!("Could not open the Windows startup registry key: {}", e),
            )
        }
    };
    if enabled {
        let exe = std::env::current_exe()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        if exe.is_empty() {
            return (false, false, "The application path could not be resolved.".to_string());
        }
        let value = format!("\"{}\"", exe);
        if let Err(e) = run.set_value(RUN_NAME, &value) {
            return (
                false,
                false,
                format!("Could not enable launch at login: {}", e),
            );
        }
    } else if let Err(e) = run.delete_value(RUN_NAME) {
        // Deleting a missing value is not a failure.
        if e.kind() != std::io::ErrorKind::NotFound {
            return (
                false,
                true,
                format!("Could not disable launch at login: {}", e),
            );
        }
    }
    let actual = run
        .get_value::<String, _>(RUN_NAME)
        .map(|v| !v.is_empty())
        .unwrap_or(false);
    let msg = if actual {
        "Launch at login enabled.".to_string()
    } else {
        "Launch at login disabled.".to_string()
    };
    (true, actual, msg)
}

// ───────────────────────── Snapshot PNG ─────────────────────────

fn pictures_dir() -> PathBuf {
    // Prefer the shell's Pictures folder when available.
    unsafe {
        let mut pw: *mut u16 = std::ptr::null_mut();
        let hr = SHGetKnownFolderPath(&FOLDERID_Pictures, KF_FLAG_DEFAULT as u32, std::ptr::null_mut(), &mut pw);
        if hr >= 0 && !pw.is_null() {
            let mut len = 0usize;
            while len < 32768 && *pw.add(len) != 0 {
                len += 1;
            }
            let path = from_wide(std::slice::from_raw_parts(pw, len + 1));
            windows_sys::Win32::System::Com::CoTaskMemFree(pw as *const c_void);
            if !path.is_empty() && Path::new(&path).exists() {
                return PathBuf::from(path);
            }
        }
    }
    let profile = std::env::var("USERPROFILE").unwrap_or_default();
    let pics = PathBuf::from(&profile).join("Pictures");
    if pics.exists() {
        return pics;
    }
    PathBuf::from(&profile).join("Downloads")
}

pub fn save_snapshot_png(bytes: &[u8], filename: &str) -> Value {
    if bytes.is_empty() {
        return json!({ "ok": false, "message": "The snapshot image was empty." });
    }
    let mut name = crate::util::sanitize_filename(filename, "split-wallpaper.png");
    if !name.to_lowercase().ends_with(".png") {
        name.push_str(".png");
    }
    let dir = pictures_dir().join("SPLIT Flip Clock");
    if let Err(e) = std::fs::create_dir_all(&dir) {
        return json!({ "ok": false, "message": format!("Could not create the snapshot folder: {}", e) });
    }
    let target = dir.join(&name);
    match std::fs::write(&target, bytes) {
        Ok(_) => json!({
            "ok": true,
            "path": target.to_string_lossy(),
            "message": format!("Snapshot saved to {}", target.to_string_lossy()),
        }),
        Err(e) => json!({ "ok": false, "message": format!("Could not save the snapshot: {}", e) }),
    }
}

// ───────────────────────── Global hotkeys ─────────────────────────

const HK_PAUSE: i32 = 1;
const HK_MUTE: i32 = 2;
const HK_PREV: i32 = 3;
const HK_NEXT: i32 = 4;

struct HotkeySlot {
    id: i32,
    vk: u32,
    name: &'static str,
    cmd: &'static str,
}

const HOTKEY_SLOTS: [HotkeySlot; 4] = [
    HotkeySlot { id: HK_PAUSE, vk: 0x50, name: "Ctrl+Alt+P", cmd: "pause" },
    HotkeySlot { id: HK_MUTE, vk: 0x4D, name: "Ctrl+Alt+M", cmd: "mute" },
    HotkeySlot { id: HK_PREV, vk: 0x25, name: "Ctrl+Alt+Left", cmd: "prev" },
    HotkeySlot { id: HK_NEXT, vk: 0x27, name: "Ctrl+Alt+Right", cmd: "next" },
];

pub struct HotkeyManager {
    handle: Option<JoinHandle<()>>,
    thread_id: Option<u32>,
    enabled: bool,
}

impl HotkeyManager {
    pub fn new() -> Self {
        Self { handle: None, thread_id: None, enabled: false }
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled
    }

    /// Enable or disable the four global Ctrl+Alt hotkeys.
    pub fn set_enabled(&mut self, enabled: bool, proxy: EventLoopProxy<UserEvent>) -> (bool, String) {
        if enabled == self.enabled {
            return (
                true,
                if enabled {
                    "Global hotkeys are already active.".to_string()
                } else {
                    "Global hotkeys are already off.".to_string()
                },
            );
        }
        if !enabled {
            self.stop();
            return (true, "Global hotkeys disabled.".to_string());
        }
        let (ready_tx, ready_rx) = mpsc::channel::<(u32, Vec<String>, Vec<String>)>();
        let proxy_thread = proxy.clone();
        let handle = thread::spawn(move || {
            unsafe {
                let tid = GetCurrentThreadId();
                let mut registered_names = Vec::new();
                let mut failed_names = Vec::new();
                let mods = MOD_CONTROL | MOD_ALT | MOD_NOREPEAT;
                for slot in HOTKEY_SLOTS.iter() {
                    if RegisterHotKey(std::ptr::null_mut(), slot.id, mods, slot.vk) != 0 {
                        registered_names.push(slot.name.to_string());
                    } else {
                        failed_names.push(slot.name.to_string());
                    }
                }
                let _ = ready_tx.send((tid, registered_names.clone(), failed_names.clone()));
                if registered_names.is_empty() {
                    return;
                }
                let mut msg: MSG = zeroed();
                loop {
                    let r = GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0);
                    if r <= 0 {
                        break;
                    }
                    if msg.message == WM_HOTKEY {
                        let cmd = match msg.wParam as i32 {
                            HK_PAUSE => Some("pause"),
                            HK_MUTE => Some("mute"),
                            HK_PREV => Some("prev"),
                            HK_NEXT => Some("next"),
                            _ => None,
                        };
                        if let Some(c) = cmd {
                            let _ = proxy_thread.send_event(UserEvent::Hotkey(c.to_string()));
                        }
                    }
                }
                for slot in HOTKEY_SLOTS.iter() {
                    if registered_names.iter().any(|n| n == slot.name) {
                        UnregisterHotKey(std::ptr::null_mut(), slot.id);
                    }
                }
            }
        });
        match ready_rx.recv_timeout(Duration::from_secs(4)) {
            Ok((tid, registered, failed)) => {
                if registered.is_empty() {
                    let _ = handle.join();
                    return (
                        false,
                        "Global hotkeys could not be registered (another app may already use Ctrl+Alt+P/M/Left/Right). In-app hotkeys still work while the window is focused.".to_string(),
                    );
                }
                self.handle = Some(handle);
                self.thread_id = Some(tid);
                self.enabled = true;
                if failed.is_empty() {
                    (true, "Global hotkeys active (Ctrl+Alt+P pause, Ctrl+Alt+M mute, Ctrl+Alt+Left/Right previous/next).".to_string())
                } else {
                    (
                        true,
                        format!(
                            "Global hotkeys active for {}. Already in use: {}.",
                            registered.join(", "),
                            failed.join(", ")
                        ),
                    )
                }
            }
            Err(_) => {
                // Thread failed to report; post quit defensively and report failure.
                let _ = handle.thread().unpark();
                (
                    false,
                    "Global hotkey registration did not respond.".to_string(),
                )
            }
        }
    }

    pub fn stop(&mut self) {
        if let Some(tid) = self.thread_id.take() {
            unsafe {
                PostThreadMessageW(tid, WM_QUIT, 0, 0);
            }
        }
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
        self.enabled = false;
    }
}

impl Drop for HotkeyManager {
    fn drop(&mut self) {
        self.stop();
    }
}

// ───────────────────────── Single instance ─────────────────────────

/// Create the per-session singleton mutex. Returns `None` when another
/// instance is already running (after trying to bring it to the foreground).
pub fn acquire_single_instance() -> Option<HANDLE> {
    unsafe {
        let name = to_wide("Local\\SPLITFlipClockSingleton");
        let handle = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
        if handle.is_null() {
            return Some(std::ptr::null_mut());
        }
        if GetLastError() == ERROR_ALREADY_EXISTS {
            focus_existing_window();
            CloseHandle(handle);
            return None;
        }
        Some(handle)
    }
}

fn focus_existing_window() {
    unsafe {
        let title = to_wide("SPLIT — Flip Clock");
        let hwnd = FindWindowW(std::ptr::null(), title.as_ptr());
        if !hwnd.is_null() {
            ShowWindow(hwnd, SW_RESTORE);
            SetForegroundWindow(hwnd);
        }
    }
}

// ───────────────────────── Microphone mute toggle ─────────────────────────

pub fn toggle_mic() -> Value {
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{
        eCapture, eConsole, IMMDeviceEnumerator, MMDeviceEnumerator,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_APARTMENTTHREADED,
    };
    unsafe {
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let result: windows::core::Result<bool> = (|| {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let device = enumerator.GetDefaultAudioEndpoint(eCapture, eConsole)?;
            let volume: IAudioEndpointVolume = device.Activate(
                CLSCTX_ALL,
                None::<*const windows::Win32::System::Com::StructuredStorage::PROPVARIANT>,
            )?;
            let currently_muted = volume.GetMute()?.as_bool();
            let next_muted = !currently_muted;
            volume.SetMute(next_muted, std::ptr::null())?;
            Ok(next_muted)
        })();
        if hr.0 >= 0 {
            CoUninitialize();
        }
        match result {
            Ok(muted) => json!({
                "ok": true,
                "muted": muted,
                "message": if muted { "Microphone muted." } else { "Microphone unmuted." },
            }),
            Err(e) => json!({
                "ok": false,
                "message": format!("The microphone could not be toggled: {}", e),
            }),
        }
    }
}

// Needed by telemetry: PDH and power helpers stay in their own module, this is
// just a tiny exported wrapper for sleep/lock used by IPC.
pub fn power_action(kind: &str) -> Value {
    match kind {
        "sleep" => {
            if sleep_now() {
                json!({ "ok": true, "message": "Putting the PC to sleep." })
            } else {
                json!({ "ok": false, "message": "Windows refused the sleep request." })
            }
        }
        "lock" => {
            if lock_workstation() {
                json!({ "ok": true, "message": "Workstation locked." })
            } else {
                json!({ "ok": false, "message": "Windows refused the lock request." })
            }
        }
        _ => json!({ "ok": false, "message": "Unknown power action." }),
    }
}
