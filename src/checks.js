/**
 * Deeper checks on a part as it sits for printing (z up): walls too thin
 * for the nozzle, small posts that wobble or snap, sharp inside corners
 * where stress gathers, flat ceilings wider than the printer can bridge,
 * and snap-fit latch arms already in the model.
 *
 * Everything takes a part's own vertices and triangles in print
 * coordinates, with its edge neighbors from mesh-topology's buildNeighbors.
 * Face numbers in the results are the part's own.
 */
import { buildNeighbors, buildVertexFaces } from './mesh-topology.js';

/** @param {number[]} a @param {number[]} b */
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** @param {number[]} a @param {number[]} b */
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** @param {number[]} a */
const unit = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Normal (unit), centroid and area of every triangle. */
export function faceGeometry(/** @type {ArrayLike<number>} */ P, /** @type {ArrayLike<number>} */ I) {
  const F = I.length / 3;
  const n = new Float32Array(F * 3), c = new Float32Array(F * 3), area = new Float32Array(F);
  for (let f = 0; f < F; f++) {
    const a = I[f * 3] * 3, b = I[f * 3 + 1] * 3, d = I[f * 3 + 2] * 3;
    const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const e2 = [P[d] - P[a], P[d + 1] - P[a + 1], P[d + 2] - P[a + 2]];
    const x = cross(e1, e2);
    const l = Math.hypot(x[0], x[1], x[2]);
    area[f] = l / 2;
    if (l > 0) for (let k = 0; k < 3; k++) n[f * 3 + k] = x[k] / l;
    for (let k = 0; k < 3; k++) c[f * 3 + k] = (P[a + k] + P[b + k] + P[d + k]) / 3;
  }
  return { n, c, area };
}

// ---------- a bounding volume tree, for fast ray casts ----------

/**
 * @typedef {object} Bvh
 * @property {Float32Array} box per node: min x y z, max x y z
 * @property {Int32Array} kids per node: left, right (or -1, -1 for a leaf)
 * @property {Int32Array} span per node: first, count into order
 * @property {Int32Array} order triangle numbers
 * @property {ArrayLike<number>} P
 * @property {ArrayLike<number>} I
 */

/**
 * Build a tree over a mesh's triangles (median split on the longest side).
 * @param {ArrayLike<number>} P
 * @param {ArrayLike<number>} I
 * @returns {Bvh}
 */
export function buildBvh(P, I) {
  const F = I.length / 3;
  const order = new Int32Array(F);
  const cen = new Float32Array(F * 3);
  const tb = new Float32Array(F * 6);
  for (let f = 0; f < F; f++) {
    order[f] = f;
    for (let k = 0; k < 3; k++) {
      const a = P[I[f * 3] * 3 + k], b = P[I[f * 3 + 1] * 3 + k], c = P[I[f * 3 + 2] * 3 + k];
      tb[f * 6 + k] = Math.min(a, b, c);
      tb[f * 6 + 3 + k] = Math.max(a, b, c);
      cen[f * 3 + k] = (a + b + c) / 3;
    }
  }
  const cap = Math.max(1, 2 * Math.ceil(F / 4));
  let box = new Float32Array(cap * 6), kids = new Int32Array(cap * 2), span = new Int32Array(cap * 2);
  let count = 0;
  const grow = () => {
    const nb = new Float32Array(box.length * 2); nb.set(box); box = nb;
    const nk = new Int32Array(kids.length * 2); nk.set(kids); kids = nk;
    const ns = new Int32Array(span.length * 2); ns.set(span); span = ns;
  };
  /** @type {[number, number, number][]} node, first, count */
  const todo = [];
  const make = (/** @type {number} */ first, /** @type {number} */ n) => {
    if (count * 6 + 6 > box.length) grow();
    const id = count++;
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = first; i < first + n; i++) {
      const f = order[i];
      for (let k = 0; k < 3; k++) {
        if (tb[f * 6 + k] < b[k]) b[k] = tb[f * 6 + k];
        if (tb[f * 6 + 3 + k] > b[3 + k]) b[3 + k] = tb[f * 6 + 3 + k];
      }
    }
    box.set(b, id * 6);
    kids[id * 2] = kids[id * 2 + 1] = -1;
    span[id * 2] = first;
    span[id * 2 + 1] = n;
    if (n > 6) todo.push([id, first, n]);
    return id;
  };
  if (F) make(0, F);
  while (todo.length) {
    const [id, first, n] = /** @type {[number, number, number]} */ (todo.pop());
    const ext = [0, 1, 2].map((k) => box[id * 6 + 3 + k] - box[id * 6 + k]);
    const ax = ext[0] >= ext[1] && ext[0] >= ext[2] ? 0 : ext[1] >= ext[2] ? 1 : 2;
    const part = Array.from(order.subarray(first, first + n)).sort((a, b) => cen[a * 3 + ax] - cen[b * 3 + ax]);
    order.set(part, first);
    const h = n >> 1;
    const l = make(first, h);
    const r = make(first + h, n - h);
    kids[id * 2] = l;
    kids[id * 2 + 1] = r;
  }
  return { box, kids, span, order, P, I };
}

/**
 * Nearest triangle a ray hits beyond tMin.
 * @param {Bvh} T
 * @param {number[]} o
 * @param {number[]} d unit direction
 * @param {number} [tMin]
 * @param {number} [skip] a triangle to ignore (the one the ray starts on)
 * @returns {{ t: number, face: number } | null}
 */
