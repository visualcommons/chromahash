//! The images the vectors encode.

pub fn solid_image(w: u32, h: u32, r: u8, g: u8, b: u8, a: u8) -> Vec<u8> {
    let n = (w * h) as usize;
    let mut rgba = vec![0u8; n * 4];
    for i in 0..n {
        rgba[i * 4] = r;
        rgba[i * 4 + 1] = g;
        rgba[i * 4 + 2] = b;
        rgba[i * 4 + 3] = a;
    }
    rgba
}

pub fn gradient_image(w: u32, h: u32) -> Vec<u8> {
    let mut rgba = vec![0u8; (w * h * 4) as usize];
    for y in 0..h {
        for x in 0..w {
            let tx = x as f64 / (w - 1).max(1) as f64;
            let ty = y as f64 / (h - 1).max(1) as f64;
            let idx = ((y * w + x) * 4) as usize;
            rgba[idx] = (tx * 255.0) as u8;
            rgba[idx + 1] = ((1.0 - tx) * ty * 255.0) as u8;
            rgba[idx + 2] = ((1.0 - ty) * 255.0) as u8;
            rgba[idx + 3] = 255;
        }
    }
    rgba
}

/// From the greenest to the reddest colour of the source, over a green that
/// falls. In a wide gamut, most of it lies outside sRGB.
pub fn vivid_ramp(w: u32, h: u32) -> Vec<u8> {
    let mut rgba = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        for x in 0..w {
            let t = (x * 255 / (w - 1).max(1)) as u8;
            rgba.extend_from_slice(&[t, 255 - t, (y * 60 / h) as u8, 255]);
        }
    }
    rgba
}

/// Red→blue gradient along the long axis of a 1-px-wide/tall strip.
pub fn strip_gradient(w: u32, h: u32) -> Vec<u8> {
    let n = (w * h) as usize;
    let mut rgba = vec![0u8; n * 4];
    for i in 0..n {
        let t = i as f64 / (n - 1).max(1) as f64;
        rgba[i * 4] = (255.0 * (1.0 - t)) as u8;
        rgba[i * 4 + 2] = (255.0 * t) as u8;
        rgba[i * 4 + 3] = 255;
    }
    rgba
}

/// A colour ramp under an alpha that rises and falls across the image,
/// so every channel of an alpha hash carries low-frequency AC. (A 1-px
/// checkerboard leaves them all at the centre code.)
pub fn alpha_ramp(w: u32, h: u32) -> Vec<u8> {
    let mut rgba = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        for x in 0..w {
            let t = x * 255 / w.max(1);
            let tri = if 2 * x < w {
                2 * x * 255 / w
            } else {
                (2 * (w - x)) * 255 / w
            };
            rgba.extend_from_slice(&[
                t as u8,
                (255 - t) as u8,
                (y * 255 / h.max(1)) as u8,
                tri.min(255) as u8,
            ]);
        }
    }
    rgba
}

pub fn checkerboard_alpha(w: u32, h: u32) -> Vec<u8> {
    let mut rgba = vec![0u8; (w * h * 4) as usize];
    for y in 0..h {
        for x in 0..w {
            let idx = ((y * w + x) * 4) as usize;
            if (x + y) % 2 == 0 {
                rgba[idx] = 255;
                rgba[idx + 1] = 0;
                rgba[idx + 2] = 0;
                rgba[idx + 3] = 255;
            } else {
                rgba[idx] = 0;
                rgba[idx + 1] = 0;
                rgba[idx + 2] = 255;
                rgba[idx + 3] = 0;
            }
        }
    }
    rgba
}
