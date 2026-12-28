"""The format, written from `spec/format/` and nothing else.

`validate.py` runs this against the shared test vectors, so the text cannot
drift from what the implementations do. It is for reading, not for use: it
favours short and literal over fast. Section numbers refer to the text.
"""

import bisect
import functools
import math
import struct
from collections.abc import Callable, Iterable, Sequence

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


OUTPUTS: dict[str, tuple[Callable[[float], float], list]] = {
    "sRGB": (linear_to_srgb, c.M1_INV_SRGB),
    "Display P3": (linear_to_srgb, c.M1_INV_DISPLAY_P3),
    "Adobe RGB": (lambda x: power(x, 1 / 2.2), c.M1_INV_ADOBE_RGB),
}


def shown_linear(lab: Vector, m1_inv: list = c.M1_INV_SRGB) -> list[float]:
    """The clamped linear light a decoder shows for an OKLAB colour."""
    lms = transform(c.M2_INV, (clamp(lab[0], 0.0, 1.0), lab[1], lab[2]))
    return [clamp(v, 0.0, 1.0) for v in transform(m1_inv, [v * v * v for v in lms])]


# --- 6 Transform ---


def cosines(size: int) -> list[list[float]]:
    return [
        [cos(math.pi / size * freq * (at + 0.5)) for at in range(size)]
        for freq in range(size)
    ]


def forward(plane: Vector, w: int, h: int, order: list, cos_x: list, cos_y: list):
    """The channel's mean and coefficients (6.1, 6.3), summed as 12.6 says."""
    rows = {}
    for cx in {0, *(cx for cx, _ in order if cx < w)}:
        rows[cx] = [
            sequential_sum(v * c_ for v, c_ in zip(plane[y * w : (y + 1) * w], cos_x[cx]))
            for y in range(h)
        ]

    def at(cx: int, cy: int) -> float:
        if cx >= w or cy >= h:
            return 0.0
        return sequential_sum(r * c_ for r, c_ in zip(rows[cx], cos_y[cy])) / (w * h)

    return at(0, 0), [at(cx, cy) for cx, cy in order]


def inverse(mean: float, ac: Vector, w: int, h: int, order: list, cos_x: list, cos_y: list):
    """The raster the encoder checks its work on (12.6)."""
    parts = [{} for _ in range(h)]
    for v, (cx, cy) in zip(ac, order):
        if cx < w and cy < h:
            v = v * (2.0 if cx else 1.0) * (2.0 if cy else 1.0)
            for y in range(h):
                parts[y][cx] = parts[y].get(cx, 0.0) + v * cos_y[cy][y]
    plane = []
    for part in parts:
        for x in range(w):
            value = mean
            for cx in sorted(part):
                value += part[cx] * cos_x[cx][x]
            plane.append(value)
    return plane


def sequential_sum(values: Iterable[float]) -> float:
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


def levels(bits: int, mu: int) -> list[float]:
    """The level of every code (7.3)."""
    top = (1 << bits) - 2
    out = []
    for code in range(1 << bits):
        companded = min(code, top) / top * 2.0 - 1.0
        size = power(1.0 + mu, abs(companded)) - 1.0
        out.append(math.copysign(1.0, companded) * size / mu)
    return out


def nearest(value: float, scale: float, table: list[float]) -> int:
    """7.3: the lower code on a tie. The highest code is never written."""
    top = len(table) - 2
    above = bisect.bisect_left(table, value, 0, top + 1, key=lambda level: level * scale)
    tries = [code for code in (above - 1, above) if 0 <= code <= top]
    return min(tries, key=lambda code: abs(table[code] * scale - value))


def fit(ac: list[float], field: c.AcField, mu: int, scale_bits: int, limit: float):
    """Scale code, coefficient codes, and what a decoder reads from them (7.2)."""
    table = levels(field.bits, mu)
    if max(map(abs, ac)) < 1e-10:
        return 0, [(1 << (field.bits - 1)) - 1] * field.count, [0.0] * field.count
    best = None
    for code in range(1, 1 << scale_bits):
        scale = unit_value(code, scale_bits) * limit
        codes = [nearest(v, scale, table) for v in ac]
        read = [table[q] * scale for q in codes]
        error = sequential_sum((r - v) * (r - v) for r, v in zip(read, ac))
        if best is None or error < best[0]:
            best = error, code, codes, read
    return best[1:]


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


