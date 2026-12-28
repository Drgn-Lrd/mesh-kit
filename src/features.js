/**
 * The feature library: joints and features added to a part, already shaped
 * to print well. Everything here works in print coordinates (z up), so the
 * caller applies the part's placement first and undoes it after.
 *
 * - splitPart: cut a part in two across x, y or z and join the halves with
 *   loose pins, pegs, a dovetail, a tongue and groove or a hinge, then lay
 *   the pieces out the way each prints best.
 * - addFeature: at a point on a face, a bolt clearance hole, a nut trap, a
 *   heat-set insert pocket, a snap-fit latch arm or the window a latch
 *   catches in.
 *
 * Every builder takes Manifold solids and returns new ones; the caller
 * deletes what it passes in and what it gets back.
 */
import { holeCutter, leadInCutters, CLEARANCE } from './hole-fix.js';
import { METRIC, sitOnFlat, alongX } from './hardware.js';

/** @typedef {import('./fits.js').GapSet} GapSet */

const UP = [0, 0, 1];

/** @param {number[]} a @param {number[]} b */
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** @param {number[]} a @param {number[]} b */
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** @param {number[]} a */
const unit = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
/** @param {number[]} a @param {number} s */
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
/** @param {number[]} a @param {number[]} b */
const plus = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** Free Manifold objects, ignoring ones already freed. @param {any[]} list */
function free(list) {
  for (const m of list) {
    try {
      m?.delete();
    } catch {
      /* already freed */
    }
  }
}

/**
 * Column-major 4x4 taking local x, y, z to the given unit vectors, then moving to o.
 * @param {number[]} x @param {number[]} y @param {number[]} z @param {number[]} o
 */
function frame(x, y, z, o) {
  return [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, o[0], o[1], o[2], 1];
}

/** The inverse of frame() for orthonormal axes. */
function unframe(/** @type {number[]} */ x, /** @type {number[]} */ y, /** @type {number[]} */ z, /** @type {number[]} */ o) {
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, o), -dot(y, o), -dot(z, o), 1];
}

/** A polygon as counter-clockwise, which Manifold's CrossSection needs. @param {number[][]} pts */
function ccw(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a < 0 ? pts.slice().reverse() : pts;
}

/**
 * A rotation (column-major 4x4, no translation) turning unit vector a onto unit vector b.
 * @param {number[]} a @param {number[]} b
 */
function turnOnto(a, b) {
  const c = dot(a, b);
  let k = cross(a, b);
  let s = Math.hypot(k[0], k[1], k[2]);
  let ang = Math.atan2(s, c);
  if (s < 1e-9) {
    if (c > 0) return frame([1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 0]);
    k = Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]);
    s = Math.hypot(k[0], k[1], k[2]);
    ang = Math.PI;
  }
  const [x, y, z] = k.map((v) => v / s);
  const C = Math.cos(ang), S = Math.sin(ang), t = 1 - C;
  // Rodrigues, column-major
  return [
    t * x * x + C, t * x * y + S * z, t * x * z - S * y, 0,
    t * x * y - S * z, t * y * y + C, t * y * z + S * x, 0,
    t * x * z + S * y, t * y * z - S * x, t * z * z + C, 0,
    0, 0, 0, 1,
  ];
}

// ---------- surfaces and walls ----------

/**
 * Nearest triangle a ray hits.
 * @param {ArrayLike<number>} pos
 * @param {ArrayLike<number>} idx
 * @param {number[]} o origin
 * @param {number[]} d unit direction
 * @returns {{ t: number, face: number, normal: number[] } | null}
 */
export function raycast(pos, idx, o, d) {
  let best = Infinity, face = -1;
  /** @type {number[]} */
  let normal = [0, 0, 0];
  for (let f = 0; f < idx.length / 3; f++) {
    const a = idx[f * 3] * 3, b = idx[f * 3 + 1] * 3, c = idx[f * 3 + 2] * 3;
    const e1 = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]];
    const e2 = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
    const p = cross(d, e2);
    const det = dot(e1, p);
    if (Math.abs(det) < 1e-12) continue;
    const inv = 1 / det;
    const s = [o[0] - pos[a], o[1] - pos[a + 1], o[2] - pos[a + 2]];
    const u = dot(s, p) * inv;
    if (u < 0 || u > 1) continue;
    const q = cross(s, e1);
    const v = dot(d, q) * inv;
    if (v < 0 || u + v > 1) continue;
    const t = dot(e2, q) * inv;
    if (t > 1e-6 && t < best) {
      best = t;
      face = f;
      normal = unit(cross(e1, e2));
    }
  }
  return face < 0 ? null : { t: best, face, normal };
}

/**
 * Where a ray from outside first meets the part: the point and the face's
 * outward direction.
 * @param {ArrayLike<number>} pos
 * @param {ArrayLike<number>} idx
 * @param {number[]} o
 * @param {number[]} d unit direction
 * @returns {{ point: number[], normal: number[], face: number } | null}
 */
export function surfaceHit(pos, idx, o, d) {
  const h = raycast(pos, idx, o, d);
  if (!h) return null;
  const n = dot(h.normal, d) > 0 ? scale(h.normal, -1) : h.normal;
  return { point: plus(o, scale(d, h.t)), normal: n, face: h.face };
}

/**
 * How far a straight hole goes from a point on the surface, inward along
 * -normal, before it comes out the other side of the wall.
 * @param {ArrayLike<number>} pos
 * @param {ArrayLike<number>} idx
 * @param {number[]} point on the surface
 * @param {number[]} normal outward
 * @returns {number} mm (Infinity if it never comes out, as for an open mesh)
 */
