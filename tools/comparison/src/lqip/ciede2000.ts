/** CIEDE2000 on CIELAB (D65), checked against the Sharma et al. reference pairs. */

export type Lab = readonly [L: number, a: number, b: number];

const RAD = Math.PI / 180;
const POW25_7 = 25 ** 7;

/** Hue angle in degrees, 0–360, and 0 for a neutral. */
function hue(b: number, aPrime: number): number {
  if (b === 0 && aPrime === 0) return 0;
  const h = Math.atan2(b, aPrime) / RAD;
  return h >= 0 ? h : h + 360;
}

export function ciede2000(x: Lab, y: Lab): number {
  const [L1, a1, b1] = x;
  const [L2, a2, b2] = y;
  const cMean7 = ((Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2) ** 7;
  const g = 0.5 * (1 - Math.sqrt(cMean7 / (cMean7 + POW25_7)));
  const ap1 = (1 + g) * a1;
  const ap2 = (1 + g) * a2;
  const c1 = Math.hypot(ap1, b1);
  const c2 = Math.hypot(ap2, b2);
  const h1 = hue(b1, ap1);
  const h2 = hue(b2, ap2);

  const neutral = c1 * c2 === 0;
  let dh = neutral ? 0 : h2 - h1;
  if (dh > 180) dh -= 360;
  else if (dh < -180) dh += 360;
  const dL = L2 - L1;
  const dC = c2 - c1;
  const dH = 2 * Math.sqrt(c1 * c2) * Math.sin((dh / 2) * RAD);

  const L = (L1 + L2) / 2;
  const c = (c1 + c2) / 2;
  let h = h1 + h2;
  if (!neutral) {
    if (Math.abs(h1 - h2) > 180) h += h < 360 ? 360 : -360;
    h /= 2;
  }

  const t =
    1 -
    0.17 * Math.cos((h - 30) * RAD) +
    0.24 * Math.cos(2 * h * RAD) +
    0.32 * Math.cos((3 * h + 6) * RAD) -
    0.2 * Math.cos((4 * h - 63) * RAD);
  const l50 = (L - 50) ** 2;
  const sL = 1 + (0.015 * l50) / Math.sqrt(20 + l50);
  const sC = 1 + 0.045 * c;
  const sH = 1 + 0.015 * c * t;
  const c7 = c ** 7;
  const rC = 2 * Math.sqrt(c7 / (c7 + POW25_7));
  const rT = -rC * Math.sin(60 * Math.exp(-(((h - 275) / 25) ** 2)) * RAD);

  const l = dL / sL;
  const ch = dC / sC;
  const hh = dH / sH;
  return Math.sqrt(l * l + ch * ch + hh * hh + rT * ch * hh);
}
