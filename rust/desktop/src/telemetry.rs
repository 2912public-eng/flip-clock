//! Real hardware telemetry sampled on a background thread.
//!
//! Sources: sysinfo (CPU/RAM/disks/network/uptime), PDH GPU Engine counters,
//! GetSystemPowerStatus (battery), EnumDisplayMonitors (displays) and a TCP
//! round-trip probe for latency. Values that cannot be measured on a machine
//! (temperatures, wattages, VRAM) stay `null` rather than being invented.

use std::collections::HashMap;
use std::net::{SocketAddr, TcpStream};
use std::ptr::null_mut;
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use sysinfo::{Disks, Networks, System};

use windows_sys::Win32::System::Performance::{
    PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW,
    PdhOpenQueryW, PDH_CSTATUS_NEW_DATA, PDH_CSTATUS_VALID_DATA, PDH_FMT_COUNTERVALUE_ITEM_W,
    PDH_FMT_DOUBLE, PDH_HCOUNTER, PDH_HQUERY, PDH_MORE_DATA,
};

use crate::state::now_ms;
use crate::util::to_wide;
use crate::win32;

struct Inner {
    slot: Mutex<Option<Value>>,
    cv: Condvar,
}

#[derive(Clone)]
pub struct Telemetry {
    inner: Arc<Inner>,
}

impl Telemetry {
    pub fn start() -> Self {
        let inner = Arc::new(Inner {
            slot: Mutex::new(None),
            cv: Condvar::new(),
        });
        let telemetry = Telemetry {
            inner: inner.clone(),
        };
        let _ = thread::Builder::new()
            .name("split-telemetry".to_string())
            .spawn(move || sampler(inner));
        telemetry
    }

    /// Latest snapshot, waiting briefly for the first warm-up sample.
    pub fn snapshot(&self) -> Value {
        let guard = match self.inner.slot.lock() {
            Ok(g) => g,
            Err(poisoned) => poisoned.into_inner(),
        };
        if guard.is_none() {
            let (guard, _) = match self
                .inner
                .cv
                .wait_timeout_while(guard, Duration::from_millis(4000), |s| s.is_none())
            {
                Ok(pair) => pair,
                Err(poisoned) => poisoned.into_inner(),
            };
            if let Some(v) = guard.as_ref() {
                return v.clone();
            }
        } else if let Some(v) = guard.as_ref() {
            return v.clone();
        }
        fallback_snapshot()
    }
}

fn fallback_snapshot() -> Value {
    let display = win32::primary_display();
    let cpus = thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(0);
    json!({
        "cpuPct": null,
        "ramPct": null,
        "ramUsedMb": null,
        "ramTotalMb": null,
        "ramLabel": "System RAM",
        "gpuPct": null,
        "gpuName": win32::gpu_adapter_name(),
        "vramMb": null,
        "netDownMbps": null,
        "netUpMbps": null,
        "pingMs": null,
        "netRttMs": null,
        "cpuTempC": null,
        "gpuTempC": null,
        "watts": null,
        "battery": null,
        "storage": [],
        "drives": [],
        "uptimeSec": 0,
        "uptimeLabel": "System uptime",
        "hw": {
            "cpus": cpus,
            "ramMb": null,
            "ramTotalMb": null,
            "cpuName": win32::cpu_name(),
            "gpu": win32::gpu_adapter_name(),
            "platform": "Windows x64",
        },
        "displays": [display],
        "receivedAt": now_ms(),
    })
}

// ───────────────────────── PDH GPU engine usage ─────────────────────────

struct GpuCounter {
    query: isize,
    counter: isize,
}

impl GpuCounter {
    fn new() -> Self {
        unsafe {
            let mut query: PDH_HQUERY = null_mut();
            let status = PdhOpenQueryW(null_mut(), 0, &mut query);
            if status != 0 || query.is_null() {
                return Self {
                    query: 0,
                    counter: 0,
                };
            }
            let path = to_wide("\\GPU Engine(*)\\Utilization Percentage");
            let mut counter: PDH_HCOUNTER = null_mut();
            let status = PdhAddEnglishCounterW(query, path.as_ptr(), 0, &mut counter);
            if status != 0 || counter.is_null() {
                PdhCloseQuery(query);
                return Self {
                    query: 0,
                    counter: 0,
                };
            }
            // Prime the counter so the next collection has a valid delta.
            PdhCollectQueryData(query);
            Self {
                query: query as isize,
                counter: counter as isize,
            }
        }
    }

