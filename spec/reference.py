"""The format, written from `spec/format/` and nothing else.

`validate.py` runs this against the shared test vectors, so the text cannot
drift from what the implementations do. It is for reading, not for use: it
favours short and literal over fast. Section numbers refer to the text.
"""

import math
import struct
from collections.abc import Callable, Sequence

import constants as c
from selection import decode_output_size, round_half_away_from_zero, select_coefficients

Vector = Sequence[float]

LN2 = 0.6931471805599453


def clamp(x: float, low: float, high: float) -> float:
    return max(low, min(high, x))


# --- 12.6 Portable functions ---


def ln(x: float) -> float:
    if x == 1.0:
        return 0.0
    m, e = x, 0
    while m >= 2.0:
        m, e = m / 2.0, e + 1
    while m < 1.0:
        m, e = m * 2.0, e - 1
    u = (m - 1.0) / (m + 1.0)
    term = total = u
    for k in range(1, 21):
        term *= u * u
        total += term / (2 * k + 1)
    return 2.0 * total + e * LN2


def exp(x: float) -> float:
    k = math.floor(x / LN2 + 0.5)
    r = x - k * LN2
    term = total = 1.0
    for i in range(1, 26):
        term *= r / i
        total += term
    for _ in range(abs(k)):
        total = total * 2.0 if k > 0 else total / 2.0
    return total


def power(base: float, exponent: float) -> float:
    if base == 0.0:
        return 0.0
    if exponent == 0.0 or base == 1.0:
        return 1.0
    return exp(exponent * ln(base))


def cos(x: float) -> float:
    x = abs(x)
    if x >= math.tau:
        x -= math.floor(x / math.tau) * math.tau
    if x > math.pi:
        x = math.tau - x
    negate = x > math.pi / 2
    if negate:
        x = math.pi - x
    result = 1.0 / math.factorial(16)
    for i in range(7, -1, -1):
        result = (-1.0) ** i / math.factorial(2 * i) + x * x * result
    return -result if negate else result


