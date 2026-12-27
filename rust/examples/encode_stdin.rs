//! The command line driver the comparison and benchmark tools call. Every
//! language has one with the same commands.

use chromahash::{
    BatchEncoder, COMPACT_TIER, ChromaHash, DEFAULT_TIER, Gamut, ImageInput, MAX_TIER,
};
use std::io::{self, Read, Write};
use std::sync::Arc;

fn usage() -> ! {
    eprintln!("Usage:");
    eprintln!("  encode_stdin encode <width> <height> <gamut>");
    eprintln!("  encode_stdin decode [max_width max_height]");
    eprintln!("  encode_stdin average-color");
    eprintln!("  encode_stdin batch-encode <width> <height> <gamut> <count>");
    eprintln!("  encode_stdin batch-decode <count>");
    eprintln!("  encode_stdin bench-encode <width> <height> <gamut> <iters>");
    eprintln!("  encode_stdin bench-decode <iters> [max_width max_height]");
    eprintln!("  encode_stdin bench-batch <width> <height> <gamut> <count>");
    eprintln!("  encode_stdin bench-info");
    eprintln!();
    eprintln!("Quality: set CHROMAHASH_TIER=0..={MAX_TIER} to pick the quality tier.");
    eprintln!("{COMPACT_TIER} is 21 bytes and {DEFAULT_TIER}, the default, is 32.");
    eprintln!("Output gamut: set CHROMAHASH_OUT to displayp3 or adobergb.");
    eprintln!();
    eprintln!("Bench loop: CHROMAHASH_BENCH_REPS (default 1) timed blocks, each");
    eprintln!("preceded by a shared warmup of CHROMAHASH_BENCH_WARMUP_MS (default 0,");
    eprintln!("meaning a single warmup iteration). One mean-ns/op line per block on stdout.");
    std::process::exit(1);
}

/// Quality tier from `CHROMAHASH_TIER` (default [`DEFAULT_TIER`]).
fn tier_from_env() -> u8 {
    match std::env::var("CHROMAHASH_TIER") {
        Ok(s) => {
            let tier: u8 = s.parse().unwrap_or_else(|_| {
                eprintln!("CHROMAHASH_TIER: invalid tier '{s}'");
                std::process::exit(1);
            });
            if !chromahash::is_valid_tier(tier) {
                eprintln!("CHROMAHASH_TIER: tier {tier} is not a valid code (0..={MAX_TIER})");
                std::process::exit(1);
            }
            tier
        }
        Err(_) => DEFAULT_TIER,
    }
}

/// Output gamut from `CHROMAHASH_OUT` (default sRGB).
fn output_from_env() -> Gamut {
    match std::env::var("CHROMAHASH_OUT").as_deref() {
        Ok("displayp3") => Gamut::DisplayP3,
        Ok("adobergb") => Gamut::AdobeRgb,
        _ => Gamut::Srgb,
    }
}

/// Read a whole hash from stdin and validate it.
fn read_hash_from_stdin() -> ChromaHash {
    let mut buf = Vec::new();
    io::stdin()
        .read_to_end(&mut buf)
        .expect("failed to read hash from stdin");
    ChromaHash::from_bytes(&buf).unwrap_or_else(|e| {
        eprintln!("invalid chromahash on stdin: {e}");
        std::process::exit(1);
    })
}

fn parse_gamut(s: &str) -> Gamut {
    match s {
        "srgb" => Gamut::Srgb,
        "displayp3" => Gamut::DisplayP3,
        "adobergb" => Gamut::AdobeRgb,
        "bt2020" => Gamut::Bt2020,
        "prophoto" => Gamut::ProPhotoRgb,
        other => {
            eprintln!("unknown gamut: {other}");
            std::process::exit(1);
        }
    }
}