    fn read(&self) -> Option<f64> {
        if self.query == 0 || self.counter == 0 {
            return None;
        }
        unsafe {
            let query = self.query as PDH_HQUERY;
            let counter = self.counter as PDH_HCOUNTER;
            if PdhCollectQueryData(query) != 0 {
                return None;
            }
            let mut size: u32 = 0;
            let mut count: u32 = 0;
            let status = PdhGetFormattedCounterArrayW(
                counter,
                PDH_FMT_DOUBLE,
                &mut size,
                &mut count,
                null_mut(),
            );
            if status != PDH_MORE_DATA || size == 0 || count == 0 {
                return None;
            }
            // Allocate 8-byte aligned storage for the item array.
            let words = (size as usize).div_ceil(8);
            let mut buf: Vec<u64> = vec![0; words];
            let status = PdhGetFormattedCounterArrayW(
                counter,
                PDH_FMT_DOUBLE,
                &mut size,
                &mut count,
                buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W,
            );
            if status != 0 || count == 0 {
                return None;
            }
            let items = std::slice::from_raw_parts(
                buf.as_ptr() as *const PDH_FMT_COUNTERVALUE_ITEM_W,
                count as usize,
            );
            let mut by_engine: HashMap<String, f64> = HashMap::new();
            for item in items {
                let fv = item.FmtValue;
                if fv.CStatus != PDH_CSTATUS_VALID_DATA && fv.CStatus != PDH_CSTATUS_NEW_DATA {
                    continue;
                }
                let value = fv.Anonymous.doubleValue;
                if !value.is_finite() || value <= 0.0 {
                    continue;
                }
                let name = if item.szName.is_null() {
                    String::new()
                } else {
                    let mut len = 0usize;
                    while len < 512 && *item.szName.add(len) != 0 {
                        len += 1;
                    }
                    String::from_utf16_lossy(std::slice::from_raw_parts(item.szName, len))
                };
                let engine = name
                    .split("engtype_")
                    .nth(1)
                    .unwrap_or("all")
                    .to_string();
                *by_engine.entry(engine).or_insert(0.0) += value;
            }
            if by_engine.is_empty() {
                return Some(0.0);
            }
            let max = by_engine
                .values()
                .cloned()
                .fold(0.0f64, f64::max)
                .clamp(0.0, 100.0);
            Some(max)
        }
    }
}

impl Drop for GpuCounter {
    fn drop(&mut self) {
        if self.query != 0 {
            unsafe {
                PdhCloseQuery(self.query as PDH_HQUERY);
            }
        }
    }
}

// ───────────────────────── Sampling loop ─────────────────────────

struct StaticFacts {
    cpu_name: String,
    gpu_name: String,
    platform: String,
    physical_cores: usize,
}

