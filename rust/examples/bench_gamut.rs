//! Time the built-in decoder against the `gamut` feature.
//!
//!   cargo run --release --example bench_gamut --features gamut
//!
//! Both paths run in one process and take turns, so a slow moment of the machine
//! hits both. Read the ratio; the times depend on the machine.

use std::hint::black_box;
use std::time::Instant;

use chromahash::gamut::RgbGamut;
use chromahash::{ChromaHash, Gamut, MAX_TIER, OutputGamut};

const ROUNDS: usize = 200;
const DECODES_PER_ROUND: u32 = 20;

fn micros(mut decode: impl FnMut()) -> f64 {
    let start = Instant::now();
    for _ in 0..DECODES_PER_ROUND {
        decode();
    }
    start.elapsed().as_secs_f64() * 1e6 / f64::from(DECODES_PER_ROUND)
}

fn quantile(sorted: &[f64], q: f64) -> f64 {
    sorted[((sorted.len() - 1) as f64 * q).round() as usize]
}

/// A picture with some detail in every channel.
fn picture(w: u32, h: u32) -> Vec<u8> {
    let mut rgba = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        for x in 0..w {
            let wave = ((x * y) as f64 / 300.0).sin() * 60.0;
            let (r, g) = (x * 255 / w, y * 255 / h);
            rgba.extend_from_slice(&[r as u8, g as u8, (128.0 + wave) as u8, 255]);
        }
    }
    rgba
}

fn main() {
    let rgba = picture(256, 256);
    println!("{{\n  \"rounds\": {ROUNDS},\n  \"cases\": [");
    let paths = [
        ("sRGB 8-bit", RgbGamut::Srgb, false),
        ("BT.2020 16-bit", RgbGamut::Bt2020, true),
    ];
    let mut lines = Vec::new();
    for tier in 0..=MAX_TIER {
        let hash = ChromaHash::encode_with_quality(256, 256, &rgba, Gamut::Srgb, tier);
        for (name, gamut, deep) in paths {
            let built_in = || {
                black_box(black_box(&hash).decode_to(OutputGamut::Srgb));
            };
            let feature = || {
                let image = black_box(&hash).decode_oklab();
                if deep {
                    let _ = black_box(image.to_rgba16(gamut));
                } else {
                    let _ = black_box(image.to_rgba8(gamut));
                }
            };
            micros(built_in);
            micros(feature);
            let mut base = Vec::new();
            let mut ratios = Vec::new();
            for round in 0..ROUNDS {
                // Swap who goes first, so neither always finds a warm cache.
                let (a, b) = if round % 2 == 0 {
                    let a = micros(built_in);
                    (a, micros(feature))
                } else {
                    let b = micros(feature);
                    (micros(built_in), b)
                };
                base.push(a);
                ratios.push(b / a);
            }
            base.sort_by(f64::total_cmp);
            ratios.sort_by(f64::total_cmp);
            lines.push(format!(
                "    {{ \"tier\": {tier}, \"output\": \"{name}\", \"built_in_us\": {:.1}, \"ratio\": {:.2}, \"ratio_p10\": {:.2}, \"ratio_p90\": {:.2} }}",
                quantile(&base, 0.5),
                quantile(&ratios, 0.5),
                quantile(&ratios, 0.1),
                quantile(&ratios, 0.9),
            ));
        }
    }
    println!("{}\n  ]\n}}", lines.join(",\n"));
}
