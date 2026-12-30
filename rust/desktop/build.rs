fn main() {
    #[cfg(windows)]
    {
        let icon = std::path::Path::new("../../desktop/assets/icon.ico");
        if icon.exists() {
            let mut res = winresource::WindowsResource::new();
            res.set_icon(icon.to_str().unwrap());
            res.set("ProductName", "SPLIT Flip Clock");
            res.set("FileDescription", "SPLIT Flip Clock");
            res.set("CompanyName", "SPLIT");
            res.set("LegalCopyright", "Copyright (c) 2026 SPLIT");
            res.set("ProductVersion", "1.0.0.0");
            res.set("FileVersion", "1.0.0.0");
            let _ = res.compile();
        }
    }
}