export function wallThickness(pos, idx, point, normal) {
  const d = scale(normal, -1);
  const start = plus(point, scale(d, 0.02));
  const h = raycast(pos, idx, start, d);
  return h ? h.t + 0.02 : Infinity;
}

// ---------- the cut face ----------

/**
 * @typedef {object} Section
 * @property {number[]} n cut normal (world)
 * @property {number[]} x in-plane axis (world)
 * @property {number[]} y in-plane axis (world), x cross y = n
 * @property {number[]} o a point on the cut plane
 * @property {any} part the part in cut coordinates (cut plane at z = 0)
 * @property {any} cs the cut face, a CrossSection in cut coordinates
 * @property {{ min: number[], max: number[] }} bounds of the cut face
 * @property {number} area mm2
 */

/** World unit vector of an axis name. @param {string} a */
function axisVec(a) {
  return a === 'x' ? [1, 0, 0] : a === 'y' ? [0, 1, 0] : [0, 0, 1];
}

/**
 * The cut face of a part across an axis.
 * @param {any} wasm
 * @param {any} part Manifold, print coordinates
 * @param {'x' | 'y' | 'z'} axis
 * @param {number} at position of the cut along the axis, mm
 * @param {number[]} [side] put this in-plane direction on +y (for a hinge); otherwise the cut face's longer side runs along x
 * @returns {Section}
 */
export function sectionAt(wasm, part, axis, at, side) {
  const n = axisVec(axis);
  const o = scale(n, at);
  let x = axis === 'z' ? [1, 0, 0] : axis === 'x' ? [0, 1, 0] : [0, 0, 1];
  let y = cross(n, x);
  if (side) {
    // the in-plane axis nearest the side direction becomes +y
    const sx = dot(side, x), sy = dot(side, y);
    y = Math.abs(sx) > Math.abs(sy) ? scale(x, Math.sign(sx)) : scale(y, Math.sign(sy) || 1);
    x = cross(y, n);
  }
  let pc = part.transform(unframe(x, y, n, o));
  let cs = pc.slice(0);
  let b = cs.bounds();
  if (!side && b.max[1] - b.min[1] > b.max[0] - b.min[0]) {
    free([pc, cs]);
    const nx = y, ny = scale(x, -1);
    x = nx;
    y = ny;
    pc = part.transform(unframe(x, y, n, o));
    cs = pc.slice(0);
    b = cs.bounds();
  }
  return { n, x, y, o, part: pc, cs, bounds: { min: [b.min[0], b.min[1]], max: [b.max[0], b.max[1]] }, area: cs.area() };
}

/**
 * Radius of the largest circle that fits in a cut face (how much room a pin gets).
 * @param {any} cs CrossSection
 */
export function inscribedRadius(cs) {
  const b = cs.bounds();
  let lo = 0, hi = Math.min(b.max[0] - b.min[0], b.max[1] - b.min[1]) / 2;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const off = cs.offset(-mid, 'Square');
    const ok = off.area() > 1e-3;
    off.delete();
    if (ok) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * How thick a cut face is: the inscribed circle's diameter, or for a thin
 * wall the wall's own thickness (area over half the outline's length), which
 * the corners don't inflate.
 * @param {any} cs CrossSection
 */
export function faceThickness(cs) {
  let per = 0;
  for (const poly of cs.toPolygons()) for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    per += Math.hypot(q[0] - p[0], q[1] - p[1]);
  }
  return Math.min(2 * inscribedRadius(cs), per > 0 ? (2 * cs.area()) / per : Infinity);
}

/** Every vertex of a CrossSection's outlines. @param {any} cs */
function outlinePoints(cs) {
  /** @type {number[][]} */
  const pts = [];
  for (const poly of cs.toPolygons()) for (const p of poly) pts.push([p[0], p[1]]);
  return pts;
}

/**
 * Candidate pin centers on a cut face: points along the inset outline and on
 * a grid inside it, at most `max` of them.
 * @param {any} wasm
 * @param {any} cs CrossSection
 * @param {number} holeR
 * @param {number} wall
 * @param {number} [max]
 * @returns {number[][]}
 */
export function pinCandidates(wasm, cs, holeR, wall, max = 40) {
  const region = cs.offset(-(holeR + wall), 'Round');
  try {
    if (region.area() < 1e-3) return [];
    const outline = outlinePoints(region);
    const step = Math.max(1, Math.floor(outline.length / Math.floor(max * 0.6)));
    const out = outline.filter((_, i) => i % step === 0);
    const b = region.bounds();
    const n = 6;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const p = [b.min[0] + ((i + 0.5) / n) * (b.max[0] - b.min[0]), b.min[1] + ((j + 0.5) / n) * (b.max[1] - b.min[1])];
        const probe = wasm.CrossSection.circle(0.05, 8).translate(p);
        const inside = probe.intersect(region);
        if (inside.area() > 1e-4) out.push(p);
        free([probe, inside]);
      }
    }
    return out;
  } finally {
    region.delete();
  }
}

/**
 * The pair of points farthest apart, plus one near the middle on a long
 * face if it's among them.
 * @param {number[][]} pts
 * @param {number} minApart
 */
function spread(pts, minApart) {
  if (!pts.length) return [];
  let best = -1, a = pts[0], b = pts[0];
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
      if (d > best) { best = d; a = pts[i]; b = pts[j]; }
    }
  }
  if (best < minApart) return [a];
  const out = [a, b];
  if (best > 80) {
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let near = null, nd = Infinity;
    for (const p of pts) {
      const d = Math.hypot(p[0] - mid[0], p[1] - mid[1]);
      if (d < nd) { nd = d; near = p; }
    }
    if (near && nd < best / 4) out.splice(1, 0, near);
  }
  return out;
}