def shares(n: int, cells: int) -> list[list[tuple[int, int]]]:
    """10.2: for every pixel, the cells it belongs to and its share of each."""
    out = []
    for at in range(n):
        start, end = at * cells, (at + 1) * cells
        out.append([
            (cell, min(end, (cell + 1) * n) - max(start, cell * n))
            for cell in range(start // n, (end + n - 1) // n)
        ])
    return out


def average(w: int, h: int, rgba: Sequence[int], grid: tuple[int, int], linear: list[float]):
    """10.2: light times opacity, and opacity, over each cell."""
    gw, gh = grid
    across, down = shares(w, gw), shares(h, gh)
    cells = [[0.0] * 4 for _ in range(gw * gh)]
    for y in range(h):
        line = [[0.0] * 4 for _ in range(gw)]
        for x in range(w):
            pixel = rgba[(y * w + x) * 4 :][:4]
            alpha = pixel[3] / 255.0
            value = [linear[v] * alpha for v in pixel[:3]] + [alpha]
            for cell, share in across[x]:
                for i in range(4):
                    line[cell][i] += share * value[i]
        for row, share in down[y]:
            for cx in range(gw):
                for i in range(4):
                    cells[row * gw + cx][i] += share * line[cx][i]
    return [[v / (w * h) for v in cell] for cell in cells]


def blend(cells: list, m1: list) -> list[list[float]]:
    """9: OKLAB planes, with transparent areas in the mean colour."""
    labs = []
    for *light, alpha in cells:
        lms = transform(m1, [v / alpha if alpha else 0.0 for v in light])
        labs.append(transform(c.M2, [cbrt(v) for v in lms]))
    alphas = [cell[3] for cell in cells]
    covered = sequential_sum(alphas)
    planes = []
    for channel in range(3):
        weighted = sequential_sum(al * lab[channel] for al, lab in zip(alphas, labs))
        mean = weighted / covered if covered > 0.0 else 0.0
        planes.append([mean * (1.0 - al) + al * lab[channel] for al, lab in zip(alphas, labs)])
    return planes


def seen(planes: list) -> list[list[float]]:
    """10.4: what a viewer sees."""
    labs = []
    for lab in zip(*planes[:3]):
        lms = transform(c.M1_SRGB, shown_linear(lab))
        labs.append(transform(c.M2, [cbrt(v) for v in lms]))
    opacity = [[clamp(v, 0.0, 1.0) for v in plane] for plane in planes[3:]]
    return [list(plane) for plane in zip(*labs)] + opacity


def limits(plane: list[float], w: int, h: int) -> list[tuple[float, float]]:
    """10.4: the lowest and highest value near each cell."""
    def window(at: int, size: int) -> slice:
        return slice(max(at - c.REACH, 0), min(at + c.REACH + 1, size))

    rows = [plane[y * w : (y + 1) * w] for y in range(h)]
    low = [[min(row[window(x, w)]) for x in range(w)] for row in rows]
    high = [[max(row[window(x, w)]) for x in range(w)] for row in rows]
    return [
        (min(r[x] for r in low[window(y, h)]), max(r[x] for r in high[window(y, h)]))
        for y in range(h)
        for x in range(w)
    ]


D = math.sqrt(0.5)
CHROMA = ((1.0, 0.0), (0.0, 1.0), (D, D), (D, -D))


def choose_detail(planes: list, w: int, h: int, order: list, fields: list, means: list, wanted: list):
    """10.4: the best attempt's scale code and coefficient codes per channel."""
    cos_x, cos_y = cosines(w), cosines(h)
    target = seen(planes)
    flat = [limits(plane, w, h) for plane in (target[0], *target[3:])]
    chroma = [
        limits([a * da + b * db for a, b in zip(target[1], target[2])], w, h)
        for da, db in CHROMA
    ]

    def correction(value: float, near: tuple[float, float]) -> float:
        return clamp(value, *near) - value

    wanted = [list(ac) for ac in wanted]
    best = None
    for _ in range(c.CORRECTIONS + 1):
        coded = [fit(ac, *field) for ac, field in zip(wanted, fields)]
        shown = seen([
            inverse(mean, read, w, h, order, cos_x, cos_y)
            for mean, (_, _, read) in zip(means, coded)
        ])
        fixes = []
        error = false_detail = 0.0
        for i, values in enumerate(zip(*shown)):
            a, b = values[1:3]
            tries = [
                (correction(a * da + b * db, near[i]), da, db)
                for near, (da, db) in zip(chroma, CHROMA)
            ]
            by, da, db = max(tries, key=lambda t: abs(t[0]))
            fix = [correction(values[0], flat[0][i]), by * da, by * db]
            fix += [correction(v, flat[1][i]) for v in values[3:]]
            off = [plane[i] - v for v, plane in zip(values, target)]
            for d, by in zip(off, fix):
                error += d * d
                false_detail += by * by
            fixes.append(fix[:3] + [by + d for by, d in zip(fix[3:], off[3:])])
        error += c.FALSE_DETAIL_WEIGHT * false_detail
        if best is None or error < best[0]:
            best = error, [(scale, codes) for scale, codes, _ in coded]
        for ac, plane in zip(wanted, zip(*fixes)):
            _, add = forward(plane, w, h, order[: len(ac)], cos_x, cos_y)
            ac[:] = [v + by for v, by in zip(ac, add)]
    return best[1]


def encode(w: int, h: int, rgba: Sequence[int], gamut: str, tier: int) -> list[int]:
    aspect = round_half_away_from_zero((ln(w / h) / ln(2.0) + 4.0) / 8.0 * 255.0)
    aspect = int(clamp(aspect, 0, 255))
    natural = decode_output_size(aspect, tier)
    gw, gh = min(w, natural[0]), min(h, natural[1])

    to_linear, m1 = SOURCES[gamut]
    cells = average(w, h, rgba, (gw, gh), [to_linear(i / 255.0) for i in range(256)])
    planes = blend(cells, m1)
    has_alpha = any(alpha < 255 for alpha in rgba[3::4])
    if has_alpha:
        planes.append([cell[3] for cell in cells])

    layout = c.ac_layout(has_alpha, tier)
    fields = [
        (layout.l, c.MU_L, c.L_SCALE_BITS, c.MAX_L_SCALE),
        (layout.c, c.MU_C, c.A_SCALE_BITS, c.MAX_C_SCALE),
        (layout.c, c.MU_C, c.B_SCALE_BITS, c.MAX_C_SCALE),
        (layout.alpha, c.MU_L, c.ALPHA_SCALE_BITS, c.MAX_ALPHA_SCALE),
    ][: len(planes)]
    order = select_coefficients(aspect, tier, max(field.count for field in layout))
    cos_x, cos_y = cosines(gw), cosines(gh)
    means, wanted = zip(*(
        forward(plane, gw, gh, order[: field.count], cos_x, cos_y)
        for plane, (field, *_) in zip(planes, fields)
    ))

    # Fade the finest detail of L, a and b (10.4)
    squared = [float((cx * natural[1]) ** 2 + (cy * natural[0]) ** 2) for cx, cy in order]
    for ac in wanted[:3]:
        last = squared[len(ac) - 1]
        ac[:] = [v * exp(-(c.TAPER[tier] * p / last)) for v, p in zip(ac, squared)]

    mean_codes = choose_mean(means[:3])
    opacity = [unit_code(v, 5) for v in means[3:]]
    read = [*mean_values(mean_codes), *(unit_value(v, 5) for v in opacity)]
    coded = choose_detail(planes, gw, gh, order, fields, read, wanted)

    out = [(3, c.FORMAT_VERSION), (3, tier), (1, int(has_alpha)), (1, 0), (8, aspect)]
    out += [(7, code) for code in mean_codes]
    scales = [(bits, scale) for (_, _, bits, _), (scale, _) in zip(fields, coded)]
    out += scales[:3] + [(5, code) for code in opacity] + scales[3:]
    for (field, *_), (_, codes) in zip(fields, coded):
        out += [(field.bits, code) for code in codes]

    packed = at = 0
    for width, code in out:
        packed |= code << at
        at += width
    return list(packed.to_bytes((at + 7) // 8, "little"))


# --- 11 Decoding ---


@functools.cache
def gamma_table(output: str) -> list[int]:
    """12.6: the 8-bit level of 4096 steps of linear light."""
    return [unit_code(OUTPUTS[output][0](i / 4095.0), 8) for i in range(4096)]


class Hash:
    """The fields of a valid hash, and the two ways to show it."""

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

    def _take(self, width: int) -> int:
        code = self._bits & ((1 << width) - 1)
        self._bits >>= width
        return code

    def _pixel(self, values: Vector, output: str) -> list[int]:
        gamma, m1_inv = gamma_table(output), OUTPUTS[output][1]
        light = shown_linear(values, m1_inv)
        rgb = [gamma[round_half_away_from_zero(v * 4095.0)] for v in light]
        return rgb + [unit_code(values[3], 8) if self.has_alpha else 255]

    def average_color(self) -> list[int]:
        return self._pixel(self.means, "sRGB")

    def render(
        self, max_w: int, max_h: int, output: str = "sRGB"
    ) -> tuple[int, int, list[int]]:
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
                out += self._pixel(values, output)
        return w, h, out