/// How many timed blocks to run, and how long to warm up first.
///
/// Warmup is **time-based, not count-based**: this contract is shared with six
/// other language harnesses, and a fixed iteration count is either useless for
/// Rust (~50 us/encode) or minutes for Python (~5 ms/encode).
///
/// The defaults are one timed block after a single warmup iteration, which is
/// what the comparison harness wants. The benchmark driver asks for more.
struct BenchCfg {
    reps: u32,
    warmup_ms: u64,
}

fn bench_cfg() -> BenchCfg {
    fn env_u64(key: &str, default: u64) -> u64 {
        match std::env::var(key) {
            Ok(s) => s.parse().unwrap_or_else(|_| {
                eprintln!("{key}: invalid value '{s}'");
                std::process::exit(1);
            }),
            Err(_) => default,
        }
    }
    BenchCfg {
        reps: env_u64("CHROMAHASH_BENCH_REPS", 1).max(1) as u32,
        warmup_ms: env_u64("CHROMAHASH_BENCH_WARMUP_MS", 0),
    }
}

/// Warm up for `warmup_ms`, then run `reps` timed blocks of `iters` iterations,
/// printing one mean-ns/op line per block to stdout.
///
/// `op` returns one result-derived byte, which is folded into an accumulator
/// reported on stderr. Consuming a byte of every result is what keeps the work
/// from being optimized away; `black_box` alone on a discarded value is not
/// enough of a guarantee to share with six other languages.
fn run_bench(iters: u32, mut op: impl FnMut() -> u8) {
    let cfg = bench_cfg();
    let mut acc: u64 = 0;

    // Always at least one iteration, so the input is validated before the first
    // timed block.
    let warm_start = std::time::Instant::now();
    loop {
        acc = acc.wrapping_add(u64::from(std::hint::black_box(op())));
        if warm_start.elapsed().as_millis() >= u128::from(cfg.warmup_ms) {
            break;
        }
    }

    for _ in 0..cfg.reps {
        let start = std::time::Instant::now();
        for _ in 0..iters {
            acc = acc.wrapping_add(u64::from(std::hint::black_box(op())));
        }
        let ns_per_op = start.elapsed().as_nanos() / u128::from(iters.max(1));
        println!("{ns_per_op}");
    }

    eprintln!("checksum={acc:x}");
    eprintln!("iters={iters}");
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 2 {
        usage();
    }

    match args[1].as_str() {
        "encode" => {
            if args.len() != 5 {
                eprintln!("Usage: encode_stdin encode <width> <height> <gamut>");
                std::process::exit(1);
            }
            let w: u32 = args[2].parse().expect("invalid width");
            let h: u32 = args[3].parse().expect("invalid height");
            let gamut = parse_gamut(&args[4]);

            let expected_len = (w as usize) * (h as usize) * 4;
            let mut rgba = vec![0u8; expected_len];
            io::stdin()
                .read_exact(&mut rgba)
                .expect("failed to read RGBA from stdin");

            let hash = ChromaHash::encode_with_quality(w, h, &rgba, gamut, tier_from_env());
            io::stdout()
                .write_all(hash.as_bytes())
                .expect("failed to write hash");
        }
        "decode" => {
            if args.len() != 2 && args.len() != 4 {
                eprintln!("Usage: encode_stdin decode [max_width max_height]");
                std::process::exit(1);
            }
            let ch = read_hash_from_stdin();
            let out_gamut = output_from_env();
            let (w, h, rgba) = if args.len() == 4 {
                let max_w: u32 = args[2].parse().expect("invalid max_width");
                let max_h: u32 = args[3].parse().expect("invalid max_height");
                ch.decode_capped_to(max_w, max_h, out_gamut)
            } else {
                ch.decode_to(out_gamut)
            };
            let header = format!("{w} {h}\n");
            io::stdout()
                .write_all(header.as_bytes())
                .expect("failed to write header");
            io::stdout().write_all(&rgba).expect("failed to write RGBA");
        }
        "average-color" => {
            let rgba = read_hash_from_stdin().average_color();
            io::stdout()
                .write_all(&rgba)
                .expect("failed to write average color");
        }
        "batch-encode" => {
            // Read one image, encode it `count` times through the parallel
            // BatchEncoder. Used to benchmark bulk throughput.
            if args.len() != 6 {
                eprintln!("Usage: encode_stdin batch-encode <width> <height> <gamut> <count>");
                std::process::exit(1);
            }
            let w: u32 = args[2].parse().expect("invalid width");
            let h: u32 = args[3].parse().expect("invalid height");
            let gamut = parse_gamut(&args[4]);
            let count: usize = args[5].parse().expect("invalid count");

            let expected_len = (w as usize) * (h as usize) * 4;
            let mut rgba = vec![0u8; expected_len];
            io::stdin()
                .read_exact(&mut rgba)
                .expect("failed to read RGBA from stdin");
            let rgba: Arc<[u8]> = Arc::from(rgba);
            let tier = tier_from_env();

            let items: Vec<ImageInput> = (0..count)
                .map(|_| ImageInput {
                    w,
                    h,
                    rgba: Arc::clone(&rgba),
                    gamut,
                    quality: tier,
                })
                .collect();

            let encoder = BatchEncoder::new();
            let hashes = encoder.encode_batch(&items);
            // Write one result-derived byte so the work cannot be optimized away.
            io::stdout()
                .write_all(&[hashes[0].as_bytes()[0]])
                .expect("failed to write checksum");
        }
        "bench-encode" => {
            // In-process encode timing: read one image, loop `iters` times, print
            // the mean nanoseconds per encode to stdout. The comparison harness
            // uses this so ChromaHash timing excludes process-spawn overhead and
            // is measured on the same terms as the in-process npm formats.
            if args.len() != 6 {
                eprintln!("Usage: encode_stdin bench-encode <width> <height> <gamut> <iters>");
                std::process::exit(1);
            }
            let w: u32 = args[2].parse().expect("invalid width");
            let h: u32 = args[3].parse().expect("invalid height");
            let gamut = parse_gamut(&args[4]);
            let iters: u32 = args[5].parse().expect("invalid iters");

            let expected_len = (w as usize) * (h as usize) * 4;
            let mut rgba = vec![0u8; expected_len];
            io::stdin()
                .read_exact(&mut rgba)
                .expect("failed to read RGBA from stdin");
            let tier = tier_from_env();

            run_bench(iters, || {
                let hash = ChromaHash::encode_with_quality(w, h, &rgba, gamut, tier);
                hash.as_bytes()[0]
            });
        }
        "bench-decode" => {
            // In-process decode timing: read one hash, loop `iters` times, print
            // the mean nanoseconds per decode to stdout. Optional max dims use the
            // capped decode path (same as `decode [max_w max_h]`).
            if args.len() != 3 && args.len() != 5 {
                eprintln!("Usage: encode_stdin bench-decode <iters> [max_width max_height]");
                std::process::exit(1);
            }
            let iters: u32 = args[2].parse().expect("invalid iters");
            let ch = read_hash_from_stdin();
            let out_gamut = output_from_env();
            let cap = if args.len() == 5 {
                let max_w: u32 = args[3].parse().expect("invalid max_width");
                let max_h: u32 = args[4].parse().expect("invalid max_height");
                Some((max_w, max_h))
            } else {
                None
            };
            let run = || match cap {
                Some((mw, mh)) => ch.decode_capped_to(mw, mh, out_gamut),
                None => ch.decode_to(out_gamut),
            };

            run_bench(iters, || {
                let (dw, dh, rgba) = run();
                rgba[0] ^ (dw as u8) ^ (dh as u8)
            });
        }
        "bench-batch" => {
            // In-process batch throughput: build `count` items from one image and
            // time whole BatchEncoder::encode_batch calls. Reported per *batch*,
            // so the driver divides by count itself — a batch is the unit that
            // scales with cores, and conflating it with per-op cost is what made
            // the old "bulk per-op" column compare threading models rather than
            // algorithms.
            //
            // CHROMAHASH_BATCH_THREADS pins the pool size (0 = default, 1 = the
            // serial baseline), which is how the thread-scaling sweep is driven.
            if args.len() != 6 {
                eprintln!("Usage: encode_stdin bench-batch <width> <height> <gamut> <count>");
                std::process::exit(1);
            }
            let w: u32 = args[2].parse().expect("invalid width");
            let h: u32 = args[3].parse().expect("invalid height");
            let gamut = parse_gamut(&args[4]);
            let count: usize = args[5].parse().expect("invalid count");

            let expected_len = (w as usize) * (h as usize) * 4;
            let mut rgba = vec![0u8; expected_len];
            io::stdin()
                .read_exact(&mut rgba)
                .expect("failed to read RGBA from stdin");
            let rgba: Arc<[u8]> = Arc::from(rgba);
            let tier = tier_from_env();

            let items: Vec<ImageInput> = (0..count)
                .map(|_| ImageInput {
                    w,
                    h,
                    rgba: Arc::clone(&rgba),
                    gamut,
                    quality: tier,
                })
                .collect();

            let threads: usize = match std::env::var("CHROMAHASH_BATCH_THREADS") {
                Ok(s) => s.parse().unwrap_or_else(|_| {
                    eprintln!("CHROMAHASH_BATCH_THREADS: invalid value '{s}'");
                    std::process::exit(1);
                }),
                Err(_) => 0,
            };
            let encoder = if threads > 0 {
                BatchEncoder::with_threads(threads)
            } else {
                BatchEncoder::new()
            };

            // One batch is one "iteration": pass iters=1 so the printed number is
            // nanoseconds per batch.
            run_bench(1, || encoder.encode_batch(&items)[0].as_bytes()[0]);
        }
        "bench-info" => {
            // Report what this build actually is, so a timing run records which
            // vector backend produced it rather than leaving the reader to guess.
            //
            // The backend predicate below MIRRORS `dispatch` in rust/src/simd/mod.rs
            // (AVX2, else SSE2, else scalar). It is duplicated rather than exported
            // because reporting a diagnostic is not worth widening the core's
            // public API; if that dispatch order changes, change it here too.
            let simd_feature = cfg!(feature = "simd");
            let backend = if !simd_feature {
                "scalar"
            } else if cfg!(any(target_arch = "x86", target_arch = "x86_64")) {
                #[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
                {
                    if std::is_x86_feature_detected!("avx2") {
                        "avx2"
                    } else if std::is_x86_feature_detected!("sse2") {
                        "sse2"
                    } else {
                        "scalar"
                    }
                }
                #[cfg(not(any(target_arch = "x86", target_arch = "x86_64")))]
                {
                    "scalar"
                }
            } else if cfg!(target_arch = "aarch64") {
                "neon"
            } else if cfg!(all(target_arch = "wasm32", target_feature = "simd128")) {
                "simd128"
            } else {
                "scalar"
            };
            println!("runtime=rust");
            println!("simd={backend}");
            println!("feature_simd={}", u8::from(simd_feature));
            println!("arch={}", std::env::consts::ARCH);
            println!(
                "threads={}",
                std::thread::available_parallelism().map_or(0, |n| n.get())
            );
        }
        "batch-decode" => {
            // No batch decode API exists; loop the single decode `count` times.
            if args.len() != 3 {
                eprintln!("Usage: encode_stdin batch-decode <count>");
                std::process::exit(1);
            }
            let count: usize = args[2].parse().expect("invalid count");
            let ch = read_hash_from_stdin();
            let mut acc = 0u8;
            for _ in 0..count {
                let (_w, _h, rgba) = ch.decode();
                acc ^= rgba[0];
            }
            io::stdout()
                .write_all(&[acc])
                .expect("failed to write checksum");
        }
        _ => usage(),
    }
}