/**
 * A cylinder along z with a 45 degree lead-in at the mouth, for a hole that
 * opens at z = 0 and goes `depth` deep in the +z or -z direction, running
 * `over` past the opening.
 */
function holeSolid(/** @type {any} */ wasm, /** @type {number} */ r, /** @type {number} */ depth, /** @type {number} */ dir, /** @type {number} */ c, over = 0.6) {
  const prof = ccw([[0, -over], [r + c, -over], [r + c, 0], [r, c], [r, depth], [0, depth]]);
  const cs = new wasm.CrossSection([prof]);
  const m = wasm.Manifold.revolve(cs, 72);
  cs.delete();
  if (dir > 0) return m;
  const f = m.mirror([0, 0, 1]);
  m.delete();
  return f;
}

/** A round pin along z from 0 to len with 45 degree chamfers, or just a chamfered tip. */
function pinSolid(/** @type {any} */ wasm, /** @type {number} */ r, /** @type {number} */ len, /** @type {number} */ c, bothEnds = true, base = 0) {
  const pts = bothEnds
    ? [[0, 0], [r - c, 0], [r, c], [r, len - c], [r - c, len], [0, len]]
    : [[0, base], [r, base], [r, len - c], [r - c, len], [0, len]];
  const cs = new wasm.CrossSection([ccw(pts)]);
  const m = wasm.Manifold.revolve(cs, 72);
  cs.delete();
  return m;
}

/**
 * A prism with a profile drawn in the (y, z) plane of cut coordinates,
 * running along x from x0 to x1.
 * @param {any} wasm
 * @param {number[][]} profile [y, z] points
 * @param {number} x0
 * @param {number} x1
 */
function railAlongX(wasm, profile, x0, x1) {
  const cs = new wasm.CrossSection([ccw(profile)]);
  const p = cs.extrude(x1 - x0);
  cs.delete();
  // local x -> y, local y -> z, local z -> x
  const m = p.transform(frame([0, 1, 0], [0, 0, 1], [1, 0, 0], [x0, 0, 0]));
  p.delete();
  return m;
}

/** Area of a CrossSection minus another, both freed by the caller. */
function areaOutside(/** @type {any} */ a, /** @type {any} */ b) {
  const d = a.subtract(b);
  const r = d.area();
  d.delete();
  return r;
}

// ---------- split a part ----------

/** @typedef {'plain' | 'pins' | 'pegs' | 'dovetail' | 'tongue' | 'hinge'} JointKind */

export const JOINTS = /** @type {const} */ ({
  plain: 'Plain cut',
  pins: 'Loose pins',
  pegs: 'Pegs on one half',
  dovetail: 'Dovetail (slides together)',
  tongue: 'Tongue and groove',
  hinge: 'Hinge',
});

/**
 * @typedef {object} SplitOptions
 * @property {'x' | 'y' | 'z'} axis the cut runs across this axis
 * @property {number} at where along it, mm, in print coordinates
 * @property {JointKind} joint
 * @property {GapSet} gaps the gap table for the material
 * @property {'press' | 'snug' | 'slide'} [fit] pin fit (default snug)
 * @property {number} [pin] pin diameter for pins and pegs (default: sized to the cut face); hinge pin diameter (default 1.75, filament)
 * @property {boolean} [stop] dovetail: leave a stop at one end so it slides in one way only (default true)
 * @property {number[]} [side] hinge: direction of the edge the hinge goes on, in the cut plane
 * @property {boolean} [layout] false to get the two halves back assembled and apart (for checking fits) instead of laid out
 */

/**
 * @typedef {object} SplitInfo
 * @property {number[]} face cut face size, mm [long, short]
 * @property {number} pieces number of separate pieces in the result
 * @property {string[]} notes
 * @property {string[]} warnings
 * @property {{ name: string, count: number }[]} loose loose pieces added (pins), for the parts list
 * @property {Record<string, number>} sizes what was made, mm (pin, hole, depth, width, height, knuckles...)
 */

/**
 * Cut a part in two and join the halves. A half "below" the cut is on the
 * axis's negative side.
 * @param {any} wasm
 * @param {any} part Manifold in print coordinates (not freed)
 * @param {SplitOptions} o
 * @returns {{ solid: any, info: SplitInfo, halves?: any[] }}
 */