export function rayBvh(T, o, d, tMin = 1e-5, skip = -1) {
  const { box, kids, span, order, P, I } = T;
  if (!order.length) return null;
  const inv = [1 / d[0], 1 / d[1], 1 / d[2]];
  let best = Infinity, face = -1;
  const stack = [0];
  while (stack.length) {
    const id = /** @type {number} */ (stack.pop());
    let t0 = tMin, t1 = best;
    for (let k = 0; k < 3; k++) {
      let a = (box[id * 6 + k] - o[k]) * inv[k], b = (box[id * 6 + 3 + k] - o[k]) * inv[k];
      if (a > b) { const s = a; a = b; b = s; }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) break;
    }
    if (t0 > t1) continue;
    if (kids[id * 2] >= 0) {
      stack.push(kids[id * 2], kids[id * 2 + 1]);
      continue;
    }
    for (let i = span[id * 2]; i < span[id * 2] + span[id * 2 + 1]; i++) {
      const f = order[i];
      if (f === skip) continue;
      const a = I[f * 3] * 3, b = I[f * 3 + 1] * 3, c = I[f * 3 + 2] * 3;
      const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2];
      const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
      const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-12) continue;
      const iv = 1 / det;
      const sx = o[0] - P[a], sy = o[1] - P[a + 1], sz = o[2] - P[a + 2];
      const u = (sx * px + sy * py + sz * pz) * iv;
      if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
      const v = (d[0] * qx + d[1] * qy + d[2] * qz) * iv;
      if (v < 0 || u + v > 1) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) * iv;
      if (t > tMin && t < best) { best = t; face = f; }
    }
  }
  return face < 0 ? null : { t: best, face };
}

/** Connected groups of flagged faces. */
function groupFaces(/** @type {Uint8Array} */ flag, /** @type {Int32Array} */ nb) {
  const F = flag.length;
  const seen = new Uint8Array(F);
  /** @type {number[][]} */
  const groups = [];
  for (let s = 0; s < F; s++) {
    if (!flag[s] || seen[s]) continue;
    const g = [];
    const stack = [s];
    seen[s] = 1;
    while (stack.length) {
      const f = /** @type {number} */ (stack.pop());
      g.push(f);
      for (let k = 0; k < 3; k++) {
        const h = nb[f * 3 + k];
        if (h >= 0 && flag[h] && !seen[h]) { seen[h] = 1; stack.push(h); }
      }
    }
    groups.push(g);
  }
  return groups;
}

// ---------- thin walls ----------

/**
 * @typedef {object} ThinSpot
 * @property {number[][]} sides the faces on each side of the wall (one or two lists)
 * @property {number} thinnest mm, at the thinnest tenth of it
 * @property {number} typical mm, at the middle of it
 * @property {number} area mm2 of the larger side
 * @property {'side' | 'flat'} kind a side wall (thin across, against the nozzle) or a flat floor or roof (thin top to bottom, against the layer)
 * @property {'gone' | 'single'} severity too thin to print at all, or only one line thick
 * @property {number[]} center
 * @property {number} target the thickness that prints well, mm
 * @property {number[]} room for each side, the open space in front of it before the part (or the bed) again, mm
 */

/**
 * Thickness of the part behind each face: cast inward from the middle of the
 * face to the far side. A face whose ray meets nothing facing back reads
 * Infinity. far holds the face the ray met (or -1).
 * @param {ArrayLike<number>} P
 * @param {ArrayLike<number>} I
 * @param {Bvh} [bvh]
 * @returns {{ t: Float32Array, far: Int32Array }}
 */
export function faceDepths(P, I, bvh) {
  const T = bvh ?? buildBvh(P, I);
  const { n, c } = faceGeometry(P, I);
  const F = I.length / 3;
  const t = new Float32Array(F).fill(Infinity);
  const far = new Int32Array(F).fill(-1);
  for (let f = 0; f < F; f++) {
    const d = [-n[f * 3], -n[f * 3 + 1], -n[f * 3 + 2]];
    if (!d[0] && !d[1] && !d[2]) continue;
    const h = rayBvh(T, [c[f * 3], c[f * 3 + 1], c[f * 3 + 2]], d, 1e-4, f);
    if (!h) continue;
    const g = h.face;
    if (n[g * 3] * d[0] + n[g * 3 + 1] * d[1] + n[g * 3 + 2] * d[2] < 0.5) continue;
    t[f] = h.t;
    far[f] = g;
  }
  return { t, far };
}

/** Thickness of the part behind each face (see faceDepths). */
export function faceThicknesses(/** @type {ArrayLike<number>} */ P, /** @type {ArrayLike<number>} */ I, /** @type {Bvh} */ bvh) {
  return faceDepths(P, I, bvh).t;
}

/**
 * Walls thinner than the nozzle can print well: side walls under two nozzle
 * widths, and floors or roofs under two layers. The two faces of one wall
 * come back as one spot.
 * @param {ArrayLike<number>} P
 * @param {ArrayLike<number>} I
 * @param {Int32Array} nb
 * @param {{ nozzle: number, layer: number, depths?: { t: Float32Array, far: Int32Array }, bvh?: Bvh, bedZ?: number }} o
 * @returns {ThinSpot[]}
 */
