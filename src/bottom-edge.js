/**
 * Bottom edges. A rounded edge where a part meets the bed starts as an
 * overhang far steeper than 45 degrees and droops; a 45 degree chamfer prints
 * cleanly. A small chamfer on a sharp bottom edge also hides "elephant foot",
 * the first layer squashed wider than the part. Both are made the same way:
 * layer by layer, keep the outline found at the chamfer's top, pulled in by
 * the height left to go, so each layer steps in one layer height, which is
 * exactly a 45 degree chamfer once the slicer cuts it into layers.
 */

/**
 * Measure how far a rounded bottom edge goes up: the height where the part's
 * outline stops growing.
 * @param {any} part Manifold in print coordinates (Z up)
 * @param {number} zmin
 * @returns {{ height: number, growth: number }} growth = how much bigger the outline gets, as a fraction
 */
export function measureBottomRound(part, zmin) {
  const at = (/** @type {number} */ z) => {
    const s = part.slice(zmin + z);
    const a = s.area();
    s.delete();
    return a;
  };
  const a0 = at(0.05);
  let height = 0, prev = a0, last = a0;
  for (let z = 0.25; z <= 6.01; z += 0.25) {
    const a = at(z);
    if (a - prev <= Math.max(0.002 * prev, 0.05)) {
      height = z - 0.25;
      last = prev;
      break;
    }
    prev = a;
    last = a;
    height = z;
  }
  return { height: Math.round(height * 100) / 100, growth: a0 > 0 ? last / a0 - 1 : 0 };
}

/**
 * Cutters that turn the bottom of a part into a 45 degree chamfer of the given height.
 * @param {any} wasm Manifold module
 * @param {any} part Manifold in print coordinates
 * @param {{ height: number, layer: number, zmin: number }} o
 * @returns {any[]}
 */
export function bottomChamferCutters(wasm, part, o) {
  const { CrossSection } = wasm;
  const top = part.slice(o.zmin + o.height);
  const bb = part.boundingBox();
  const pad = 5;
  const big = CrossSection.square([bb.max[0] - bb.min[0] + 2 * pad, bb.max[1] - bb.min[1] + 2 * pad]).translate([bb.min[0] - pad, bb.min[1] - pad]);
  /** @type {any[]} */
  const out = [];
  const n = Math.max(1, Math.round(o.height / o.layer));
  const step = o.height / n;
  for (let k = 0; k < n; k++) {
    const inset = o.height - k * step;
    const keep = top.offset(-inset, 'Miter');
    const ring = big.subtract(keep);
    const z0 = o.zmin + k * step - (k === 0 ? 0.5 : 0);
    const h = step + (k === 0 ? 0.5 : 0) + 0.002;
    out.push(ring.extrude(h).translate([0, 0, z0]));
    keep.delete();
    ring.delete();
  }
  top.delete();
  big.delete();
  return out;
}
