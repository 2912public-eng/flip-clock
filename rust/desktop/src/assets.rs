//! Embedded web assets served to WebView2 through the `split://` custom protocol.

use std::borrow::Cow;

use wry::http::{Response, StatusCode};

fn lookup(name: &str) -> Option<(&'static [u8], &'static str)> {
    let clean = name.trim_start_matches('/');
    let clean = clean.strip_prefix("app/").unwrap_or(clean);
    let clean = clean.split(['?', '#']).next().unwrap_or(clean);
    let hit = match clean {
        "" | "index.html" => (
            include_bytes!("../../../desktop/app/index.html").as_slice(),
            "text/html; charset=utf-8",
        ),
        "live.html" => (
            include_bytes!("../../../desktop/live.html").as_slice(),
            "text/html; charset=utf-8",
        ),
        "style.css" => (include_bytes!("../../../desktop/app/style.css").as_slice(), "text/css; charset=utf-8"),
        "spatial.css" => (include_bytes!("../../../desktop/app/spatial.css").as_slice(), "text/css; charset=utf-8"),
        "script.js" => (include_bytes!("../../../desktop/app/script.js").as_slice(), "text/javascript; charset=utf-8"),
        "spatial.js" => (include_bytes!("../../../desktop/app/spatial.js").as_slice(), "text/javascript; charset=utf-8"),
        "weather.js" => (include_bytes!("../../../desktop/app/weather.js").as_slice(), "text/javascript; charset=utf-8"),
        "engine-wasm.js" => (include_bytes!("../../../desktop/app/engine-wasm.js").as_slice(), "text/javascript; charset=utf-8"),
        "widgets.js" => (include_bytes!("../../../desktop/app/widgets.js").as_slice(), "text/javascript; charset=utf-8"),
        "extra-widgets.js" => (include_bytes!("../../../desktop/app/extra-widgets.js").as_slice(), "text/javascript; charset=utf-8"),
        "widgets.css" => (include_bytes!("../../../desktop/app/widgets.css").as_slice(), "text/css; charset=utf-8"),
        "clock-studio.css" => (include_bytes!("../../../desktop/app/clock-studio.css").as_slice(), "text/css; charset=utf-8"),
        "clock-studio.js" => (include_bytes!("../../../desktop/app/clock-studio.js").as_slice(), "text/javascript; charset=utf-8"),
        "calendar.css" => (include_bytes!("../../../desktop/app/calendar.css").as_slice(), "text/css; charset=utf-8"),
        "calendar.js" => (include_bytes!("../../../desktop/app/calendar.js").as_slice(), "text/javascript; charset=utf-8"),
        "native-widgets.js" => (include_bytes!("../../../desktop/app/native-widgets.js").as_slice(), "text/javascript; charset=utf-8"),
        "desktop-widget.html" => (include_bytes!("../../../desktop/app/desktop-widget.html").as_slice(), "text/html; charset=utf-8"),
        "desktop-widget.css" => (include_bytes!("../../../desktop/app/desktop-widget.css").as_slice(), "text/css; charset=utf-8"),
        "desktop-widget.js" => (include_bytes!("../../../desktop/app/desktop-widget.js").as_slice(), "text/javascript; charset=utf-8"),
        "liquid-glass.js" => (include_bytes!("../../../desktop/app/liquid-glass.js").as_slice(), "text/javascript; charset=utf-8"),
        "logo.svg" => (include_bytes!("../../../desktop/app/logo.svg").as_slice(), "image/svg+xml"),
        _ => return None,
    };
    Some(hit)
}

pub fn serve(request: &wry::http::Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    let raw_path = request.uri().path().to_string();
    match lookup(&raw_path) {
        Some((bytes, mime)) => Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", mime)
            .header("Cache-Control", "no-store")
            .header("X-Content-Type-Options", "nosniff")
            .body(Cow::Borrowed(bytes))
            .unwrap_or_else(|_| Response::new(Cow::Borrowed(&[][..]))),
        None => Response::builder()
            .status(StatusCode::NOT_FOUND)
            .header("Content-Type", "text/plain; charset=utf-8")
            .body(Cow::Borrowed(&b"Not found"[..]))
            .unwrap_or_else(|_| Response::new(Cow::Borrowed(&[][..]))),
    }
}

/// Small icon used for the main window and taskbar, decoded once at startup.
pub const ICON_PNG: &[u8] = include_bytes!("../../../desktop/assets/icon-256.png");

/// Allow only self-contained app assets and the keyless weather endpoints.
pub fn navigation_allowed(url: &str) -> bool {
    let u = url.trim();
    u.starts_with("split://")
        || u.starts_with("http://split.localhost")
        || u.starts_with("https://split.localhost")
        || u.starts_with("about:blank")
        || u.starts_with("data:")
        || u.starts_with("blob:")
        || u.starts_with("https://api.open-meteo.com/")
        || u.starts_with("https://geocoding-api.open-meteo.com/")
}