export function thinWalls(P, I, nb, o) {
  const { t, far } = o.depths ?? faceDepths(P, I);
  const { n, c, area } = faceGeometry(P, I);
  const F = I.length / 3;
  const flag = new Uint8Array(F);
  for (let f = 0; f < F; f++) {
    // under 0.05 mm is a seam where two surfaces touch, not a wall
    if (!isFinite(t[f]) || t[f] < 0.05 || area[f] <= 0) continue;
    const side = Math.abs(n[f * 3 + 2]) < 0.7;
    if (side ? t[f] < 2 * o.nozzle - 1e-3 : t[f] < 2 * o.layer - 1e-3) flag[f] = 1;
  }
  const groups = groupFaces(flag, nb).filter((g) => g.reduce((a, f) => a + area[f], 0) >= 1);
  const T = o.bvh ?? buildBvh(P, I);
  /** open space in front of a side: the nearest the part (or the bed) comes back, over its faces */
  const roomOf = (/** @type {number[]} */ g) => {
    let r = Infinity;
    for (const f of g) {
      const d = [n[f * 3], n[f * 3 + 1], n[f * 3 + 2]];
      const h = rayBvh(T, [c[f * 3], c[f * 3 + 1], c[f * 3 + 2]], d, 1e-4, f);
      if (h) r = Math.min(r, h.t);
      if (o.bedZ !== undefined && d[2] < -1e-3) r = Math.min(r, (c[f * 3 + 2] - o.bedZ) / -d[2]);
    }
    return r;
  };
  const gid = new Int32Array(F).fill(-1);
  groups.forEach((g, i) => { for (const f of g) gid[f] = i; });
  const used = new Uint8Array(groups.length);
  /** @type {ThinSpot[]} */
  const out = [];
  groups.forEach((g, i) => {
    if (used[i]) return;
    used[i] = 1;
    // the group most of this one's rays land in is the wall's other side
    /** @type {Map<number, number>} */
    const votes = new Map();
    for (const f of g) {
      const h = far[f] >= 0 ? gid[far[f]] : -1;
      if (h >= 0 && h !== i && !used[h]) votes.set(h, (votes.get(h) ?? 0) + area[f]);
    }
    let other = -1, best = 0;
    for (const [h, v] of votes) if (v > best) { best = v; other = h; }
    const sides = [g];
    if (other >= 0) { used[other] = 1; sides.push(groups[other]); }
    let side = 0, all = 0;
    const cen = [0, 0, 0];
    /** @type {[number, number][]} */
    const ts = [];
    for (const s of sides) for (const f of s) {
      ts.push([t[f], area[f]]);
      all += area[f];
      if (Math.abs(n[f * 3 + 2]) < 0.7) side += area[f];
      for (let k = 0; k < 3; k++) cen[k] += c[f * 3 + k] * area[f];
    }
    // the thinnest tenth by area, so a sliver at a feathered edge doesn't read as 0
    ts.sort((a, b) => a[0] - b[0]);
    let acc = 0, thin = ts[0][0];
    for (const [tt, a] of ts) { acc += a; thin = tt; if (acc >= 0.1 * all) break; }
    let typ = thin;
    acc = 0;
    for (const [tt, a] of ts) { acc += a; typ = tt; if (acc >= 0.5 * all) break; }
    const kind = side >= all / 2 ? 'side' : 'flat';
    out.push({
      sides,
      thinnest: Math.round(thin * 100) / 100,
      typical: Math.round(typ * 100) / 100,
      area: Math.max(...sides.map((s) => s.reduce((a, f) => a + area[f], 0))),
      kind,
      severity: kind === 'side' ? (thin < o.nozzle - 1e-3 ? 'gone' : 'single') : thin < o.layer - 1e-3 ? 'gone' : 'single',
      center: cen.map((v) => v / (all || 1)),
      target: kind === 'side' ? 2 * o.nozzle : 2 * o.layer,
      room: sides.map(roomOf),
    });
  });
  return out.sort((x, y) => y.area - x.area);
}

/**
 * The solid that thickens a thin wall to its target: each side grows outward
 * by its share (half each when both sides are free, all of it on one side
 * when the other sits on the bed or wasn't found). Unite it with the part.
 * @param {any} wasm
 * @param {ArrayLike<number>} P
 * @param {ArrayLike<number>} I
 * Returns null when neither side has room to grow without closing a gap
 * beside it.
 * @param {ThinSpot} spot
 * @param {{ bedZ: number, clearance?: number }} o
 * @returns {any | null} Manifold
 */
export function thickenSolid(wasm, P, I, spot, o) {
  const { n } = faceGeometry(P, I);
  const onBed = (/** @type {number[]} */ s) => s.every((f) => {
    if (n[f * 3 + 2] > -0.7) return false;
    for (let k = 0; k < 3; k++) if (P[I[f * 3 + k] * 3 + 2] > o.bedZ + 0.05) return false;
    return true;
  });
  const need = Math.max(0, spot.target - spot.thinnest);
  // grow a side only where it leaves the open space in front of it at least this wide
  const clear = o.clearance ?? 0.4;
  let free = spot.sides.filter((s, i) => !onBed(s) && spot.room[i] >= need / 2 + clear);
  if (free.length === 1 && spot.room[spot.sides.indexOf(free[0])] < need + clear) free = [];
  const grow = need / (free.length || 1) + 0.02;
  /** @type {any[]} */
  const prisms = [];
  for (const s of free) {
    // one direction per corner, shared by the faces around it, so neighboring prisms meet without gaps
    /** @type {Map<number, number[]>} */
    const vn = new Map();
    for (const f of s) for (let k = 0; k < 3; k++) {
      const v = I[f * 3 + k];
      const a = vn.get(v) ?? [0, 0, 0];
      for (let j = 0; j < 3; j++) a[j] += n[f * 3 + j];
      vn.set(v, a);
    }
    for (const [v, a] of vn) vn.set(v, unit(a));
    for (const f of s) {
      const pts = [];
      for (let k = 0; k < 3; k++) {
        const v = I[f * 3 + k];
        const d = /** @type {number[]} */ (vn.get(v));
        const p = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
        // start a hair inside, so the prism overlaps the wall it grows from
        pts.push(p.map((x, j) => x - d[j] * 0.02), p.map((x, j) => x + d[j] * grow));
      }
      prisms.push(wasm.Manifold.hull(pts));
    }
  }
  if (!prisms.length) return null;
  const u = wasm.Manifold.union(prisms);
  for (const m of prisms) m.delete();
  return u;
}

// ---------- small posts ----------

/**
 * @typedef {object} Post
 * @property {number[]} center [x, y]
 * @property {number} width narrowest across, mm
 * @property {number} height mm
 * @property {number} z0 where it starts
 * @property {number} z1 where it ends
 */

/**
 * Small posts: slices of the part where a small island stands for a height
 * of at least three times its width (and 5 mm), so it wobbles as it prints
 * and snaps easily along a layer.
 * @param {any} wasm Manifold module
 * @param {any} part Manifold in print coordinates
 * @param {{ width?: number, ratio?: number, minHeight?: number, step?: number }} [o]
 * @returns {Post[]}
 */