export function splitPart(wasm, part, o) {
  const { Manifold, CrossSection } = wasm;
  /** @type {any[]} */
  const T = [];
  const keep = (/** @type {any} */ m) => (T.push(m), m);
  const bb0 = part.boundingBox();
  const sec = sectionAt(wasm, part, o.axis, o.at, o.joint === 'hinge' ? o.side ?? [0, 1, 0] : undefined);
  T.push(sec.part, sec.cs);
  /** @type {SplitInfo} */
  const info = { face: [], pieces: 0, notes: [], warnings: [], loose: [], sizes: {} };
  const b = sec.bounds;
  const W = b.max[0] - b.min[0], H = b.max[1] - b.min[1];
  info.face = [Math.max(W, H), Math.min(W, H)];
  try {
    if (sec.area < 1) throw new Error('The cut misses the part. Move it so it crosses the part.');
    const [above, below] = sec.part.splitByPlane([0, 0, 1], 0);
    let A = keep(below), B = keep(above);
    if (A.isEmpty() || B.isEmpty()) throw new Error('The cut misses the part. Move it so it crosses the part.');
    const hA = -A.boundingBox().min[2], hB = B.boundingBox().max[2];
    const gaps = o.gaps;
    /** @type {any[]} */
    const extras = [];
    // which way each half's cut face points when printed: 'down' on the bed, or 'up'
    let poseA = 'down', poseB = 'down';
    const yc = (b.min[1] + b.max[1]) / 2;

    const subtract = (/** @type {any} */ m, /** @type {any} */ c) => keep(m.subtract(c));
    const add = (/** @type {any} */ m, /** @type {any} */ c) => keep(m.add(c));

    if (o.joint === 'pins' || o.joint === 'pegs') {
      const fit = o.fit ?? 'snug';
      const gap = gaps[fit];
      const k = inscribedRadius(sec.cs);
      let d = o.pin ?? Math.min(8, Math.floor((2 * (k - 1.2) - gap) * 2) / 2);
      if (!o.pin) d = Math.max(3, d);
      if (2 * k < d + gap + 2.4) throw new Error(`The cut face is only about ${(2 * k).toFixed(1)} mm across at its widest, too thin for ${d} mm pins. A tongue and groove fits thinner faces.`);
      const room = o.joint === 'pins' ? Math.min(hA, hB) : hB;
      const A0 = A, B0 = B;
      /** @type {number[][]} */
      let spots = [];
      let depth = 0, r = 0, hr = 0;
      // sized to fit: if a hole would break out the side, try the next size down
      for (;;) {
        r = d / 2;
        hr = (d + gap) / 2;
        info.warnings = [];
        A = A0;
        B = B0;
        depth = Math.min(Math.max(1.5 * d, 6), 12, room - 1);
        if (depth < 2) throw new Error('A half is too thin at the cut for pin holes. Move the cut so both halves are thicker.');
        depth = Math.round(depth * 10) / 10;
        // keep the spots where a hole stays inside both halves all the way down (the face can be hollow below)
        const cands = pinCandidates(wasm, sec.cs, hr, 1.2);
        const deep = (/** @type {any} */ half, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ dir) => {
          const c = keep(wasm.Manifold.cylinder(depth + 0.3, hr + 0.8, hr + 0.8, 32).translate([x, y, dir > 0 ? 0 : -depth - 0.3]));
          const v = keep(c.intersect(half)).volume();
          return v >= c.volume() * 0.97;
        };
        const ok = cands.filter(([x, y]) => deep(B, x, y, 1) && (o.joint === 'pegs' || deep(A, x, y, -1)));
        spots = spread(ok.length ? ok : cands, 2 * hr + 1.2);
        if (!spots.length) throw new Error('There is no room on the cut face for a pin.');
        if (!ok.length && !o.pin && d > 3) {
          d -= 1;
          continue;
        }
        let broke = false;
        for (const [x, y] of spots) {
          const hb = keep(holeSolid(wasm, hr, depth + 0.3, 1, 0.4).translate([x, y, 0]));
          const before = B.volume();
          B = subtract(B, hb);
          const expect = Math.PI * hr * hr * (depth + 0.3);
          if (before - B.volume() < expect * 0.95) broke = true;
          if (o.joint === 'pins') {
            const ha = keep(holeSolid(wasm, hr, depth + 0.3, -1, 0.4).translate([x, y, 0]));
            const beforeA = A.volume();
            A = subtract(A, ha);
            if (beforeA - A.volume() < expect * 0.95) broke = true;
          } else {
            const peg = keep(pinSolid(wasm, r, depth, Math.min(0.5, r / 3), false, -0.5).translate([x, y, 0]));
            A = add(A, peg);
          }
        }
        if (broke && !o.pin && d > 3) {
          d -= 1;
          continue;
        }
        if (broke) info.warnings.push('A pin hole comes out through the side of a half. Move the cut or set a smaller pin.');
        if (spots.length === 1) info.warnings.push('Only one pin fits, so the halves can turn on it. Glue them, or use a dovetail or tongue and groove.');
        break;
      }
      info.warnings = [...new Set(info.warnings)];
      info.sizes = { pin: d, hole: 2 * hr, depth, count: spots.length };
      if (o.joint === 'pins') {
        const len = Math.round((2 * depth - 0.4) * 10) / 10;
        for (let i = 0; i < spots.length; i++) {
          const pin = pinSolid(wasm, r, len, Math.min(0.5, r / 3));
          extras.push(sitOnFlat(wasm, alongX(wasm, pin), 0.85 * r));
        }
        info.loose.push({ name: `Pin \u00d8${d} x ${len} mm`, count: spots.length });
        info.notes.push(`Each half prints with its cut face on the bed, so the holes print round. The pins print lying down, which makes them strong along their length.`);
      } else {
        poseA = 'up';
        info.notes.push('The pegs print standing up on one half, so the layers run across them. Loose pins are stronger.');
      }
    } else if (o.joint === 'dovetail') {
      // the tail hangs down from the upper half into a slot in the lower one; both print with their cut faces up,
      // so the slot opens upward and both flared sides lean only 14 degrees
      const gap = gaps.slide;
      const w = Math.min(16, Math.max(4, Math.round(0.35 * H)));
      let h = Math.min(6, Math.max(2.5, 0.5 * w));
      h = Math.min(h, hA - 1.2);
      if (h < 1.6 || H < 6) throw new Error('The cut face is too thin for a dovetail. A tongue and groove or pins fit thinner faces.');
      const flare = Math.tan((14 * Math.PI) / 180) * h;
      const wt = w + 2 * flare;
      const stop = o.stop !== false;
      const stopW = 2.4;
      const x0 = b.min[0] - 1, x1 = b.max[0] + 1;
      const band = keep(CrossSection.square([W, wt + 2.4]).translate([b.min[0], yc - wt / 2 - 1.2]));
      if (areaOutside(band, sec.cs) > 0.25 * band.area()) info.warnings.push('The cut face is uneven along the dovetail, so it may break out at the sides. Pins or a tongue and groove suit this shape better.');
      const tailProf = [[yc - w / 2, 0.4], [yc - w / 2, 0], [yc - wt / 2, -h], [yc + wt / 2, -h], [yc + w / 2, 0], [yc + w / 2, 0.4]];
      let tail = keep(railAlongX(wasm, tailProf, x0, stop ? b.max[0] - stopW - gap : x1));
      const prism = keep(sec.cs.extrude(h + 2).translate([0, 0, -h - 1]));
      tail = keep(tail.intersect(prism));
      B = add(B, tail);
      const g = gap / 2;
      const slotProf = [[yc - w / 2 - g, 0.6], [yc - w / 2 - g, 0], [yc - wt / 2 - g, -h - g], [yc + wt / 2 + g, -h - g], [yc + w / 2 + g, 0], [yc + w / 2 + g, 0.6]];
      const slot = keep(railAlongX(wasm, slotProf, x0, stop ? b.max[0] - stopW : x1));
      A = subtract(A, slot);
      poseA = 'up';
      poseB = 'up';
      info.sizes = { width: w, top: Math.round(wt * 10) / 10, height: Math.round(h * 10) / 10 };
      info.notes.push(stop ? 'The halves slide together from one end and stop at the other.' : 'The halves slide together from either end; glue or a pin keeps them in place.');
      info.notes.push('Both halves print with their cut faces up, so the slot opens upward and its sides lean only 14\u00b0.');
    } else if (o.joint === 'tongue') {
      // a tongue around the cut face, hanging from the upper half into a groove in the lower one; on a thin
      // wall it becomes a lip on the inner half of the wall, with a step cut in the other half to take it
      const gap = gaps.slide, g = gap / 2;
      const tw = faceThickness(sec.cs);
      let h = Math.min(4, hA - 1.2);
      if (h < 1.2) throw new Error('The lower half is too thin at the cut for a tongue and groove.');
      h = Math.round(h * 10) / 10;
      if (tw < 2) throw new Error(`The cut face is only about ${tw.toFixed(1)} mm thick, too thin for a tongue and groove.`);
      /** @type {any} */
      let tongueCs, grooveCs;
      if (tw < 4.4) {
        // fill each outer outline to tell the wall's inner side from its outer side
        const outers = sec.cs.toPolygons().filter((/** @type {number[][]} */ poly) => {
          let a = 0;
          for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
          return a > 0;
        });
        const filled = keep(new CrossSection(outers));
        tongueCs = keep(sec.cs.intersect(keep(filled.offset(-tw / 2 - g, 'Miter'))));
        grooveCs = keep(sec.cs.intersect(keep(filled.offset(-tw / 2 + g, 'Miter'))));
        info.sizes = { lip: Math.round((tw / 2 - g) * 100) / 100, height: h };
        info.notes.push('The wall is thin, so the upper half gets a lip on the inside of the wall and the lower half a step to take it, like a box lid.');
      } else {
        const w = Math.min(6, Math.max(1.2, Math.round((tw / 3) * 2) / 2));
        const m = Math.min((tw - w) / 2, Math.max(1.6, w));
        tongueCs = keep(keep(sec.cs.offset(-m, 'Miter')).subtract(keep(sec.cs.offset(-m - w, 'Miter'))));
        grooveCs = keep(keep(sec.cs.offset(-m + g, 'Miter')).subtract(keep(sec.cs.offset(-m - w - g, 'Miter'))));
        info.sizes = { width: w, height: h, margin: Math.round(m * 10) / 10 };
        info.notes.push('The groove has room for glue.');
      }
      if (tongueCs.area() < 1e-3) throw new Error('There is no room on the cut face for a tongue.');
      const tip = Math.min(0.4, h / 4);
      const body = keep(tongueCs.extrude(h - tip + 0.4).translate([0, 0, -(h - tip)]));
      const top = keep(keep(tongueCs.offset(-0.2, 'Miter')).extrude(tip + 0.01).translate([0, 0, -h]));
      B = add(B, keep(body.add(top)));
      A = subtract(A, keep(grooveCs.extrude(h + 0.3 + 0.6).translate([0, 0, -h - 0.3])));
      poseA = 'up';
      poseB = 'up';
      info.notes.push('Both halves print with their cut faces up, so the groove opens upward and needs no bridge.');
    } else if (o.joint === 'hinge') {
      const pin = o.pin ?? 1.75;
      const bore = pin + gaps.turn;
      const r = Math.max(3, bore / 2 + 1.6);
      const ye = b.max[1];
      const strip = keep(CrossSection.square([W + 2, r]).translate([b.min[0] - 1, ye - r]));
      const edge = keep(strip.intersect(sec.cs));
      if (edge.area() < 1e-3) throw new Error('There is no wall along that edge for a hinge.');
      const eb = edge.bounds();
      const x0 = eb.min[0], x1 = eb.max[0];
      const L = x1 - x0;
      if (L < 4 * r) throw new Error(`That edge is ${L.toFixed(1)} mm long, too short for a hinge. Pick a longer edge.`);
      let k = Math.round(L / Math.max(6, 3 * r));
      if (k % 2 === 0) k += 1;
      k = Math.min(9, Math.max(3, k));
      const ga = Math.max(0.4, gaps.fuse);
      const cr = Math.max(0.4, gaps.fuse);
      const seg = (L - (k - 1) * ga) / k;
      const s2 = Math.SQRT1_2 * r;
      /** @param {number} sign gusset below (-1, the lower half's knuckle) or above (+1) */
      const knuckleProfile = (sign) => {
        const circle = CrossSection.circle(r, 64).translate([ye, 0]);
        const gus = new CrossSection([ccw([[ye - 0.05, 0], [ye + s2, sign * s2], [ye - 0.05, sign * r * Math.SQRT2]])]);
        const both = circle.add(gus);
        circle.delete();
        gus.delete();
        return both;
      };
      const profA = keep(knuckleProfile(-1)), profB = keep(knuckleProfile(1));
      const grown = keep(CrossSection.circle(r + cr, 64).translate([ye, 0]));
      const along = (/** @type {any} */ cs, /** @type {number} */ xs, /** @type {number} */ xe) => {
        const p = keep(cs.extrude(xe - xs));
        return keep(p.transform(frame([0, 1, 0], [0, 0, 1], [1, 0, 0], [xs, 0, 0])));
      };
      for (let i = 0; i < k; i++) {
        const xs = x0 + i * (seg + ga), xe = xs + seg;
        if (i % 2 === 0) {
          B = subtract(B, along(grown, xs - ga, xe + ga));
          A = add(A, along(profA, xs, xe));
        } else {
          A = subtract(A, along(grown, xs - ga, xe + ga));
          B = add(B, along(profB, xs, xe));
        }
      }
      const hole = { center: [(x0 + x1) / 2, ye, 0], axis: [1, 0, 0], length: L, radius: bore / 2 };
      A = subtract(A, keep(holeCutter(wasm, hole, { shape: 'flatTop', radius: bore / 2, up: [0, 0, 1], openEnds: [true, true] })));
      B = subtract(B, keep(holeCutter(wasm, hole, { shape: 'flatTop', radius: bore / 2, up: [0, 0, -1], openEnds: [true, true] })));
      for (const c of leadInCutters(wasm, hole, { size: 0.4, openEnds: [true, true], radius: bore / 2 })) A = subtract(A, keep(c));
      poseA = 'up';
      poseB = 'up';
      info.sizes = { pin, bore: Math.round(bore * 100) / 100, knuckles: k, radius: r, length: Math.round(L * 10) / 10 };
      if (pin <= 1.8) info.notes.push(`The hinge pin is a ${Math.ceil(L + 4)} mm length of 1.75 mm filament.`);
      else {
        const len = Math.round((L + 0.6) * 10) / 10;
        extras.push(sitOnFlat(wasm, alongX(wasm, pinSolid(wasm, (pin - 0.05) / 2, len, 0.4)), 0.85 * (pin / 2)));
        info.loose.push({ name: `Hinge pin \u00d8${pin} x ${len} mm`, count: 1 });
      }
      info.notes.push('Both halves print with their cut faces up, so every knuckle has a 45\u00b0 support under it and the pin hole is shaped for a sideways print. The lid opens about 120\u00b0.');
    } else {
      info.notes.push('Both halves print with their cut faces on the bed.');
    }

    // back to print coordinates
    const back = frame(sec.x, sec.y, sec.n, sec.o);
    const Aw = keep(A.transform(back)), Bw = keep(B.transform(back));
    if (o.layout === false) {
      // assembled, for checking fits: the two halves stay separate, since joining them would fuse the cut faces
      const halves = [Aw.translate([0, 0, 0]), Bw.translate([0, 0, 0])];
      T.push(...extras);
      return { solid: null, halves, info };
    }
    // turn each half so its cut face points down at the bed (or up), then set the pieces in a row from the
    // part's corner, on its bed level
    const faceA = sec.n, faceB = scale(sec.n, -1);
    const turn = (/** @type {any} */ m, /** @type {number[]} */ face, /** @type {string} */ pose) => keep(m.transform(turnOnto(face, pose === 'down' ? [0, 0, -1] : UP)));
    const row = [turn(Aw, faceA, poseA), turn(Bw, faceB, poseB), ...extras];
    T.push(...extras);
    let x = bb0.min[0];
    /** @type {any[]} */
    const placed = [];
    for (const p of row) {
      const pb = p.boundingBox();
      placed.push(keep(p.translate([x - pb.min[0], bb0.min[1] - pb.min[1], bb0.min[2] - pb.min[2]])));
      x += pb.max[0] - pb.min[0] + 6;
    }
    let solid = placed[0];
    for (let i = 1; i < placed.length; i++) solid = keep(solid.add(placed[i]));
    const out = solid.translate([0, 0, 0]);
    const parts = out.decompose();
    info.pieces = parts.length;
    free(parts);
    return { solid: out, info };
  } finally {
    free(T);
  }
}

