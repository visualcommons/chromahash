# Constants and portable arithmetic

## 12. Constants

Every constant and matrix is in [`constants.py`](../constants.py). The values
that appear in this text are copies of them.

### 12.6 Portable functions

Platforms' own `log`, `pow`, `cos` and `cbrt` differ in the last bit, and that is
enough to change a code. Implementations MUST use the methods below. The
reference is [`rust/src/math_utils.rs`](../../rust/src/math_utils.rs).

**Natural logarithm.** Halve or double `x` until `1 <= m < 2`, counting `e`.

```
u    = (m - 1) / (m + 1)
term = sum = u
for k in 1 .. 21:
    term = term * u^2
    sum  = sum + term / (2k + 1)
ln(x) = 2 * sum + e * 0.6931471805599453
```

`ln(1)` is exactly 0.

**Exponential and power.**

```
k    = floor(x / 0.6931471805599453 + 0.5)
r    = x - k * 0.6931471805599453
term = sum = 1
for i in 1 .. 26:
    term = term * (r / i)
    sum  = sum + term
exp(x) = sum, doubled k times or halved -k times

pow(b, e) = exp(e * ln(b))
```

`pow` is exactly 0 for base 0, and exactly 1 for exponent 0 or base 1.

**Cosine.** Reduce `|x|` to `0 .. 2 pi`, then use `cos(2 pi - x) = cos(x)` and
`cos(pi - x) = -cos(x)` to reach `0 .. pi / 2`. There, evaluate the Taylor
polynomial of degree 16 in Horner form. The transform's angle is computed as
`((pi / size) * frequency) * (position + 0.5)`.

**Transform, when encoding.** The sums of §6.1 run along each row and then down
the columns. §10.4's `decode` goes the other way, on the grid:

```
row(cx, y)  = sum over x of value(x, y) * cos_x(cx, x)
F(cx, cy)   = (sum over y of row(cx, y) * cos_y(cy, y)) / (w * h)

part(cx, y) = sum, in selection order, over the coefficients with this cx
              of (F * (cx > 0 ? 2 : 1) * (cy > 0 ? 2 : 1)) * cos_y(cy, y)
value(x, y) = mean + sum over ascending cx of part(cx, y) * cos_x(cx, x)
```

The last sum starts from the mean. A decoder instead evaluates each pixel on its
own (§11.1).

**Cube root.** Three Halley steps from a seed made from the bits of `|x|`:

```
seed = (bits(|x|) - (1023 << 52)) / 3 + (1023 << 52)      signed 64-bit, toward zero
y    = double with those bits
repeat 3 times:
    y3 = y * y * y
    y  = y * (y3 + 2 * |x|) / (2 * y3 + |x|)
```

The sign of `x` is restored at the end, and `cbrt(0)` is 0. Languages without
64-bit integers can call WebAssembly, or skip encoding, which is the only user.

**Linear light to 8 bits.** Decoders use a table of 4096 entries, so the result
does not depend on the last bits of the sum:

```
table[i]  = round(clamp(gamma(i / 4095), 0, 1) * 255)
level(x)  = table[round(x * 4095)]
```

**Bit fields.** Bit `i` of a field at offset `p` is bit `(p + i) mod 8` of byte
`floor((p + i) / 8)`.