def cbrt(x: float) -> float:
    if x == 0.0:
        return 0.0
    size, bias = abs(x), 1023 << 52
    offset = struct.unpack("<q", struct.pack("<d", size))[0] - bias
    seed = (abs(offset) // 3) * (1 if offset >= 0 else -1) + bias
    y = struct.unpack("<d", struct.pack("<q", seed))[0]
    for _ in range(3):
        y3 = y * y * y
        y = y * (y3 + 2.0 * size) / (2.0 * y3 + size)
    return -y if x < 0.0 else y


# --- 4 and 5 Colour ---


def transform(matrix: Sequence[Vector], v: Vector) -> list[float]:
    return [row[0] * v[0] + row[1] * v[1] + row[2] * v[2] for row in matrix]


def srgb_to_linear(x: float) -> float:
    return x / 12.92 if x <= 0.04045 else power((x + 0.055) / 1.055, 2.4)


def linear_to_srgb(x: float) -> float:
    return 12.92 * x if x <= 0.0031308 else 1.055 * power(x, 1 / 2.4) - 0.055


def pq_to_linear(x: float) -> float:
    n = power(x, 1 / 78.84375)
    ratio = max(n - 0.8359375, 0.0) / (18.8515625 - 18.6875 * n)
    light = power(ratio, 1 / 0.1593017578125) * 10000.0 / 203.0
    return light / (1.0 + light)


SOURCES: dict[str, tuple[Callable[[float], float], list]] = {
    "sRGB": (srgb_to_linear, c.M1_SRGB),
    "Display P3": (srgb_to_linear, c.M1_DISPLAY_P3),
    "Adobe RGB": (lambda x: power(x, 2.2), c.M1_ADOBE_RGB),
    "BT.2020": (pq_to_linear, c.M1_BT2020),
    "ProPhoto RGB": (lambda x: power(x, 1.8), c.M1_PROPHOTO_RGB),
}


def shown_linear(lab: Vector) -> list[float]:
    """The clamped linear sRGB a decoder shows for an OKLAB colour."""
    lms = transform(c.M2_INV, (clamp(lab[0], 0.0, 1.0), lab[1], lab[2]))
    return [clamp(v, 0.0, 1.0) for v in transform(c.M1_INV_SRGB, [v * v * v for v in lms])]


# --- 6 Transform ---


def cosines(size: int) -> list[list[float]]:
    return [
        [cos(math.pi / size * freq * (at + 0.5)) for at in range(size)]
        for freq in range(size)
    ]


def forward(plane: Vector, w: int, h: int, order: list, cos_x: list, cos_y: list):
    """The channel's mean and coefficients (6.1), with 6.3 and 7.2's zeroes."""
    ac = []
    for cx, cy in order:
        total = 0.0
        if cx < w and cy < h:
            for i, value in enumerate(plane):
                total += value * cos_x[cx][i % w] * cos_y[cy][i // w]
        ac.append(total / (w * h))
    if max(map(abs, ac)) < 1e-10:
        ac = [0.0] * len(ac)
    return sequential_sum(plane) / (w * h), ac


def sequential_sum(values: Vector) -> float:
    """Unlike `sum`, which compensates for rounding in recent Pythons."""
    total = 0.0
    for v in values:
        total += v
    return total


# --- 7 Codes ---


def unit_code(value: float, bits: int) -> int:
    return round_half_away_from_zero(((1 << bits) - 1) * clamp(value, 0.0, 1.0))


def unit_value(code: int, bits: int) -> float:
    return code / ((1 << bits) - 1)


def chroma_code(value: float, limit: float) -> int:
    return round_half_away_from_zero(64.0 + 63.0 * clamp(value / limit, -1.0, 1.0))


def mean_values(codes: Sequence[int]) -> tuple[float, float, float]:
    return (
        codes[0] / 127,
        (codes[1] - 64) / 63 * c.MAX_CHROMA_A,
        (codes[2] - 64) / 63 * c.MAX_CHROMA_B,
    )


def quantize(value: float, bits: int, mu: int) -> int:
    top = (1 << bits) - 2
    v = clamp(value, -1.0, 1.0)
    companded = math.copysign(1.0, v) * ln(1.0 + mu * abs(v)) / ln(1.0 + mu)
    return int(clamp(round_half_away_from_zero((companded + 1.0) / 2.0 * top), 0, top))


def levels(bits: int, mu: int) -> list[float]:
    """`dequantize` for every code."""
    top = (1 << bits) - 2
    out = []
    for code in range(1 << bits):
        companded = min(code, top) / top * 2.0 - 1.0
        size = power(1.0 + mu, abs(companded)) - 1.0
        out.append(math.copysign(1.0, companded) * size / mu)
    return out


def nearest(value: float, scale: float, bits: int, mu: int, table: list[float]) -> int:
    top = (1 << bits) - 2
    start = quantize(value / scale, bits, mu)
    tries = [int(clamp(start + d, 0, top)) for d in (0, -1, 1, -2, 2)]
    return min(tries, key=lambda code: abs(table[code] * scale - value))


def fit(ac: list[float], field: c.AcField, mu: int, scale_bits: int, limit: float):
    """Scale code and coefficient codes of an L, a or b channel (7.2, 7.3)."""
    if not any(ac):
        return 0, [(1 << (field.bits - 1)) - 1] * field.count
    table = levels(field.bits, mu)
    best = None
    for code in range(1, 1 << scale_bits):
        scale = unit_value(code, scale_bits) * limit
        codes = [nearest(v, scale, field.bits, mu, table) for v in ac]
        error = sequential_sum([(table[q] * scale - v) ** 2 for q, v in zip(codes, ac)])
        if best is None or error < best[0]:
            best = error, code, codes
    return best[1], best[2]


# --- 10 Encoding ---


def choose_mean(mean: Vector) -> tuple[int, int, int]:
    """10.3: the neighbour whose shown colour is nearest; ties keep the first."""
    def shown(lab: Vector) -> list[float]:
        return [linear_to_srgb(v) for v in shown_linear(lab)]

    target = shown(mean)
    l0 = unit_code(mean[0], 7)
    a0 = chroma_code(mean[1], c.MAX_CHROMA_A)
    b0 = chroma_code(mean[2], c.MAX_CHROMA_B)
    near = [
        (int(clamp(l0 + dl, 0, 127)), int(clamp(a0 + da, 1, 127)), int(clamp(b0 + db, 1, 127)))
        for dl in (0, -1, 1)
        for da in (0, -1, 1)
        for db in (0, -1, 1)
    ]

    def error(codes: Sequence[int]) -> float:
        r, g, b = (x - y for x, y in zip(shown(mean_values(codes)), target))
        return r * r + g * g + b * b

    return min(near, key=error)


def encode(w: int, h: int, rgba: Sequence[int], gamut: str, tier: int) -> list[int]:
    to_linear, m1 = SOURCES[gamut]
    linear = [to_linear(i / 255.0) for i in range(256)]
    labs, alphas = [], []
    for i in range(0, len(rgba), 4):
        lms = transform(m1, [linear[v] for v in rgba[i : i + 3]])
        labs.append(transform(c.M2, [cbrt(v) for v in lms]))
        alphas.append(rgba[i + 3] / 255.0)
    has_alpha = any(alpha < 1.0 for alpha in alphas)

    covered = sequential_sum(alphas)
    planes = []
    for channel in range(3):
        weighted = sequential_sum([al * lab[channel] for al, lab in zip(alphas, labs)])
        mean = weighted / covered if covered > 0.0 else 0.0
        planes.append([mean * (1.0 - al) + al * lab[channel] for al, lab in zip(alphas, labs)])

    aspect = round_half_away_from_zero((ln(w / h) / ln(2.0) + 4.0) / 8.0 * 255.0)
    aspect = int(clamp(aspect, 0, 255))
    layout = c.ac_layout(has_alpha, tier)
    order = select_coefficients(aspect, tier, max(field.count for field in layout))
    cos_x, cos_y = cosines(w), cosines(h)

    def spectrum(plane: Vector, count: int):
        return forward(plane, w, h, order[:count], cos_x, cos_y)

    l, a, b = (
        spectrum(plane, field.count)
        for plane, field in zip(planes, (layout.l, layout.c, layout.c))
    )
    l_scale, l_codes = fit(l[1], layout.l, c.MU_L, c.L_SCALE_BITS, c.MAX_L_SCALE)
    a_scale, a_codes = fit(a[1], layout.c, c.MU_C, c.A_SCALE_BITS, c.MAX_C_SCALE)
    b_scale, b_codes = fit(b[1], layout.c, c.MU_C, c.B_SCALE_BITS, c.MAX_C_SCALE)

    fields = [(3, c.FORMAT_VERSION), (3, tier), (1, int(has_alpha)), (1, 0), (8, aspect)]
    fields += [(7, code) for code in choose_mean((l[0], a[0], b[0]))]
    fields += [(6, l_scale), (6, a_scale), (5, b_scale)]
    ac = [(layout.l.bits, q) for q in l_codes]
    ac += [(layout.c.bits, q) for q in a_codes + b_codes]
    if has_alpha:
        mean, coefficients = spectrum(alphas, layout.alpha.count)
        peak = max(map(abs, coefficients))
        fields += [(5, unit_code(mean, 5)), (4, unit_code(peak / c.MAX_ALPHA_SCALE, 4))]
        bits = layout.alpha.bits
        ac += [(bits, quantize(v / peak if peak else 0.0, bits, c.MU_L)) for v in coefficients]

    packed = at = 0
    for width, code in fields + ac:
        packed |= code << at
        at += width
    return list(packed.to_bytes((at + 7) // 8, "little"))


# --- 11 Decoding ---


class Hash:
    """The fields of a valid hash, and the two ways to show it, in sRGB."""

    def __init__(self, raw: Sequence[int]) -> None:
        self._bits = int.from_bytes(bytes(raw), "little")
        self._take(3)
        self.tier = self._take(3)
        self.has_alpha = bool(self._take(1))
        self._take(1)
        self.aspect = self._take(8)
        self.means = list(mean_values([self._take(7) for _ in range(3)]))
        scales = [
            unit_value(self._take(6), 6) * c.MAX_L_SCALE,
            unit_value(self._take(6), 6) * c.MAX_C_SCALE,
            unit_value(self._take(5), 5) * c.MAX_C_SCALE,
        ]
        if self.has_alpha:
            self.means.append(unit_value(self._take(5), 5))
            scales.append(unit_value(self._take(4), 4) * c.MAX_ALPHA_SCALE)
        layout = c.ac_layout(self.has_alpha, self.tier)
        channels = [(layout.l, c.MU_L), (layout.c, c.MU_C), (layout.c, c.MU_C)]
        channels += [(layout.alpha, c.MU_L)] if self.has_alpha else []
        self.ac = []
        for (field, mu), scale in zip(channels, scales):
            table = levels(field.bits, mu)
            self.ac.append([table[self._take(field.bits)] * scale for _ in range(field.count)])
        self.gamma = [unit_code(linear_to_srgb(i / 4095.0), 8) for i in range(4096)]

    def _take(self, width: int) -> int:
        code = self._bits & ((1 << width) - 1)
        self._bits >>= width
        return code

    def _pixel(self, values: Vector) -> list[int]:
        rgb = [self.gamma[round_half_away_from_zero(v * 4095.0)] for v in shown_linear(values)]
        return rgb + [unit_code(values[3], 8) if self.has_alpha else 255]

    def average_color(self) -> list[int]:
        return self._pixel(self.means)

    def render(self, max_w: int, max_h: int) -> tuple[int, int, list[int]]:
        w, h = decode_output_size(self.aspect, self.tier)
        order = select_coefficients(self.aspect, self.tier, max(map(len, self.ac)))
        w, h = min(w, max_w), min(h, max_h)
        cos_x, cos_y = cosines(w), cosines(h)
        out: list[int] = []
        for y in range(h):
            for x in range(w):
                values = []
                for mean, ac in zip(self.means, self.ac):
                    value = mean
                    for v, (cx, cy) in zip(ac, order):
                        if cx < w and cy < h:
                            wave = v * cos_x[cx][x] * cos_y[cy][y]
                            value += wave * (2.0 if cx else 1.0) * (2.0 if cy else 1.0)
                    values.append(value)
                out += self._pixel(values)
        return w, h, out