// ---------- features at a point ----------

/** Typical brass heat-set insert pockets: hole diameter and insert length, mm. */
export const INSERTS = /** @type {Record<string, { hole: number, length: number }>} */ ({
  M2: { hole: 3.2, length: 4 },
  'M2.5': { hole: 3.6, length: 4 },
  M3: { hole: 4.0, length: 5.7 },
  M4: { hole: 5.6, length: 8.1 },
  M5: { hole: 6.4, length: 9.5 },
  M6: { hole: 8.0, length: 12.7 },
  M8: { hole: 9.7, length: 12.7 },
});

/** How far each material may stretch at a latch's root, as a fraction. */
export const LATCH_STRAIN = /** @type {Record<string, number>} */ ({ PLA: 0.02, PETG: 0.03, 'ASA-CF': 0.012, TPU: 0.1 });

/**
 * The size of a snap-fit latch arm. The arm bends like a cantilever, so the
 * hook can move sideways y = 0.67 * strain * L^2 / t; the length is chosen
 * so the root stretches no more than the material allows, less for a latch
 * that opens often.
 * @param {object} o
 * @param {string} o.material
 * @param {'once' | 'sometimes' | 'often'} o.often
 * @param {number} o.hook how far the hook sticks out, mm
 * @param {number} o.thickness arm thickness in the bending direction, mm
 * @returns {{ length: number, backAngle: number, strain: number }}
 */
