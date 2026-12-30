//! Shared string, encoding and PowerShell helpers.

use std::io::Read;
use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use base64::Engine;

pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

pub fn from_wide(buf: &[u16]) -> String {
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..end])
}

pub fn b64_encode(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

pub fn b64_decode(text: &str) -> Option<Vec<u8>> {
    let s = text.trim();
    if s.is_empty() {
        return None;
    }
    // Tolerate data URLs passed where raw base64 is expected.
    let payload = if let Some(idx) = s.find(";base64,") {
        &s[idx + 8..]
    } else {
        s
    };
    let cleaned: String = payload.chars().filter(|c| !c.is_whitespace()).collect();
    base64::engine::general_purpose::STANDARD
        .decode(cleaned.as_bytes())
        .ok()
}

pub struct DataUrl {
    pub bytes: Vec<u8>,
    pub mime: String,
}

/// Decode a `data:<mime>;base64,<payload>` URL with an upper bound in bytes.
pub fn decode_data_url(data_url: &str, max_bytes: usize) -> Option<DataUrl> {
    let s = data_url.trim();
    let lower = s.get(..32.min(s.len())).unwrap_or(s).to_ascii_lowercase();
    if !lower.starts_with("data:") {
        return None;
    }
    let idx = s.find(";base64,")?;
    let mime = s[5..idx].trim().to_ascii_lowercase();
    let mime = mime.split(';').next().unwrap_or("").trim().to_string();
    if mime.is_empty() || !mime.contains('/') {
        return None;
    }
    // Reject absurd input before allocating the decoded buffer.
    let payload_len = s.len().saturating_sub(idx + 8);
    if max_bytes > 0 && payload_len / 4 * 3 > max_bytes.saturating_add(1024 * 1024) {
        return None;
    }
    let payload: String = s[idx + 8..].chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload.as_bytes())
        .ok()?;
    if bytes.is_empty() {
        return None;
    }
    if max_bytes > 0 && bytes.len() > max_bytes {
        return None;
    }
    Some(DataUrl { bytes, mime })
}

pub fn ps_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

fn b64_utf16le(text: &str) -> String {
    let mut bytes = Vec::with_capacity(text.len() * 2);
    for unit in text.encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

pub struct PsResult {
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
}

/// Run a Windows PowerShell script hidden and without profile, with a hard timeout.
/// The script is passed with `-EncodedCommand` so no shell quoting is involved.
pub fn run_powershell(script: &str, timeout: Duration) -> PsResult {
    let encoded = b64_utf16le(script);
    let mut child = match Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-OutputFormat",
            "Text",
            "-EncodedCommand",
            &encoded,
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
    {
        Ok(c) => c,
        Err(e) => {
            return PsResult {
                ok: false,
                stdout: String::new(),
                stderr: format!("powershell.exe could not start: {}", e),
                timed_out: false,
            }
        }
    };

    let start = Instant::now();
    let mut timed_out = false;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if start.elapsed() >= timeout {
                    timed_out = true;
                    let _ = child.kill();
                    break;
                }
                std::thread::sleep(Duration::from_millis(60));
            }
            Err(_) => break,
        }
    }

    let mut stdout = String::new();
    let mut stderr = String::new();
    if let Some(mut out) = child.stdout.take() {
        let mut buf = Vec::new();
        let _ = out.read_to_end(&mut buf);
        stdout = String::from_utf8_lossy(&buf).replace('\0', "");
    }
    if let Some(mut err) = child.stderr.take() {
        let mut buf = Vec::new();
        let _ = err.read_to_end(&mut buf);
        stderr = String::from_utf8_lossy(&buf).replace('\0', "");
    }
    let status = child.wait().ok();
    let ok = !timed_out && status.map(|s| s.success()).unwrap_or(false);
    PsResult {
        ok,
        stdout: stdout.trim().to_string(),
        stderr: stderr.trim().to_string(),
        timed_out,
    }
}

pub fn sanitize_filename(name: &str, fallback: &str) -> String {
    const BAD: &str = "<>:\"/\\|?*";
    let mut out = String::new();
    for ch in name.chars() {
        if ch.is_control() || BAD.contains(ch) {
            out.push('_');
        } else {
            out.push(ch);
        }
    }
    let trimmed = out.trim().trim_matches('.').to_string();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

pub fn fmt_bytes(n: usize) -> String {
    if n >= 1024 * 1024 {
        format!("{:.1} MB", n as f64 / (1024.0 * 1024.0))
    } else if n >= 1024 {
        format!("{:.0} KB", n as f64 / 1024.0)
    } else {
        format!("{} B", n)
    }
}
