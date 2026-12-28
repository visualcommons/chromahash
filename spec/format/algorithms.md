# Transparency, encoding and decoding

## 9. Transparency

An image has alpha if any pixel's alpha is below 255. Then `hasAlpha` is 1 and
opacity is a fourth channel, transformed like the others.

Before the transform, every pixel's colour is blended toward the image's mean
colour by its transparency:

```
mean  = sum(alpha * lab) / sum(alpha)         0 if nothing is visible
colour = mean * (1 - alpha) + alpha * lab
```

Transparent areas then add no detail of their own.

## 10. Encoding

### 10.1 Input

Width and height of at least 1, 8-bit RGBA pixels with straight alpha, a source
gamut, and a tier. The encoder reads the full-size image. Shrinking it first is
allowed, but gives a different hash.

### 10.2 Steps

1. Convert every pixel to OKLAB (§4.2) and blend for transparency (§9). Sums run
   in pixel order: rows from the top, and each row from the left.
2. Compute the aspect byte (§8.1) and the selection order (§6.2).
3. Transform L, a and b, and opacity if present (§6.1), over the selected
   frequencies. Frequencies the source cannot hold are 0 (§6.3).
4. Choose the three mean codes together (§10.3).
5. Choose each channel's scale code and coefficient codes (§7.2, §7.3).
6. Write byte 0, the aspect byte and the other fields in the order of §3.

### 10.3 Choosing the mean

Rounding L, a and b separately can miss the closest colour, because the decoder
clamps colours outside its gamut. The encoder tries all 27 neighbours:

```
shown(L, a, b) = gamma(clamp(linear sRGB of (clamp(L, 0, 1), a, b), 0, 1))

target = shown(mean)
for dL in [0, -1, +1]:
    for da in [0, -1, +1]:
        for db in [0, -1, +1]:
            codes = (clamp(L0 + dL, 0, 127), clamp(a0 + da, 1, 127), clamp(b0 + db, 1, 127))
            error = squared distance between shown(decode(codes)) and target
            keep codes if error is strictly smaller than the best so far
```

`L0`, `a0` and `b0` are the codes of §7.1.

## 11. Decoding

### 11.1 Steps

1. Validate the hash (§2.6).
2. Read the header and dequantize the means and scales (§7.1, §7.2).
3. Compute the natural size (§8.2) and the selection order (§6.2).
4. Read each channel's codes. A coefficient is `dequantize(code) * scale`.
5. Drop the coefficients the render cannot hold (§6.4).
6. For each pixel, evaluate each channel (§6.1), adding coefficients in
   selection order. Clamp L to 0–1, convert to linear light in the output gamut
   (§4.2), clamp each channel to 0–1, and look up the 8-bit level (§12.6).
   Alpha is `round(255 * clamp(opacity, 0, 1))`, or 255 without `hasAlpha`.

### 11.2 Average colour

The mean codes alone give the average colour: convert `(clamp(L, 0, 1), a, b)`
as in step 6, always to sRGB. Alpha is `round(255 * mean opacity)`.

### 11.3 Smaller renders

A decoder SHOULD offer a render capped to a maximum width and height. Its size
is `(min(W, maxW), min(H, maxH))`, so it never upscales. §6.4 makes it a softer
picture rather than an aliased one.