export function smallPosts(wasm, part, o = {}) {
  const maxW = o.width ?? 3;
  const ratio = o.ratio ?? 3;
  const minH = o.minHeight ?? 5;
  const bb = part.boundingBox();
  const H = bb.max[2] - bb.min[2];
  const step = o.step ?? Math.max(0.4, H / 200);
  /** @type {{ cx: number, cy: number, w: number, z0: number, z1: number, open: boolean }[]} */
  let runs = [];
  /** @type {Post[]} */
  const out = [];
  const close = (/** @type {typeof runs[number]} */ r) => {
    const h = r.z1 - r.z0;
    if (h >= minH && h >= ratio * r.w) out.push({ center: [r.cx, r.cy], width: r.w, height: h, z0: r.z0, z1: r.z1 });
  };
  for (let z = bb.min[2] + step / 2; z < bb.max[2]; z += step) {
    const cs = part.slice(z);
    const islands = cs.decompose();
    cs.delete();
    /** @type {{ cx: number, cy: number, w: number }[]} */
    const small = [];
    for (const is of islands) {
      const b = is.bounds();
      const w = Math.min(b.max[0] - b.min[0], b.max[1] - b.min[1]);
      const l = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]);
      if (w <= maxW && l <= 2 * maxW) small.push({ cx: (b.min[0] + b.max[0]) / 2, cy: (b.min[1] + b.max[1]) / 2, w: l });
      is.delete();
    }
    for (const r of runs) r.open = false;
    for (const s of small) {
      const r = runs.find((q) => !q.open && Math.hypot(q.cx - s.cx, q.cy - s.cy) < Math.max(1, s.w));
      if (r) {
        r.open = true;
        r.z1 = z + step / 2;
        r.w = Math.max(r.w, s.w);
        r.cx = s.cx;
        r.cy = s.cy;
      } else runs.push({ cx: s.cx, cy: s.cy, w: s.w, z0: z - step / 2, z1: z + step / 2, open: true });
    }
    for (const r of runs) if (!r.open) close(r);
    runs = runs.filter((r) => r.open);
  }
  for (const r of runs) close(r);
  return out.map((p) => ({ ...p, width: Math.round(p.width * 100) / 100, height: Math.round(p.height * 10) / 10 }));
}

// ---------- sharp inside corners ----------

/**
 * @typedef {object} Corner
 * @property {number[]} p0 one end of the corner line
 * @property {number[]} p1 the other end
 * @property {number[]} n1 one face's outward normal
 * @property {number[]} n2 the other's
 * @property {number} angle the air angle between the two faces, degrees (90 for a square inside corner)
 * @property {number} length mm
 * @property {number[]} faces triangles along it
 */

/**
 * Sharp inside corners: edges where two flat faces meet with air on the
 * inside of an angle of 30 to 120 degrees, joined into lines.
 * @param {ArrayLike<number>} P
 * @param {ArrayLike<number>} I
 * @param {Int32Array} nb
 * @param {{ minLength?: number }} [o]
 * @returns {Corner[]}
 */
export function insideCorners(P, I, nb, o = {}) {
  const minL = o.minLength ?? 2;
  const { n, c } = faceGeometry(P, I);
  const F = I.length / 3;
  /** @type {Map<string, { dir: number[], n1: number[], n2: number[], angle: number, ivs: [number, number, number, number][], base: number[] }>} */
  const lines = new Map();
  const q = (/** @type {number} */ v) => Math.round(v * 50) / 50;
  for (let f = 0; f < F; f++) {
    for (let k = 0; k < 3; k++) {
      const g = nb[f * 3 + k];
      if (g < f) continue;
      const n1 = [n[f * 3], n[f * 3 + 1], n[f * 3 + 2]], n2 = [n[g * 3], n[g * 3 + 1], n[g * 3 + 2]];
      const cosT = dot(n1, n2);
      if (cosT > 0.5) continue; // turns less than 60 degrees
      // concave when the other face's middle sits in front of this face
      const dc = [c[g * 3] - c[f * 3], c[g * 3 + 1] - c[f * 3 + 1], c[g * 3 + 2] - c[f * 3 + 2]];
      if (dot(dc, n1) <= 1e-6) continue;
      const turn = (Math.acos(Math.max(-1, Math.min(1, cosT))) * 180) / Math.PI;
      const air = 180 - turn;
      if (air < 30 || air > 120.5) continue;
      const a = I[f * 3 + k] * 3, b = I[f * 3 + ((k + 1) % 3)] * 3;
      const pa = [P[a], P[a + 1], P[a + 2]], pb = [P[b], P[b + 1], P[b + 2]];
      let dir = unit([pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]]);
      // one direction per line, so both windings land in the same bucket
      const big = Math.abs(dir[0]) > Math.abs(dir[1]) ? (Math.abs(dir[0]) > Math.abs(dir[2]) ? 0 : 2) : Math.abs(dir[1]) > Math.abs(dir[2]) ? 1 : 2;
      if (dir[big] < 0) dir = dir.map((v) => -v);
      const [m1, m2] = [n1, n2].sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]);
      // the line: its direction, the face pair, and where it crosses the plane through the origin square to it
      const t0 = dot(pa, dir);
      const foot = [pa[0] - t0 * dir[0], pa[1] - t0 * dir[1], pa[2] - t0 * dir[2]];
      const key = [...dir, ...m1, ...m2, ...foot].map((v) => q(v)).join(',');
      let L = lines.get(key);
      if (!L) lines.set(key, (L = { dir, n1: m1, n2: m2, angle: air, ivs: [], base: foot }));
      const ta = dot(pa, dir), tb = dot(pb, dir);
      L.ivs.push([Math.min(ta, tb), Math.max(ta, tb), f, g]);
    }
  }
  /** @type {Corner[]} */
  const out = [];
  for (const L of lines.values()) {
    L.ivs.sort((x, y) => x[0] - y[0]);
    let cur = null;
    const flush = () => {
      if (cur && cur.t1 - cur.t0 >= minL) {
        const p = (/** @type {number} */ t) => [L.base[0] + t * L.dir[0], L.base[1] + t * L.dir[1], L.base[2] + t * L.dir[2]];
        out.push({ p0: p(cur.t0), p1: p(cur.t1), n1: L.n1, n2: L.n2, angle: Math.round(L.angle), length: Math.round((cur.t1 - cur.t0) * 10) / 10, faces: [...new Set(cur.faces)] });
      }
    };
    for (const [a, b, f, g] of L.ivs) {
      if (cur && a <= cur.t1 + 1e-3) {
        cur.t1 = Math.max(cur.t1, b);
        cur.faces.push(f, g);
      } else {
        flush();
        cur = { t0: a, t1: b, faces: [f, g] };
      }
    }
    flush();
  }
  return out.sort((x, y) => y.length - x.length);
}

/**
 * The filler that rounds an inside corner: the air between the two faces and
 * a circle of radius r touching both, as a solid along the corner line.
 * Unite it with the part.
 * With chamfer, a straight 45-degree style fill instead of a round one
 * (better under a ceiling, where a round fill would be an overhang).
 * @param {any} wasm
 * @param {Corner} k
 * @param {number} r
 * @param {{ chamfer?: boolean }} [o]
 * @returns {any} Manifold
 */
