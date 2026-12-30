//! Offline media optimizer + Wi-Fi radio toggle (Windows Runtime via PowerShell).
//!
//! The heavy lifting is delegated to the inbox Media Foundation transcoder
//! (`Windows.Media.Transcoding.MediaTranscoder`), which requires no external
//! tools or network access. Failures are reported honestly to the renderer.

use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use serde_json::{json, Value};

use crate::state::now_ms;
use crate::util::{b64_decode, b64_encode, fmt_bytes, ps_quote, run_powershell, sanitize_filename};

const MAX_INPUT_BYTES: usize = 64 * 1024 * 1024;
const MAX_OUTPUT_BYTES: usize = 160 * 1024 * 1024;

const TRANSCODE_SCRIPT: &str = r#"$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$asTaskProg = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncActionWithProgress`1' })[0]
function Await($op, $type) { $t = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
function AwaitProgAction($op) { $t = $asTaskProg.MakeGenericMethod([double]).Invoke($null, @($op)); $t.Wait(-1) | Out-Null }
[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.StorageFolder,Windows.Storage,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.CreationCollisionOption,Windows.Storage,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Transcoding.MediaTranscoder,Windows.Media.Transcoding,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.MediaProperties.MediaEncodingProfile,Windows.Media.MediaProperties,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.MediaProperties.VideoEncodingQuality,Windows.Media.MediaProperties,ContentType=WindowsRuntime] | Out-Null
$profile = [Windows.Media.MediaProperties.MediaEncodingProfile]::CreateMp4([Windows.Media.MediaProperties.VideoEncodingQuality]::HD720p)
$inPath = __IN__
$outDir = __OUTDIR__
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$inFile = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($inPath)) ([Windows.Storage.StorageFile])
$outFolder = Await ([Windows.Storage.StorageFolder]::GetFolderFromPathAsync($outDir)) ([Windows.Storage.StorageFolder])
$outFile = Await ($outFolder.CreateFileAsync(__OUTNAME__, [Windows.Storage.CreationCollisionOption]::ReplaceExisting)) ([Windows.Storage.StorageFile])
$tr = New-Object Windows.Media.Transcoding.MediaTranscoder
$tr.HardwareAccelerationEnabled = $true
$prep = Await ($tr.PrepareFileTranscodeAsync($inFile, $outFile, $profile)) ([Windows.Media.Transcoding.PrepareTranscodeResult])
if (-not $prep.CanTranscode) { throw ("Cannot transcode: " + $prep.FailureReason) }
$sw = [Diagnostics.Stopwatch]::StartNew()
AwaitProgAction ($prep.TranscodeAsync())
$sw.Stop()
$fi = Get-Item (Join-Path $outDir __OUTNAME__)
Write-Output ("SPLIT_OK:" + $fi.Length + ":" + $sw.ElapsedMilliseconds)
"#;

fn clean_stderr(stderr: &str, stdout: &str) -> String {
    let mut parts: Vec<String> = Vec::new();
    for raw in stderr.lines().chain(stdout.lines()) {
        let line = raw.trim();
        if line.is_empty() || line.starts_with("<Objs") || line.contains("CLIXML") {
            continue;
        }
        // CLIXML error lines are wrapped in <S S="Error">...</S>.
        let cleaned = line
            .replace("<S S=\"Error\">", "")
            .replace("</S>", "")
            .replace("_x000D__x000A_", " ")
            .replace("_x000D_", " ")
            .trim()
            .to_string();
        if cleaned.is_empty() {
            continue;
        }
        if cleaned.to_lowercase().contains("categoryinfo")
            || cleaned.to_lowercase().contains("fullyqualifiederrorid")
            || cleaned.starts_with("+ ")
            || cleaned.starts_with("At line:")
        {
            continue;
        }
        parts.push(cleaned);
        if parts.len() >= 2 {
            break;
        }
    }
    let joined = parts.join(" ");
    if joined.len() > 260 {
        joined.chars().take(260).collect::<String>() + "..."
    } else if joined.is_empty() {
        "The Windows media transcoder did not return a detailed error.".to_string()
    } else {
        joined
    }
}