fn collect_static() -> StaticFacts {
    let gpu = win32::gpu_adapter_name();
    let os = System::long_os_version().unwrap_or_else(|_| "Windows".to_string());
    StaticFacts {
        cpu_name: win32::cpu_name(),
        gpu_name: gpu.clone(),
        platform: format!("{} x64", os),
        physical_cores: System::physical_core_count().unwrap_or(0),
    }
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn ping_once() -> Option<f64> {
    let addr: SocketAddr = "1.1.1.1:443".parse().ok()?;
    let started = Instant::now();
    match TcpStream::connect_timeout(&addr, Duration::from_millis(450)) {
        Ok(_) => Some(started.elapsed().as_secs_f64() * 1000.0),
        Err(_) => None,
    }
}

fn sampler(inner: Arc<Inner>) {
    let Ok(mut sys) = System::new_all() else {
        let snap = fallback_snapshot();
        if let Ok(mut slot) = inner.slot.lock() {
            *slot = Some(snap);
            inner.cv.notify_all();
        }
        return;
    };
    let facts = collect_static();
    let mut disks = Disks::new_with_refreshed_list().ok();
    let mut networks = Networks::new_with_refreshed_list().ok();
    let mut gpu_counter: Option<GpuCounter> = None;
    let mut gpu_retry_at: Instant = Instant::now();

    // Warm up CPU usage and per-second counters.
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    thread::sleep(Duration::from_millis(260));

    let mut last_net_refresh = Instant::now();
    let mut last_net_rx: u64 = 0;
    let mut last_net_tx: u64 = 0;
    let mut ping_ms: Option<f64> = None;
    let mut tick: u64 = 0;

    loop {
        let elapsed_net = last_net_refresh.elapsed().as_secs_f64().max(0.05);
        sys.refresh_cpu_usage();
        sys.refresh_memory();

        // GPU: lazily open the PDH query and retry occasionally if unavailable.
        if gpu_counter.is_none() && Instant::now() >= gpu_retry_at {
            gpu_counter = Some(GpuCounter::new());
            gpu_retry_at = Instant::now() + Duration::from_secs(30);
        }
        let gpu_pct = gpu_counter
            .as_ref()
            .and_then(|c| c.read())
            .map(round1);

        // Network throughput over the last refresh window.
        let mut instant_rx: u64 = 0;
        let mut instant_tx: u64 = 0;
        if let Some(nets) = networks.as_mut() {
            nets.refresh(true);
            for (name, data) in nets.iter() {
                let lname = name.to_string_lossy().to_lowercase();
                if lname.contains("loopback") {
                    continue;
                }
                instant_rx = instant_rx.saturating_add(data.received());
                instant_tx = instant_tx.saturating_add(data.transmitted());
            }
            last_net_rx = last_net_rx.saturating_add(instant_rx);
            last_net_tx = last_net_tx.saturating_add(instant_tx);
        }
        let down_mbps = (instant_rx as f64 * 8.0 / elapsed_net / 1_000_000.0).max(0.0);
        let up_mbps = (instant_tx as f64 * 8.0 / elapsed_net / 1_000_000.0).max(0.0);
        last_net_refresh = Instant::now();

        if tick % 10 == 0 {
            ping_ms = ping_once();
        }

        let cpu_pct = (sys.global_cpu_usage() as f64).clamp(0.0, 100.0);
        let total_mem = sys.total_memory().max(1);
        let used_mem = sys.used_memory().min(total_mem);
        let ram_pct = (used_mem as f64 / total_mem as f64) * 100.0;
        let ram_used_mb = used_mem as f64 / 1_048_576.0;
        let ram_total_mb = total_mem as f64 / 1_048_576.0;

        let mut drives: Vec<Value> = Vec::new();
        if let Some(d) = disks.as_mut() {
            d.refresh(true);
            let mut fixed: Vec<Value> = Vec::new();
            let mut other: Vec<Value> = Vec::new();
            for disk in d.iter() {
                let total = disk.total_space();
                if total == 0 {
                    continue;
                }
                let avail = disk.available_space().min(total);
                let used = total - avail;
                let mount = disk.mount_point().to_string_lossy().to_string();
                let letter = mount.trim_end_matches(['\\', '/']).to_string();
                let label = disk.name().to_string_lossy().trim().to_string();
                let display = if label.is_empty() || label == letter {
                    format!("Local Disk ({})", if letter.is_empty() { "?" } else { &letter })
                } else {
                    format!("{} ({})", label, if letter.is_empty() { "?" } else { &letter })
                };
                let item = json!({
                    "name": display,
                    "mount": mount,
                    "totalMb": round1(total as f64 / 1_048_576.0),
                    "usedMb": round1(used as f64 / 1_048_576.0),
                    "freeMb": round1(avail as f64 / 1_048_576.0),
                    "kind": format!("{:?}", disk.kind()).to_lowercase(),
                    "removable": disk.is_removable(),
                });
                if disk.is_removable() {
                    other.push(item);
                } else {
                    fixed.push(item);
                }
            }
            if fixed.is_empty() {
                fixed = other;
            }
            fixed.sort_by(|a, b| {
                a.get("mount")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .cmp(b.get("mount").and_then(|v| v.as_str()).unwrap_or(""))
            });
            drives = fixed;
        }

        let battery = win32::battery_status().map(|(pct, ac)| {
            json!({
                "levelPct": pct,
                "charging": ac,
            })
        });

        let displays = win32::enumerate_displays();
        let cpus = sys.cpus().len().max(facts.physical_cores);

        let snapshot = json!({
            "cpuPct": round1(cpu_pct),
            "ramPct": round1(ram_pct),
            "ramUsedMb": round1(ram_used_mb),
            "ramTotalMb": round1(ram_total_mb),
            "ramLabel": "System RAM",
            "gpuPct": gpu_pct,
            "gpuName": facts.gpu_name,
            "vramMb": Value::Null,
            "netDownMbps": round2(down_mbps),
            "netUpMbps": round2(up_mbps),
            "pingMs": ping_ms.map(round1),
            "netRttMs": Value::Null,
            "netLabel": Value::Null,
            "cpuTempC": Value::Null,
            "gpuTempC": Value::Null,
            "watts": Value::Null,
            "battery": battery,
            "storage": [],
            "drives": drives,
            "uptimeSec": System::uptime().unwrap_or(0),
            "uptimeLabel": "System uptime",
            "hw": {
                "cpus": cpus,
                "cores": facts.physical_cores,
                "ramMb": round1(ram_total_mb),
                "ramTotalMb": round1(ram_total_mb),
                "cpuName": facts.cpu_name,
                "gpu": facts.gpu_name,
                "platform": facts.platform,
            },
            "displays": displays,
            "receivedAt": now_ms(),
        });

        if let Ok(mut slot) = inner.slot.lock() {
            *slot = Some(snapshot);
            inner.cv.notify_all();
        }

        if tick == 0 {
            // Finish the first one-second window before entering steady state.
            thread::sleep(Duration::from_millis(740));
        } else {
            thread::sleep(Duration::from_millis(1000));
        }
        tick = tick.wrapping_add(1);
    }
}