export function cornerFiller(wasm, k, r, o = {}) {
  const e = unit([k.p1[0] - k.p0[0], k.p1[1] - k.p0[1], k.p1[2] - k.p0[2]]);
  // along each face, away from the corner: square to the line and to the face's normal, pointing out of the other face
  const along = (/** @type {number[]} */ nA, /** @type {number[]} */ nB) => {
    let u = unit(cross(e, nA));
    if (dot(u, nB) < 0) u = u.map((v) => -v);
    return u;
  };
  const u1 = along(k.n1, k.n2), u2 = along(k.n2, k.n1);
  const x = u1;
  const y = unit(cross(e, x));
  const to2 = (/** @type {number[]} */ v) => [dot(v, x), dot(v, y)];
  const a1 = to2(u1), a2 = to2(u2);
  const alpha = Math.acos(Math.max(-1, Math.min(1, a1[0] * a2[0] + a1[1] * a2[1])));
  const d = r / Math.tan(alpha / 2);
  const bis = [(a1[0] + a2[0]) / 2, (a1[1] + a2[1]) / 2];
  const bl = Math.hypot(bis[0], bis[1]) || 1;
  const cc = [(bis[0] / bl) * (r / Math.sin(alpha / 2)), (bis[1] / bl) * (r / Math.sin(alpha / 2))];
  const t1 = [a1[0] * d, a1[1] * d], t2 = [a2[0] * d, a2[1] * d];
  // the arc from t1 to t2 on the side facing the corner
  const s1 = Math.atan2(t1[1] - cc[1], t1[0] - cc[0]);
  let s2 = Math.atan2(t2[1] - cc[1], t2[0] - cc[0]);
  let ds = s2 - s1;
  while (ds > Math.PI) ds -= 2 * Math.PI;
  while (ds < -Math.PI) ds += 2 * Math.PI;
  /** @type {number[][]} */
  const pts = [[-0.05 * (bis[0] / bl), -0.05 * (bis[1] / bl)], t1];
  const N = o.chamfer ? 1 : 16;
  for (let i = 1; i < N; i++) {
    const s = s1 + (ds * i) / N;
    pts.push([cc[0] + r * Math.cos(s), cc[1] + r * Math.sin(s)]);
  }
  pts.push(t2);
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    area += p[0] * q[1] - q[0] * p[1];
  }
  const cs = new wasm.CrossSection([area < 0 ? pts.slice().reverse() : pts]);
  const len = Math.hypot(k.p1[0] - k.p0[0], k.p1[1] - k.p0[1], k.p1[2] - k.p0[2]);
  const prism = cs.extrude(len);
  cs.delete();
  const m = prism.transform([x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, e[0], e[1], e[2], 0, k.p0[0], k.p0[1], k.p0[2], 1]);
  prism.delete();
  return m;
}

// ---------- long bridges ----------

/**
 * @typedef {object} Bridge
 * @property {number[]} faces
 * @property {number} width narrowest span, mm
 * @property {number} area mm2
 * @property {number} z height of the ceiling
 */

/**
 * Flat ceilings (facing within 10 degrees of straight down, above the bed)
 * wider than the printer's longest bridge.
 * @param {ArrayLike<number>} P
 * @param {ArrayLike<number>} I
 * @param {Int32Array} nb
 * @param {{ limit: number, bedZ: number }} o
 * @returns {Bridge[]}
 */
export function longBridges(P, I, nb, o) {
  const { n, c, area } = faceGeometry(P, I);
  const F = I.length / 3;
  const flag = new Uint8Array(F);
  for (let f = 0; f < F; f++) if (n[f * 3 + 2] < -0.985 && c[f * 3 + 2] > o.bedZ + 0.05) flag[f] = 1;
  /** @type {Bridge[]} */
  const out = [];
  for (const faces of groupFaces(flag, nb)) {
    const w = spanWidth(P, I, faces);
    if (w <= o.limit) continue;
    let a = 0, z = 0;
    for (const f of faces) { a += area[f]; z += c[f * 3 + 2] * area[f]; }
    out.push({ faces, width: Math.round(w * 10) / 10, area: a, z: Math.round((z / (a || 1)) * 10) / 10 });
  }
  return out.sort((x, y) => y.width - x.width);
}