export function latchSize(o) {
  const share = o.often === 'once' ? 1 : o.often === 'sometimes' ? 0.8 : 0.6;
  const strain = (LATCH_STRAIN[o.material] ?? 0.02) * share;
  const L = Math.sqrt((o.hook * o.thickness) / (0.67 * strain));
  return { length: Math.ceil(L * 2) / 2, backAngle: o.often === 'once' ? 90 : o.often === 'sometimes' ? 60 : 45, strain };
}

/** @typedef {'clearance' | 'nut' | 'insert' | 'latch' | 'window'} FeatureKind */

export const FEATURES = /** @type {const} */ ({
  clearance: 'Bolt clearance hole',
  nut: 'Nut trap',
  insert: 'Heat-set insert pocket',
  latch: 'Snap-fit latch arm',
  window: 'Latch window',
});

/**
 * @typedef {object} FeatureOptions
 * @property {FeatureKind} kind
 * @property {number[]} point on the surface, print coordinates
 * @property {number[]} normal outward, unit
 * @property {string} [size] metric size for holes (M2 to M8)
 * @property {number} [layer] layer height, for the skin a nut trap leaves over its bolt hole (default 0.2)
 * @property {number} [limit] overhang limit, degrees (default 45)
 * @property {string} [material]
 * @property {'once' | 'sometimes' | 'often'} [often] latch
 * @property {number} [hook] latch hook, mm (default 1)
 * @property {number} [thickness] latch arm thickness, mm (default 1.6)
 * @property {number} [width] latch arm or window width, mm (default 6)
 * @property {number} [height] window height, mm
 * @property {boolean} [flip] latch hook on the other side
 */

