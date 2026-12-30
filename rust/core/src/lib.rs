//! SPLIT Flip Clock - shared pure-Rust optimization core.
//!
//! Compiled natively for the Windows shell and to `wasm32-unknown-unknown`
//! for the HTML and Android WebView builds. No platform APIs are used here,
//! so every target runs the exact same adaptive/governor logic.
//!
//! The C ABI functions at the bottom are exported from the WASM module and
//! mirrored by JavaScript fallbacks when WebAssembly is unavailable.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum HardwareTier {
    Modern = 1,
    Standard = 2,
    Legacy = 3,
}

impl HardwareTier {
    pub fn from_code(code: u8) -> Self {
        match code {
            1 => Self::Modern,
            2 => Self::Standard,
            _ => Self::Legacy,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum AdaptiveMode {
    Auto = 0,
    Quality = 1,
    Eco = 2,
}

impl AdaptiveMode {
    pub fn from_code(code: u8) -> Self {
        match code {
            1 => Self::Quality,
            2 => Self::Eco,
            _ => Self::Auto,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum OptimizerMode {
    Off = 0,
    Auto = 1,
    LowPower = 2,
    Balanced = 3,
    Quality = 4,
}

impl OptimizerMode {
    pub fn from_code(code: u8) -> Self {
        match code {
            1 => Self::Auto,
            2 => Self::LowPower,
            3 => Self::Balanced,
            4 => Self::Quality,
            _ => Self::Off,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AdaptiveProfile {
    pub tier: HardwareTier,
    pub render_scale_pct: u32,
    pub max_width: u32,
    pub max_height: u32,
    pub adaptive_fps_cap: u32,
    pub allow_crossfade: bool,
    pub partial_occlusion_pct: u32,
    pub hud_min_refresh_ms: u32,
    pub media_eco_qos: bool,
}

/// Mirrors the Lite Wallpaper tier classifier: legacy hardware when WARP,
/// old feature level, missing 1080p H.264 decode, <=2 CPUs or <4 GB RAM.
pub fn classify_tier(
    logical_cpus: u32,
    total_ram_mb: u64,
    dedicated_vram_mb: u64,
    shared_mem_mb: u64,
    feature_level_major: u8,
    is_warp: bool,
    hw_h264_1080p: bool,
) -> HardwareTier {
    if is_warp
        || (feature_level_major > 0 && feature_level_major < 11)
        || !hw_h264_1080p
        || (logical_cpus > 0 && logical_cpus <= 2)
        || (total_ram_mb > 0 && total_ram_mb < 4096)
    {
        return HardwareTier::Legacy;
    }
    if feature_level_major >= 11
        && hw_h264_1080p
        && logical_cpus >= 6
        && (total_ram_mb == 0 || total_ram_mb >= 8192)
        && (dedicated_vram_mb >= 1024 || shared_mem_mb >= 3072)
    {
        return HardwareTier::Modern;
    }
    HardwareTier::Standard
}

/// Closed-loop profile calculation. `governor_level` rises from 0..=3 as the
/// runtime observes sustained CPU pressure or memory pressure.
pub fn compute_profile(
    tier: HardwareTier,
    mode: AdaptiveMode,
    governor_level: u8,
    conserving: bool,
) -> AdaptiveProfile {
    let lvl = if mode == AdaptiveMode::Quality {
        0
    } else {
        governor_level.min(3)
    };
    if conserving {
        // Low-memory / battery saver path: keep the clock readable, shed motion.
        return AdaptiveProfile {
            tier,
            render_scale_pct: 60,
            max_width: 1280,
            max_height: 720,
            adaptive_fps_cap: 20,
            allow_crossfade: false,
            partial_occlusion_pct: 85,
            hud_min_refresh_ms: 2000,
            media_eco_qos: true,
        };
    }
    let (scale, max_w, max_h) = match mode {
        AdaptiveMode::Quality => (100, 0, 0),
        AdaptiveMode::Auto => match tier {
            HardwareTier::Modern => match lvl {
                0 | 1 => (100, 0, 0),
                2 => (85, 1920, 1080),
                _ => (75, 1600, 900),
            },
            HardwareTier::Standard => match lvl {
                0 => (85, 1600, 900),
                1 => (75, 1600, 900),
                _ => (70, 1280, 720),
            },
            HardwareTier::Legacy => match lvl {
                0 | 1 => (70, 1280, 720),
                _ => (60, 1280, 720),
            },
        },
        AdaptiveMode::Eco => match tier {
            HardwareTier::Modern => match lvl {
                0 => (85, 1920, 1080),
                _ => (75, 1600, 900),
            },
            _ => (65, 1280, 720),
        },
    };
    let fps_cap = match mode {
        AdaptiveMode::Quality => match tier {
            HardwareTier::Modern => 60,
            HardwareTier::Standard => 45,
            HardwareTier::Legacy => 30,
        },
        AdaptiveMode::Auto => match (tier, lvl) {
            (HardwareTier::Modern, 0..=1) => 60,
            (HardwareTier::Modern, 2) => 45,
            (HardwareTier::Modern, _) => 30,
            (HardwareTier::Standard, 0) => 45,
            (HardwareTier::Standard, 1) => 30,
            (HardwareTier::Standard, _) => 24,
            (HardwareTier::Legacy, _) => 20,
        },
        AdaptiveMode::Eco => match tier {
            HardwareTier::Modern => 30,
            _ => 20,
        },
    };
    let allow_crossfade = !(mode == AdaptiveMode::Eco
        || tier == HardwareTier::Legacy && lvl >= 1
        || lvl >= 2);
    let partial_occlusion_pct = if mode == AdaptiveMode::Quality {
        85
    } else if lvl >= 2 {
        70
    } else {
        85
    };
    let hud_min_refresh_ms = match mode {
        AdaptiveMode::Quality => 500,
        AdaptiveMode::Auto => match (tier, lvl) {
            (HardwareTier::Modern, 0..=1) => 500,
            (HardwareTier::Standard, 0) => 1000,
            (_, 2) => 1500,
            _ => 2000,
        },
        AdaptiveMode::Eco => 2000,
    };
    AdaptiveProfile {
        tier,
        render_scale_pct: scale,
        max_width: max_w,
        max_height: max_h,
        adaptive_fps_cap: fps_cap,
        allow_crossfade,
        partial_occlusion_pct,
        hud_min_refresh_ms,
        media_eco_qos: mode == AdaptiveMode::Eco || tier == HardwareTier::Legacy,
    }
}

impl AdaptiveProfile {
    pub fn clamped_dimensions(&self, width: u32, height: u32) -> (u32, u32) {
        let mut w = (width.max(1) as u64 * self.render_scale_pct as u64 / 100) as u32;
        let mut h = (height.max(1) as u64 * self.render_scale_pct as u64 / 100) as u32;
        if self.max_width > 0 && w > self.max_width {
            let ratio = self.max_width as f32 / w as f32;
            w = self.max_width;
            h = ((h as f32 * ratio) as u32).max(1);
        }
        if self.max_height > 0 && h > self.max_height {
            let ratio = self.max_height as f32 / h as f32;
            h = self.max_height;
            w = ((w as f32 * ratio) as u32).max(1);
        }
        (w.max(1), h.max(1))
    }

    /// Effective FPS cap honouring the user's explicit FPS cap (0 = native).
    pub fn effective_fps(&self, requested_cap: u32) -> u32 {
        if requested_cap == 0 {
            self.adaptive_fps_cap
        } else {
            requested_cap.min(self.adaptive_fps_cap)
        }
    }
}

/// Wallpaper clock-optimization plan. The clock layer is cached offscreen and
/// only repainted when its displayed fields change; the background/effects
/// layer can continue at a lower cadence.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClockPlan {
    pub clock_refresh_ms: u32,
    pub effect_fps: u32,
    pub effect_density_pct: u32,
    pub cache_clock_layer: bool,
    pub pause_when_hidden: bool,
    pub reduce_effects: bool,
}

pub fn clock_optimizer_plan(
    mode: OptimizerMode,
    tier: HardwareTier,
    show_seconds: bool,
    has_effects: bool,
    requested_fps_cap: u32,
) -> ClockPlan {
    let clock_refresh_ms = if show_seconds { 1000 } else { 60_000 };
    match mode {
        OptimizerMode::Off => ClockPlan {
            clock_refresh_ms: if show_seconds { 1000 } else { 1000 },
            effect_fps: if requested_fps_cap == 0 { 60 } else { requested_fps_cap },
            effect_density_pct: 100,
            cache_clock_layer: false,
            pause_when_hidden: true,
            reduce_effects: false,
        },
        OptimizerMode::Quality => ClockPlan {
            clock_refresh_ms,
            effect_fps: if requested_fps_cap == 0 { 60 } else { requested_fps_cap },
            effect_density_pct: 100,
            cache_clock_layer: true,
            pause_when_hidden: true,
            reduce_effects: false,
        },
        OptimizerMode::Balanced => ClockPlan {
            clock_refresh_ms,
            effect_fps: match tier {
                HardwareTier::Modern => 30,
                _ => 24,
            },
            effect_density_pct: 85,
            cache_clock_layer: true,
            pause_when_hidden: true,
            reduce_effects: true,
        },
        OptimizerMode::Auto => ClockPlan {
            clock_refresh_ms,
            effect_fps: match tier {
                HardwareTier::Modern => 30,
                HardwareTier::Standard => 24,
                HardwareTier::Legacy => 15,
            },
            effect_density_pct: match tier {
                HardwareTier::Modern => 90,
                HardwareTier::Standard => 75,
                HardwareTier::Legacy => 55,
            },
            cache_clock_layer: true,
            pause_when_hidden: true,
            reduce_effects: tier != HardwareTier::Modern,
        },
        OptimizerMode::LowPower => ClockPlan {
            clock_refresh_ms,
            effect_fps: if has_effects { 10 } else { 1 },
            effect_density_pct: if tier == HardwareTier::Legacy { 35 } else { 45 },
            cache_clock_layer: true,
            pause_when_hidden: true,
            reduce_effects: true,
        },
    }
}

/// Offline optimizer target dimensions for non-destructive image/media copies.
pub fn optimized_dimensions(width: u32, height: u32, tier: HardwareTier, mode: AdaptiveMode) -> (u32, u32) {
    let max_dim = match (tier, mode) {
        (HardwareTier::Legacy, _) => 1280u32,
        (_, AdaptiveMode::Eco) => 1600,
        (HardwareTier::Standard, AdaptiveMode::Auto) => 1920,
        _ => 2560,
    };
    let longest = width.max(height).max(1);
    if longest <= max_dim {
        return (width.max(1), height.max(1));
    }
    let scale = max_dim as f32 / longest as f32;
    (
        ((width as f32 * scale).round() as u32).max(1),
        ((height as f32 * scale).round() as u32).max(1),
    )
}

/// Simple deterministic playlist next/previous index helper.
pub fn step_playlist(current: usize, count: usize, direction: i32) -> usize {
    if count == 0 {
        return 0;
    }
    let cur = current % count;
    if direction >= 0 {
        (cur + 1) % count
    } else {
        (cur + count - 1) % count
    }
}

// ---------------------------------------------------------------------------
// WASM C ABI (no_std, no allocator needed)
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn sc_classify_tier(
    logical_cpus: u32,
    total_ram_mb: u32,
    dedicated_vram_mb: u32,
    shared_mem_mb: u32,
    feature_level_major: u32,
    is_warp: u32,
    hw_h264_1080p: u32,
) -> u32 {
    classify_tier(
        logical_cpus,
        total_ram_mb as u64,
        dedicated_vram_mb as u64,
        shared_mem_mb as u64,
        feature_level_major.min(255) as u8,
        is_warp != 0,
        hw_h264_1080p != 0,
    ) as u32
}

#[no_mangle]
pub extern "C" fn sc_render_scale_pct(tier: u32, mode: u32, governor: u32, conserving: u32) -> u32 {
    compute_profile(
        HardwareTier::from_code(tier as u8),
        AdaptiveMode::from_code(mode as u8),
        governor.min(3) as u8,
        conserving != 0,
    )
    .render_scale_pct
}

#[no_mangle]
pub extern "C" fn sc_adaptive_fps(tier: u32, mode: u32, governor: u32, conserving: u32, requested: u32) -> u32 {
    compute_profile(
        HardwareTier::from_code(tier as u8),
        AdaptiveMode::from_code(mode as u8),
        governor.min(3) as u8,
        conserving != 0,
    )
    .effective_fps(requested)
}

#[no_mangle]
pub extern "C" fn sc_crossfade_allowed(tier: u32, mode: u32, governor: u32, conserving: u32) -> u32 {
    compute_profile(
        HardwareTier::from_code(tier as u8),
        AdaptiveMode::from_code(mode as u8),
        governor.min(3) as u8,
        conserving != 0,
    )
    .allow_crossfade as u32
}

#[no_mangle]
pub extern "C" fn sc_hud_refresh_ms(tier: u32, mode: u32, governor: u32, conserving: u32) -> u32 {
    compute_profile(
        HardwareTier::from_code(tier as u8),
        AdaptiveMode::from_code(mode as u8),
        governor.min(3) as u8,
        conserving != 0,
    )
    .hud_min_refresh_ms
}

#[no_mangle]
pub extern "C" fn sc_clamped_width(tier: u32, mode: u32, governor: u32, conserving: u32, width: u32, height: u32) -> u32 {
    compute_profile(
        HardwareTier::from_code(tier as u8),
        AdaptiveMode::from_code(mode as u8),
        governor.min(3) as u8,
        conserving != 0,
    )
    .clamped_dimensions(width, height)
    .0
}

#[no_mangle]
pub extern "C" fn sc_clamped_height(tier: u32, mode: u32, governor: u32, conserving: u32, width: u32, height: u32) -> u32 {
    compute_profile(
        HardwareTier::from_code(tier as u8),
        AdaptiveMode::from_code(mode as u8),
        governor.min(3) as u8,
        conserving != 0,
    )
    .clamped_dimensions(width, height)
    .1
}

#[no_mangle]
pub extern "C" fn sc_clock_refresh_ms(mode: u32, tier: u32, show_seconds: u32, has_effects: u32, requested_fps: u32) -> u32 {
    clock_optimizer_plan(
        OptimizerMode::from_code(mode as u8),
        HardwareTier::from_code(tier as u8),
        show_seconds != 0,
        has_effects != 0,
        requested_fps,
    )
    .clock_refresh_ms
}

#[no_mangle]
pub extern "C" fn sc_effect_fps(mode: u32, tier: u32, show_seconds: u32, has_effects: u32, requested_fps: u32) -> u32 {
    clock_optimizer_plan(
        OptimizerMode::from_code(mode as u8),
        HardwareTier::from_code(tier as u8),
        show_seconds != 0,
        has_effects != 0,
        requested_fps,
    )
    .effect_fps
}

#[no_mangle]
pub extern "C" fn sc_effect_density_pct(mode: u32, tier: u32, show_seconds: u32, has_effects: u32, requested_fps: u32) -> u32 {
    clock_optimizer_plan(
        OptimizerMode::from_code(mode as u8),
        HardwareTier::from_code(tier as u8),
        show_seconds != 0,
        has_effects != 0,
        requested_fps,
    )
    .effect_density_pct
}

#[no_mangle]
pub extern "C" fn sc_cache_clock_layer(mode: u32, tier: u32, show_seconds: u32, has_effects: u32, requested_fps: u32) -> u32 {
    clock_optimizer_plan(
        OptimizerMode::from_code(mode as u8),
        HardwareTier::from_code(tier as u8),
        show_seconds != 0,
        has_effects != 0,
        requested_fps,
    )
    .cache_clock_layer as u32
}

#[no_mangle]
pub extern "C" fn sc_step_playlist(current: u32, count: u32, direction: i32) -> u32 {
    step_playlist(current as usize, count as usize, direction) as u32
}

#[no_mangle]
pub extern "C" fn sc_optimized_width(width: u32, height: u32, tier: u32, mode: u32) -> u32 {
    optimized_dimensions(
        width,
        height,
        HardwareTier::from_code(tier as u8),
        AdaptiveMode::from_code(mode as u8),
    )
    .0
}

#[no_mangle]
pub extern "C" fn sc_optimized_height(width: u32, height: u32, tier: u32, mode: u32) -> u32 {
    optimized_dimensions(
        width,
        height,
        HardwareTier::from_code(tier as u8),
        AdaptiveMode::from_code(mode as u8),
    )
    .1
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tiers_follow_hardware_facts() {
        assert_eq!(classify_tier(2, 8192, 2048, 4096, 12, false, true), HardwareTier::Legacy);
        assert_eq!(classify_tier(8, 16384, 4096, 8192, 12, false, true), HardwareTier::Modern);
        assert_eq!(classify_tier(4, 8192, 1024, 2048, 11, false, true), HardwareTier::Standard);
    }

    #[test]
    fn eco_profile_is_lightweight() {
        let p = compute_profile(HardwareTier::Legacy, AdaptiveMode::Auto, 3, false);
        assert!(p.render_scale_pct <= 70);
        assert!(p.effective_fps(0) <= 20);
        assert!(p.allow_crossfade == false);
    }

    #[test]
    fn clock_optimizer_low_power() {
        let plan = clock_optimizer_plan(OptimizerMode::LowPower, HardwareTier::Standard, false, true, 60);
        assert_eq!(plan.clock_refresh_ms, 60_000);
        assert_eq!(plan.effect_fps, 10);
        assert!(plan.cache_clock_layer);
    }

    #[test]
    fn dimensions_clamp_to_budget() {
        let p = compute_profile(HardwareTier::Legacy, AdaptiveMode::Auto, 1, false);
        let (w, h) = p.clamped_dimensions(3840, 2160);
        assert!(w <= 1280 && h <= 720);
    }
}