/** Narrowest width of a patch seen from above, over turns of 2 degrees. */
function spanWidth(/** @type {ArrayLike<number>} */ P, /** @type {ArrayLike<number>} */ I, /** @type {number[]} */ faces) {
  const vs = new Set();
  for (const f of faces) for (let j = 0; j < 3; j++) vs.add(I[f * 3 + j]);
  const xy = [...vs].map((v) => [P[v * 3], P[v * 3 + 1]]);
  let best = Infinity;
  for (let a = 0; a < 180; a += 2) {
    const cx = Math.cos((a * Math.PI) / 180), cy = Math.sin((a * Math.PI) / 180);
    let lo = Infinity, hi = -Infinity;
    for (const [x, y] of xy) {
      const d = x * cx + y * cy;
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
    best = Math.min(best, hi - lo);
  }
  return best;
}

// ---------- latch arms already in the model ----------

/**
 * @typedef {object} LatchArm
 * @property {number[]} faces the arm's broad face
 * @property {number} thickness mm
 * @property {number} length root to tip, mm
 * @property {number} width mm
 * @property {number} hook how far a hook stands proud near the tip, mm (0 if none was found)
 * @property {number} leadIn the hook's front face, degrees from the arm (90 = square, no lead-in; 0 if no hook)
 * @property {number[]} axis root to tip, unit
 * @property {number[]} across across the arm's width, unit
 * @property {number[]} normal the broad face's outward normal
 * @property {number[]} root middle of the root edge
 * @property {boolean} standsUp the arm runs up and down as the part sits, so the layers run across it
 */

/**
 * Snap-fit arms: thin flat strips (0.6 to 3.5 mm thick, wider than thick and
 * at least four times as long as thick) joined to the part along one short
 * end and free along both long edges, usually with a hook near the tip.
 * @param {ArrayLike<number>} P
 * @param {ArrayLike<number>} I
 * @param {Int32Array} nb
 * @param {{ depths?: { t: Float32Array, far: Int32Array } }} [o]
 * @returns {LatchArm[]}
 */
export function latchArms(P, I, nb, o = {}) {
  const { t } = o.depths ?? faceDepths(P, I);
  const { n, c, area } = faceGeometry(P, I);
  const F = I.length / 3;
  const inArm = new Uint8Array(F);
  for (let f = 0; f < F; f++) if (t[f] >= 0.6 && t[f] <= 3.5 && area[f] > 0) inArm[f] = 1;
  const seen = new Uint8Array(F);
  /** @type {LatchArm[]} */
  const out = [];
  for (let s = 0; s < F; s++) {
    if (!inArm[s] || seen[s]) continue;
    const ns = [n[s * 3], n[s * 3 + 1], n[s * 3 + 2]];
    const patch = [];
    const stack = [s];
    seen[s] = 1;
    while (stack.length) {
      const f = /** @type {number} */ (stack.pop());
      patch.push(f);
      for (let k = 0; k < 3; k++) {
        const g = nb[f * 3 + k];
        if (g >= 0 && !seen[g] && inArm[g] && n[g * 3] * ns[0] + n[g * 3 + 1] * ns[1] + n[g * 3 + 2] * ns[2] > 0.995) {
          seen[g] = 1;
          stack.push(g);
        }
      }
    }
    let A = 0, th = 0;
    for (const f of patch) { A += area[f]; th += t[f] * area[f]; }
    if (A < 4) continue;
    th /= A;
    const set = new Set(patch);
    const vids = new Set();
    for (const f of patch) for (let k = 0; k < 3; k++) vids.add(I[f * 3 + k]);
    const vs = [...vids].map((v) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]);
    // the strip's long direction: the turn in its plane where it is narrowest across
    const e1 = unit(Math.abs(ns[2]) < 0.9 ? cross(ns, [0, 0, 1]) : cross(ns, [1, 0, 0]));
    const e2 = cross(ns, e1);
    let bestW = Infinity, L1 = e1, L2 = e2;
    for (let a = 0; a < 180; a += 3) {
      const ca = Math.cos((a * Math.PI) / 180), sa = Math.sin((a * Math.PI) / 180);
      const u = e1.map((v, k) => v * ca + e2[k] * sa);
      const w = cross(ns, u);
      let lo = Infinity, hi = -Infinity;
      for (const p of vs) { const d = dot(p, w); if (d < lo) lo = d; if (d > hi) hi = d; }
      if (hi - lo < bestW) { bestW = hi - lo; L1 = u; L2 = w; }
    }
    const ext = (/** @type {number[]} */ dir) => {
      let lo = Infinity, hi = -Infinity;
      for (const p of vs) { const d = dot(p, dir); if (d < lo) lo = d; if (d > hi) hi = d; }
      return [lo, hi];
    };
    const [l0, l1] = ext(L1), [w0, w1] = ext(L2);
    const len = l1 - l0, wid = w1 - w0;
    if (len < 5 || len < 4 * th || wid < 1.5 * th || wid > len || A < 0.6 * len * wid) continue;
    // sort the patch's outline edges: the two ends and the two long edges
    const off = dot(c.subarray(s * 3, s * 3 + 3), ns);
    const edges = { lo: [0, 0], hi: [0, 0], long: [0, 0] }; // [free, tied] lengths
    for (const f of patch) {
      for (let k = 0; k < 3; k++) {
        const g = nb[f * 3 + k];
        if (g >= 0 && set.has(g)) continue;
        const a = I[f * 3 + k] * 3, b = I[f * 3 + ((k + 1) % 3)] * 3;
        const pa = [P[a], P[a + 1], P[a + 2]], pb = [P[b], P[b + 1], P[b + 2]];
        const el = Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]);
        // free: the next face turns down the strip's edge and stays within its thickness
        let narrow = g >= 0 && Math.abs(n[g * 3] * ns[0] + n[g * 3 + 1] * ns[1] + n[g * 3 + 2] * ns[2]) < 0.5;
        if (narrow) for (let j = 0; j < 3; j++) {
          const v = I[g * 3 + j] * 3;
          const h = P[v] * ns[0] + P[v + 1] * ns[1] + P[v + 2] * ns[2] - off;
          if (h > 0.05 || h < -th - 0.3) narrow = false;
        }
        const mid = (dot(pa, L1) + dot(pb, L1)) / 2;
        const key = mid < l0 + 0.1 * len ? 'lo' : mid > l1 - 0.1 * len ? 'hi' : 'long';
        edges[key][narrow ? 0 : 1] += el;
      }
    }
    // free along both long edges, tied at one end only
    if (edges.long[1] > 0.15 * (edges.long[0] + edges.long[1])) continue;
    const tiedLo = edges.lo[1] > edges.lo[0], tiedHi = edges.hi[1] > edges.hi[0];
    if (tiedLo === tiedHi) continue;
    const axis = tiedLo ? L1 : L1.map((v) => -v);
    const rootT = tiedLo ? l0 : -l1;
    const length = len;
    const mid2 = (w0 + w1) / 2;
    const root = [0, 1, 2].map((k) => axis[k] * rootT + L2[k] * mid2 + ns[k] * off);
    // the hook: part faces near the tip, inside the strip's width, standing proud of either broad face
    let hook = 0, lead = 0;
    for (let f = 0; f < F; f++) {
      let along = 0, across = 0, h = 0;
      for (let k = 0; k < 3; k++) { along += c[f * 3 + k] * axis[k]; across += c[f * 3 + k] * L2[k]; h += c[f * 3 + k] * ns[k]; }
      along -= rootT;
      h -= off;
      if (along < 0.5 * length || along > length + 0.5 || Math.abs(across - mid2) > wid / 2 + 0.1) continue;
      const proud = Math.max(h, -th - h);
      if (proud < 0.1 || proud > 4) continue;
      for (let k = 0; k < 3; k++) {
        const v = I[f * 3 + k] * 3;
        const hv = P[v] * ns[0] + P[v + 1] * ns[1] + P[v + 2] * ns[2] - off;
        hook = Math.max(hook, Math.min(4, Math.max(hv, -th - hv)));
      }
      // its front: the faces that look toward the tip
      const toTip = n[f * 3] * axis[0] + n[f * 3 + 1] * axis[1] + n[f * 3 + 2] * axis[2];
      if (toTip > 0.2) lead = Math.max(lead, (Math.asin(Math.min(1, toTip)) * 180) / Math.PI);
    }
    // the strip's other broad face finds the same arm
    if (out.some((x) => dot(x.normal, ns) < -0.99 && Math.hypot(...[0, 1, 2].map((k) => x.root[k] - root[k])) < th + 1)) continue;
    out.push({
      faces: patch,
      thickness: Math.round(th * 100) / 100,
      length: Math.round(length * 10) / 10,
      width: Math.round(wid * 10) / 10,
      hook: hook > 0.3 ? Math.round(hook * 100) / 100 : 0,
      leadIn: hook > 0.3 ? Math.round(lead) : 0,
      axis,
      across: L2,
      normal: ns,
      root,
      standsUp: Math.abs(axis[2]) > 0.7,
    });
  }
  return out;
}