pub fn optimize_video(payload: &Value) -> Value {
    let name = payload
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("wallpaper-video.mp4");
    let mime = payload
        .get("type")
        .and_then(|v| v.as_str())
        .unwrap_or("video/mp4");
    let raw = payload
        .get("dataBase64")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let Some(bytes) = b64_decode(raw) else {
        return json!({
            "ok": false,
            "message": "The video data could not be decoded for optimization.",
        });
    };
    if bytes.is_empty() {
        return json!({
            "ok": false,
            "message": "The video file was empty.",
        });
    }
    if bytes.len() > MAX_INPUT_BYTES {
        return json!({
            "ok": false,
            "message": format!(
                "This video is {}; the offline optimizer accepts videos up to {}.",
                fmt_bytes(bytes.len()),
                fmt_bytes(MAX_INPUT_BYTES)
            ),
        });
    }

    let stamp = format!("{}-{}", std::process::id(), now_ms());
    let work_dir: PathBuf = std::env::temp_dir().join("split-flip-clock-optimize");
    if let Err(e) = fs::create_dir_all(&work_dir) {
        return json!({
            "ok": false,
            "message": format!("Could not create a temporary folder for the optimizer: {}", e),
        });
    }

    let safe_source = sanitize_filename(name, "video.mp4");
    let ext = PathBuf::from(&safe_source)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .filter(|e| {
            matches!(
                e.as_str(),
                "mp4" | "m4v" | "mov" | "mkv" | "webm" | "avi" | "wmv" | "3gp" | "ts"
            )
        })
        .unwrap_or_else(|| {
            if mime.contains("webm") {
                "webm".to_string()
            } else if mime.contains("quicktime") {
                "mov".to_string()
            } else {
                "mp4".to_string()
            }
        });
    let in_path = work_dir.join(format!("in-{}.{}", stamp, ext));
    let out_name = format!("out-{}.mp4", stamp);
    let out_path = work_dir.join(&out_name);

    if let Err(e) = fs::write(&in_path, &bytes) {
        return json!({
            "ok": false,
            "message": format!("Could not write the temporary video file: {}", e),
        });
    }

    let in_str = crate::win32::plain_path(&in_path);
    let out_dir_str = crate::win32::plain_path(&work_dir);
    let script = TRANSCODE_SCRIPT
        .replace("__IN__", &ps_quote(&in_str))
        .replace("__OUTDIR__", &ps_quote(&out_dir_str))
        .replace("__OUTNAME__", &ps_quote(&out_name));

    let res = run_powershell(&script, Duration::from_secs(170));

    let _ = fs::remove_file(&in_path);

    if res.timed_out {
        let _ = fs::remove_file(&out_path);
        return json!({
            "ok": false,
            "message": "The offline optimizer timed out while transcoding this video. Try a shorter clip.",
        });
    }

    let ok_marker = res
        .stdout
        .lines()
        .map(|l| l.trim())
        .find(|l| l.starts_with("SPLIT_OK:"));

    if !res.ok || ok_marker.is_none() {
        let _ = fs::remove_file(&out_path);
        let detail = clean_stderr(&res.stderr, &res.stdout);
        return json!({
            "ok": false,
            "message": format!(
                "Offline optimization failed (H.264 Media Foundation encoding may be unavailable, or the file uses an unsupported codec). {}",
                detail
            ),
        });
    }

    let out_bytes = match fs::read(&out_path) {
        Ok(b) if !b.is_empty() => b,
        _ => {
            let _ = fs::remove_file(&out_path);
            return json!({
                "ok": false,
                "message": "The optimizer finished but produced no output file.",
            });
        }
    };
    let _ = fs::remove_file(&out_path);

    if out_bytes.len() > MAX_OUTPUT_BYTES {
        return json!({
            "ok": false,
            "message": "The optimized video came out unexpectedly large and was discarded.",
        });
    }

    let encoded = b64_encode(&out_bytes);
    json!({
        "ok": true,
        "dataBase64": encoded,
        "mime": "video/mp4",
        "message": format!(
            "Optimized to 720p MP4: {} to {} ({:.0}% smaller).",
            fmt_bytes(bytes.len()),
            fmt_bytes(out_bytes.len()),
            if bytes.is_empty() { 0.0 } else { (1.0 - out_bytes.len() as f64 / bytes.len() as f64) * 100.0 }
        ),
    })
}

const WIFI_SCRIPT: &str = r#"$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, $type) { $t = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
[Windows.Devices.Radios.Radio,Windows.Devices.Radios,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Radios.RadioKind,Windows.Devices.Radios,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Radios.RadioState,Windows.Devices.Radios,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Radios.RadioAccessStatus,Windows.Devices.Radios,ContentType=WindowsRuntime] | Out-Null
$access = Await ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) ([Windows.Devices.Radios.RadioAccessStatus])
if ([string]$access -ne 'Allowed') { Write-Output ('DENIED:' + $access); exit 0 }
$radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
$wifi = $radios | Where-Object { $_.Kind -eq [Windows.Devices.Radios.RadioKind]::WiFi } | Select-Object -First 1
if (-not $wifi) { Write-Output 'NOWIFI'; exit 0 }
$next = if ($wifi.State -eq [Windows.Devices.Radios.RadioState]::On) { [Windows.Devices.Radios.RadioState]::Off } else { [Windows.Devices.Radios.RadioState]::On }
$result = Await ($wifi.SetStateAsync($next)) ([Windows.Devices.Radios.RadioState])
Write-Output ('WIFI:' + $wifi.Name + ':' + $result)
"#;

pub fn toggle_wifi() -> Value {
    let res = run_powershell(WIFI_SCRIPT, Duration::from_secs(20));
    if res.timed_out {
        return json!({
            "ok": false,
            "message": "The Wi-Fi radio did not respond in time.",
        });
    }
    for raw in res.stdout.lines() {
        let line = raw.trim();
        if line == "NOWIFI" {
            return json!({
                "ok": false,
                "message": "No Wi-Fi radio is available on this PC (Ethernet-only or no wireless adapter).",
            });
        }
        if let Some(rest) = line.strip_prefix("DENIED:") {
            return json!({
                "ok": false,
                "message": format!("Windows denied access to the Wi-Fi radio ({}).", rest.trim()),
            });
        }
        if let Some(rest) = line.strip_prefix("WIFI:") {
            if let Some((name, state)) = rest.rsplit_once(':') {
                let on = state.trim().eq_ignore_ascii_case("On");
                return json!({
                    "ok": true,
                    "state": if on { "on" } else { "off" },
                    "message": if on {
                        format!("Wi-Fi turned on ({}).", name.trim())
                    } else {
                        format!("Wi-Fi turned off ({}).", name.trim())
                    },
                });
            }
        }
    }
    let detail = clean_stderr(&res.stderr, &res.stdout);
    json!({
        "ok": false,
        "message": format!("Windows could not toggle the Wi-Fi radio. {}", detail),
    })
}