/** A frame at a point whose local z runs along the axis and local y toward up (made square to it). */
function pointFrame(/** @type {number[]} */ axis, /** @type {number[]} */ origin) {
  let u = plus(UP, scale(axis, -dot(UP, axis)));
  if (Math.hypot(u[0], u[1], u[2]) < 1e-6) u = plus([1, 0, 0], scale(axis, -axis[0]));
  u = unit(u);
  const x = cross(u, axis);
  return { x, y: u, z: axis, m: frame(x, u, axis, origin) };
}

/**
 * Add a feature at a point on a part.
 * @param {any} wasm
 * @param {any} part Manifold, print coordinates (not freed)
 * @param {ArrayLike<number>} pos the part's vertices, print coordinates (for wall thickness)
 * @param {ArrayLike<number>} idx
 * @param {FeatureOptions} o
 * @returns {{ solid: any, info: { notes: string[], warnings: string[], sizes: Record<string, number> } }}
 */
export function addFeature(wasm, part, pos, idx, o) {
  const { Manifold, CrossSection } = wasm;
  /** @type {any[]} */
  const T = [];
  const keep = (/** @type {any} */ m) => (T.push(m), m);
  const n = unit(o.normal);
  const p = o.point;
  const limit = o.limit ?? 45;
  const tilt = (Math.acos(Math.min(1, Math.abs(n[2]))) * 180) / Math.PI;
  const sideways = tilt > limit + 1;
  /** @type {{ notes: string[], warnings: string[], sizes: Record<string, number> }} */
  const info = { notes: [], warnings: [], sizes: {} };
  try {
    let result = part;
    const cutAll = (/** @type {any[]} */ cs) => {
      for (const c of cs) result = keep(result.subtract(keep(c)));
    };
    const T0 = o.kind === 'latch' ? 0 : wallThickness(pos, idx, p, n);
    if (o.kind !== 'latch' && !isFinite(T0)) throw new Error('That spot isn\u2019t on a closed wall.');
    if (o.kind !== 'latch') info.sizes.wall = Math.round(T0 * 100) / 100;
    if (o.kind === 'clearance') {
      const size = o.size ?? 'M3';
      const d = CLEARANCE[size];
      const hole = { center: plus(p, scale(n, -T0 / 2)), axis: n, length: T0, radius: d / 2 };
      cutAll([holeCutter(wasm, hole, { shape: sideways ? 'teardrop' : 'round', radius: d / 2, up: UP, openEnds: [true, true] }), ...leadInCutters(wasm, hole, { size: 0.4, openEnds: [false, true] })]);
      info.sizes.hole = d;
      info.notes.push(sideways ? `An ${size} clearance hole, ${d} mm, through the ${T0.toFixed(1)} mm wall, with a teardrop top so it prints without support.` : `An ${size} clearance hole, ${d} mm, through the ${T0.toFixed(1)} mm wall.`);
    } else if (o.kind === 'nut') {
      const size = o.size ?? 'M3';
      const ms = METRIC[size];
      const d = CLEARANCE[size];
      const depth = Math.round((Math.max(2.4, 0.8 * ms.d) + 0.4) * 10) / 10;
      if (T0 < depth + 1) throw new Error(`The wall is ${T0.toFixed(1)} mm thick here, and an ${size} nut trap needs about ${(depth + 1).toFixed(1)} mm.`);
      const af = ms.af + 0.3;
      const f = pointFrame(n, p);
      const hex = keep(CrossSection.circle(af / Math.sqrt(3), 6).rotate(90));
      const pocket = keep(hex.extrude(depth + 0.6).translate([0, 0, -depth]));
      cutAll([pocket.transform(f.m)]);
      // the bolt hole beyond the pocket; facing down, leave one layer over it to bridge
      const layer = o.layer ?? 0.2;
      const skin = n[2] < -0.9 ? layer : 0;
      const len = T0 - depth - skin;
      const hole = { center: plus(p, scale(n, -(depth + skin + len / 2))), axis: n, length: len + 0.02, radius: d / 2 };
      cutAll([holeCutter(wasm, hole, { shape: sideways ? 'teardrop' : 'round', radius: d / 2, up: UP, openEnds: [true, skin === 0] })]);
      info.sizes = { ...info.sizes, flats: af, depth, hole: d };
      info.notes.push(`A hex pocket ${af.toFixed(1)} mm across the flats and ${depth} mm deep for an ${size} nut, with a ${d} mm hole on through.`);
      if (sideways) info.notes.push('A corner of the hex points up, so the pocket\u2019s roof slopes and prints without support.');
      if (skin) info.notes.push('A one-layer skin covers the bolt hole so the pocket\u2019s roof can bridge. Push the bolt through it.');
    } else if (o.kind === 'insert') {
      const size = o.size ?? 'M3';
      const ins = INSERTS[size];
      const depth = Math.round((ins.length + 1) * 10) / 10;
      if (T0 < ins.length + 0.8) throw new Error(`The wall is ${T0.toFixed(1)} mm thick here, and an ${size} insert is ${ins.length} mm long.`);
      const len = Math.min(depth, T0 - 0.8);
      const hole = { center: plus(p, scale(n, -len / 2)), axis: n, length: len, radius: ins.hole / 2 };
      cutAll([holeCutter(wasm, hole, { shape: sideways ? 'flatTop' : 'round', radius: ins.hole / 2, up: UP, openEnds: [false, true] }), ...leadInCutters(wasm, hole, { size: 0.5, openEnds: [false, true] })]);
      info.sizes = { ...info.sizes, hole: ins.hole, depth: Math.round(len * 10) / 10 };
      info.notes.push(`A ${ins.hole} mm pocket ${len.toFixed(1)} mm deep for a typical ${size} x ${ins.length} mm brass insert, with room below for the plastic it pushes in.`);
    } else if (o.kind === 'window') {
      const w = (o.width ?? 6) + 0.6, h = (o.height ?? 3) + 0.6;
      const f = pointFrame(n, p);
      const box = keep(Manifold.cube([w, h, T0 + 1.2]).translate([-w / 2, -h / 2, -T0 - 0.6]));
      cutAll([box.transform(f.m)]);
      info.sizes = { ...info.sizes, width: Math.round(w * 10) / 10, height: Math.round(h * 10) / 10 };
      info.notes.push(`A ${w.toFixed(1)} x ${h.toFixed(1)} mm window through the ${T0.toFixed(1)} mm wall for a latch hook to catch in.`);
      if (sideways && w > 10) info.warnings.push('The window\u2019s top bridges more than 10 mm, which may sag a little.');
    } else if (o.kind === 'latch') {
      const t = o.thickness ?? 1.6, y = o.hook ?? 1, bw = o.width ?? 6;
      const sz = latchSize({ material: o.material ?? 'PLA', often: o.often ?? 'sometimes', hook: y, thickness: t });
      const L = sz.length;
      const c = Math.min(t / 2, 1);
      const hr = y / Math.tan((30 * Math.PI) / 180);
      const flat = 0.4;
      const back = sz.backAngle >= 89 ? 0 : y / Math.tan((sz.backAngle * Math.PI) / 180);
      const ub = L - hr - flat;
      const prof = [[-0.5, -t / 2 - c], [0, -t / 2 - c], [c, -t / 2], [L, -t / 2], [L, t / 2], [L - hr, t / 2 + y], [ub, t / 2 + y], [ub - back, t / 2], [c, t / 2], [0, t / 2 + c], [-0.5, t / 2 + c]];
      const cs = keep(new CrossSection([ccw(prof)]));
      const arm = keep(cs.extrude(bw).translate([0, 0, -bw / 2]));
      // local x along the normal (out of the face), local y the way the hook points, local z across the arm
      let s = cross(n, UP);
      if (Math.hypot(s[0], s[1], s[2]) < 0.3) s = cross(n, [1, 0, 0]);
      s = unit(s);
      if (o.flip) s = scale(s, -1);
      const z = cross(n, s);
      result = keep(result.add(keep(arm.transform(frame(n, s, z, p)))));
      info.sizes = { ...info.sizes, length: L, thickness: t, hook: y, width: bw, back: sz.backAngle, hookLength: Math.round((hr + flat + back) * 10) / 10 };
      info.notes.push(`An arm ${L} mm long and ${t} mm thick, so the ${y} mm hook bends it no more than ${(sz.strain * 100).toFixed(1)}% at the root. ${sz.backAngle >= 89 ? 'The hook\u2019s square back holds for good.' : 'The hook\u2019s sloped back lets go with a firm pull.'}`);
      if (Math.abs(n[2]) > 0.7) info.warnings.push('This arm stands up as the part sits, so it would break along a layer. Put latches on side faces, or turn the part so this face points sideways.');
    }
    if (result === part) throw new Error('Nothing was added.');
    const out = result.translate([0, 0, 0]);
    return { solid: out, info };
  } finally {
    free(T);
  }
}