/**
 * How a latch arm holds up: the stretch at its root when the hook bends past,
 * against what the material allows.
 * @param {LatchArm} arm
 * @param {{ material: string, often: 'once' | 'sometimes' | 'often', strainTable: Record<string, number> }} o
 * @returns {{ strain: number, allowed: number, needLength: number, maxThickness: number, ok: boolean }}
 */
export function armStrain(arm, o) {
  const share = o.often === 'once' ? 1 : o.often === 'sometimes' ? 0.8 : 0.6;
  const allowed = (o.strainTable[o.material] ?? 0.02) * share;
  const y = arm.hook || 0;
  const strain = y ? (y * arm.thickness) / (0.67 * arm.length * arm.length) : 0;
  return {
    strain,
    allowed,
    needLength: y ? Math.ceil(Math.sqrt((y * arm.thickness) / (0.67 * allowed)) * 2) / 2 : arm.length,
    maxThickness: y ? Math.floor(((0.67 * allowed * arm.length * arm.length) / y) * 10) / 10 : arm.thickness,
    // a root chamfer or fillet shortens the flat part that is measured, so allow a little over
    ok: strain <= allowed * 1.15,
  };
}

/**
 * The wedge that cuts a sloped lead-in on a latch hook's front, so the hook
 * rides over the catch instead of butting into it. Subtract it from the part.
 * The slope is 30 degrees from the arm, steeper only when the hook is too
 * short to keep a flat top otherwise.
 * @param {any} wasm
 * @param {ArrayLike<number>} P
 * @param {ArrayLike<number>} I
 * @param {LatchArm} arm
 * @returns {any | null} Manifold, or null when no hook was found
 */
export function leadInCutter(wasm, P, I, arm) {
  if (!arm.hook) return null;
  const { axis, across, normal: ns } = arm;
  const rootT = dot(arm.root, axis);
  const off = dot(arm.root, ns);
  const mid = dot(arm.root, across);
  // which side the hook stands on, where its front is, and how long it runs
  let side = 0, front = -Infinity, back = Infinity;
  for (let v = 0; v < P.length / 3; v++) {
    const p = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
    const along = dot(p, axis) - rootT;
    if (along < 0.5 * arm.length || along > arm.length + 0.5 || Math.abs(dot(p, across) - mid) > arm.width / 2 + 0.1) continue;
    const h = dot(p, ns) - off;
    const up = h > 0.1 && h < 4.1, down = -arm.thickness - h > 0.1 && -arm.thickness - h < 4.1;
    if (!up && !down) continue;
    side += up ? 1 : -1;
    front = Math.max(front, along);
    back = Math.min(back, along);
  }
  if (!isFinite(front)) return null;
  const v = side >= 0 ? ns : ns.map((x) => -x);
  const h = arm.hook;
  const hookLen = Math.max(0.1, front - back);
  const s = Math.min(Math.max(Math.tan(Math.PI / 6), h / (0.7 * hookLen)), Math.tan(Math.PI / 3));
  const run = h / s;
  const pad = 0.3;
  // in (along, height) from the hook's front foot: the line from (0, 0) back to (-run, h), extended, and everything above it toward the tip
  const pts = [
    [pad, -pad * s],
    [pad + 5, -pad * s],
    [pad + 5, h + 5],
    [-run - pad, h + 5],
    [-run - pad, h + pad * s],
  ];
  const cs = new wasm.CrossSection([pts]);
  const w = arm.width + 2;
  const prism = cs.extrude(w).translate([0, 0, -w / 2]);
  cs.delete();
  // local x = along, y = height (v), z = across
  const o = [0, 1, 2].map((k) => arm.root[k] + axis[k] * front + ns[k] * (side >= 0 ? 0 : -arm.thickness));
  const z = cross(axis, v);
  const m = prism.transform([axis[0], axis[1], axis[2], 0, v[0], v[1], v[2], 0, z[0], z[1], z[2], 0, o[0], o[1], o[2], 1]);
  prism.delete();
  return m;
}

/**
 * The sharp inside corner at a latch arm's root, if it has one (a sharp root
 * is where an arm snaps; a chamfer or fillet already there doesn't count).
 * @param {LatchArm} arm
 * @param {Corner[]} corners
 * @returns {Corner | null}
 */
export function rootCorner(arm, corners) {
  let best = null, bd = Infinity;
  for (const k of corners) {
    const d = unit([k.p1[0] - k.p0[0], k.p1[1] - k.p0[1], k.p1[2] - k.p0[2]]);
    if (k.angle > 100 || Math.abs(dot(d, arm.across)) < 0.95) continue;
    // one face is the arm's own, the other the wall it grows from, which looks along the arm
    const own = Math.abs(dot(k.n1, arm.normal)) > 0.9 ? k.n2 : Math.abs(dot(k.n2, arm.normal)) > 0.9 ? k.n1 : null;
    if (!own || dot(own, arm.axis) < 0.7) continue;
    const m = [0, 1, 2].map((j) => (k.p0[j] + k.p1[j]) / 2);
    const dist = Math.hypot(m[0] - arm.root[0], m[1] - arm.root[1], m[2] - arm.root[2]);
    if (dist < arm.thickness + 1 && dist < bd) { bd = dist; best = k; }
  }
  return best;
}

/**
 * Whether a corner sits under a ceiling (one face looks down), where a
 * straight fill prints better than a round one.
 * @param {Corner} k
 */
export const underCeiling = (k) => k.n1[2] < -0.5 || k.n2[2] < -0.5;

/**
 * @typedef {object} CheckResult
 * @property {Float32Array} positions the object as one solid, print coordinates
 * @property {Uint32Array} indices
 * @property {Int32Array} owner for each triangle, which of the given parts it came from (-1 for none)
 * @property {Int32Array} source for each triangle, its triangle in that part (-1 for none)
 * @property {ThinSpot[]} thin
 * @property {Post[]} posts
 * @property {Corner[]} corners
 * @property {Bridge[]} bridges
 * @property {LatchArm[]} arms
 */

/**
 * Run every deeper check on one object as it sits for printing. Its parts
 * are joined first, so an inlay or a label part doesn't read as a thin wall
 * or a pocket ceiling. Parts that can't be joined are checked as they are.
 * @param {any} wasm
 * @param {{ positions: ArrayLike<number>, indices: ArrayLike<number> }[]} parts print coordinates
 * @param {{ nozzle: number, layer: number, bridge: number, bedZ: number }} o
 * @returns {CheckResult}
 */
export function checkObject(wasm, parts, o) {
  const joined = joinParts(wasm, parts);
  const { positions: P, indices: I } = joined;
  const vf = buildVertexFaces(I, P.length / 3);
  const nb = buildNeighbors(I, vf);
  const bvh = buildBvh(P, I);
  const depths = faceDepths(P, I, bvh);
  const thin = thinWalls(P, I, nb, { nozzle: o.nozzle, layer: o.layer, depths, bvh, bedZ: o.bedZ });
  const corners = insideCorners(P, I, nb);
  const bridges = longBridges(P, I, nb, { limit: o.bridge, bedZ: o.bedZ });
  const arms = latchArms(P, I, nb, { depths });
  /** @type {Post[]} */
  let posts = [];
  if (joined.solid) {
    posts = smallPosts(wasm, joined.solid, { minHeight: Math.max(5, 10 * o.layer) });
    joined.solid.delete();
  }
  return { positions: P, indices: I, owner: joined.owner, source: joined.source, thin, posts, corners, bridges, arms };
}

/**
 * The parts as one solid, or laid side by side as they are when they can't be.
 * @param {any} wasm
 * @param {{ positions: ArrayLike<number>, indices: ArrayLike<number> }[]} parts
 */
function joinParts(wasm, parts) {
  /** @type {any[]} */
  const built = [];
  /** @type {Map<number, number>} */
  const ids = new Map();
  let ok = true;
  for (let i = 0; i < parts.length && ok; i++) {
    try {
      const F = parts[i].indices.length / 3;
      const faceID = new Uint32Array(F);
      for (let f = 0; f < F; f++) faceID[f] = f;
      const mesh = new wasm.Mesh({ numProp: 3, vertProperties: new Float32Array(parts[i].positions), triVerts: new Uint32Array(parts[i].indices), faceID });
      mesh.merge();
      const m = new wasm.Manifold(mesh).asOriginal();
      if (m.status() !== 'NoError' || m.isEmpty()) {
        m.delete();
        if (parts.length > 1) ok = false;
        continue;
      }
      ids.set(m.originalID(), i);
      built.push(m);
    } catch {
      ok = false;
    }
  }
  if (ok && built.length) {
    const solid = built.length === 1 ? built[0] : wasm.Manifold.union(built);
    if (built.length > 1) for (const m of built) m.delete();
    const out = solid.getMesh();
    const np = out.numProp;
    const V0 = out.vertProperties.length / np;
    const remap = new Int32Array(V0);
    for (let v = 0; v < V0; v++) remap[v] = v;
    for (let i = 0; i < out.mergeFromVert.length; i++) remap[out.mergeFromVert[i]] = out.mergeToVert[i];
    const tri = new Uint32Array(out.triVerts.length);
    for (let i = 0; i < tri.length; i++) tri[i] = remap[out.triVerts[i]];
    const pos = new Float32Array(V0 * 3);
    for (let v = 0; v < V0; v++) for (let k = 0; k < 3; k++) pos[v * 3 + k] = out.vertProperties[v * np + k];
    const T = tri.length / 3;
    const owner = new Int32Array(T).fill(-1), source = new Int32Array(T).fill(-1);
    for (let r = 0; r < out.runOriginalID.length; r++) {
      const p = ids.get(out.runOriginalID[r]);
      if (p === undefined) continue;
      for (let t = out.runIndex[r] / 3; t < out.runIndex[r + 1] / 3; t++) { owner[t] = p; source[t] = out.faceID[t]; }
    }
    return { positions: pos, indices: tri, owner, source, solid };
  }
  for (const m of built) m.delete();
  // side by side, unjoined
  let V = 0, T = 0;
  for (const p of parts) { V += p.positions.length / 3; T += p.indices.length / 3; }
  const pos = new Float32Array(V * 3), tri = new Uint32Array(T * 3), owner = new Int32Array(T), source = new Int32Array(T);
  let v0 = 0, t0 = 0;
  parts.forEach((p, i) => {
    pos.set(p.positions, v0 * 3);
    const F = p.indices.length / 3;
    for (let k = 0; k < F * 3; k++) tri[t0 * 3 + k] = p.indices[k] + v0;
    for (let f = 0; f < F; f++) { owner[t0 + f] = i; source[t0 + f] = f; }
    v0 += p.positions.length / 3;
    t0 += F;
  });
  return { positions: pos, indices: tri, owner, source, solid: null };
}

/** The part most of these triangles came from. */
export function ownerOf(/** @type {CheckResult} */ r, /** @type {number[]} */ faces) {
  /** @type {Map<number, number>} */
  const n = new Map();
  for (const f of faces) if (r.owner[f] >= 0) n.set(r.owner[f], (n.get(r.owner[f]) ?? 0) + 1);
  let best = -1, c = 0;
  for (const [p, k] of n) if (k > c) { c = k; best = p; }
  return best;
}
