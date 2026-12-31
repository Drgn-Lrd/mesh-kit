/**
 * mesh-kit tests. Run with:  node tests/run.mjs
 */
import { blobSource } from '../src/byte-source.js';
import { loadModel } from '../src/model-loader.js';
import { writeStl } from '../src/stl-writer.js';
import { openPackage, writePackageWithTransforms, setBuildTransforms, weldSoup } from '../src/threemf-package.js';
import { mul12, axisAngle, rotationBetween, apply12, translation12, fromColumn4, toColumn4 } from '../src/transform.js';
import { analyzeOverhangs, OVERHANG } from '../src/overhang.js';
import { suggestOrientations } from '../src/orientation.js';
import { SUBDIV } from '../src/model-data.js';
import { boxMesh, tMesh, orcaStyle3mf, twoPlate3mf } from './fixtures.js';
import { plateShift } from '../src/plates.js';
import { findHoles } from '../src/holes.js';
import { cutPart, loadManifold } from '../src/csg.js';
import { holeCutter, openEnds, holeOutline, leadInCutters, leadInSize } from '../src/hole-fix.js';
import { findCounterbores, bridgeCutters } from '../src/counterbore.js';
import { measureBottomRound, bottomChamferCutters } from '../src/bottom-edge.js';
import { withPart, partGaps } from '../src/csg.js';
import { replacePart } from '../src/model-edit.js';
import { invert12, transformPositions } from '../src/transform.js';
import { threadedRod, printedBolt, printedNut, snapPin, rivet, boltJoints, sizeForHole, sizeForPilot, recommendHardware, layOut } from '../src/hardware.js';
import { findJoints, pinTipCutters, widenCutter, calibrationPlate, gapsFromTest, DEFAULT_GAPS, holeDiameterFor, fitOfGap, labelPolygons } from '../src/fits.js';

let failed = 0;
let passed = 0;
/** @param {string} name @param {() => unknown} fn */
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ok   ' + name);
  } catch (e) {
    failed++;
    console.log('  FAIL ' + name + '\n       ' + (e instanceof Error ? e.stack : e));
  }
}
/** @param {unknown} c @param {string} msg */
function assert(c, msg) {
  if (!c) throw new Error(msg);
}
const near = (/** @type {number} */ a, /** @type {number} */ b, eps = 1e-4) => Math.abs(a - b) <= eps;
const src = (/** @type {Uint8Array} */ bytes) => blobSource(new Blob([bytes]));

await test('STL write then read gives the same triangles', async () => {
  const { positions, indices } = boxMesh(12, 7, 3);
  const bytes = writeStl(positions, indices);
  assert(bytes.length === 84 + 12 * 50, 'size');
  const m = await loadModel(src(bytes), 'box.stl');
  assert(m.format === 'stl', 'format');
  assert(m.indices.length === 36, 'faces ' + m.indices.length);
  assert(m.positions.length === 24, 'welded vertices ' + m.positions.length / 3);
});

await test('transform helpers: rotation, composition, three.js layout', () => {
  const r = axisAngle([1, 0, 0], Math.PI / 2); // +y -> +z
  const out = [0, 0, 0];
  apply12(r, 0, 1, 0, out);
  assert(near(out[0], 0) && near(out[1], 0) && near(out[2], 1), 'axisAngle ' + out);
  const m = mul12(r, translation12(5, 0, 0));
  apply12(m, 0, 1, 0, out);
  assert(near(out[0], 5) && near(out[2], 1), 'mul12 order ' + out);
  const back = fromColumn4(toColumn4(m));
  assert(back.every((v, i) => v === m[i]), 'column round trip');
  const rb = rotationBetween([0, 1, 0], [0, 0, -1]);
  apply12(rb, 0, 1, 0, out);
  assert(near(out[2], -1), 'rotationBetween ' + out);
  const flip = rotationBetween([0, 0, 1], [0, 0, -1]);
  apply12(flip, 0, 0, 1, out);
  assert(near(out[2], -1), 'rotationBetween 180 ' + out);
});

await test('3MF: Orca-style project reads with paint and build transform', async () => {
  const m = await loadModel(src(orcaStyle3mf()), 'box.3mf');
  assert(m.format === '3mf', 'format');
  assert(m.objects.length === 1 && m.objects[0].buildItem === 0, 'build item recorded');
  assert(m.objects[0].transform?.[9] === 128, 'transform recorded');
  assert(m.faceState[0] === 2 && m.faceState[1] === 2, 'whole-face paint ' + m.faceState[0]);
  assert(m.faceState[2] === SUBDIV && m.subdiv.get(2) === '0C83', 'subdivided paint kept');
  assert(m.filamentColors[1]?.toUpperCase() === '#A24E33', 'filament colors ' + m.filamentColors);
  let minX = Infinity;
  for (let i = 0; i < m.positions.length; i += 3) minX = Math.min(minX, m.positions[i]);
  assert(near(minX, 128), 'world position includes build transform ' + minX);
});

await test('3MF: rewriting a build transform keeps every other entry byte for byte', async () => {
  const original = orcaStyle3mf();
  const pkg = openPackage(original);
  assert(pkg.mainPath === '3D/3dmodel.model', 'main path');
  const before = (await loadModel(src(original), 'a.3mf'));
  const rot = mul12(before.objects[0].transform, mul12(axisAngle([1, 0, 0], Math.PI / 2), translation12(1, 2, 3)));
  const out = writePackageWithTransforms(pkg, new Map([[0, rot]]));
  const pkg2 = openPackage(out);
  assert([...pkg2.entries.keys()].join() === [...pkg.entries.keys()].join(), 'same entries in the same order');
  for (const [name, data] of pkg.entries) {
    if (name === pkg.mainPath) continue;
    const d2 = pkg2.entries.get(name);
    assert(d2 && d2.length === data.length && d2.every((b, i) => b === data[i]), 'changed: ' + name);
  }
  const after = await loadModel(src(out), 'b.3mf');
  assert(after.faceState.every((s, i) => s === before.faceState[i]), 'paint identical');
  assert(after.subdiv.get(2) === '0C83', 'subdivided paint identical');
  // Positions: before (world) -> undo old item transform is identity on the mesh, so compare via the new transform
  const p = [0, 0, 0];
  // Vertex 0 of the mesh is (0,0,0) in object space.
  apply12(rot, 0, 0, 0, p);
  let found = false;
  for (let i = 0; i < after.positions.length; i += 3) {
    if (near(after.positions[i], p[0], 1e-3) && near(after.positions[i + 1], p[1], 1e-3) && near(after.positions[i + 2], p[2], 1e-3)) found = true;
  }
  assert(found, 'rotated vertex present ' + p);
});

await test('3MF: editing a transform preserves its quotes and spacing without adding a second attribute', () => {
  const xml = `<model><build>
    <item objectid="1" transform='1 0 0 0 1 0 0 0 1 10 20 30'/>
    <item objectid="2" transform = "1 0 0 0 1 0 0 0 1 40 50 60" printable="1"/>
  </build></model>`;
  const out = setBuildTransforms(xml, new Map([[0, translation12(1, 2, 3)], [1, translation12(4, 5, 6)]]));
  assert(out === xml.replace('10 20 30', '1 2 3').replace('40 50 60', '4 5 6'), out);
});

await test('3MF: quoted part numbers cannot hide or impersonate a transform', () => {
  const xml = `<model><build><item objectid="1" partnumber='A transform="B" > C' transform="1 0 0 0 1 0 0 0 1 7 8 9"/></build></model>`;
  const out = setBuildTransforms(xml, new Map([[0, translation12(1, 2, 3)]]));
  assert(out === xml.replace('7 8 9', '1 2 3'), out);
});

await test('3MF: an item with no transform gets one added', () => {
  const xml = '<model><build><item objectid="1"/><item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 0"/></build></model>';
  const out = setBuildTransforms(xml, new Map([[0, [1, 0, 0, 0, 1, 0, 0, 0, 1, 5, 6, 7]]]));
  assert(out.includes('<item transform="1 0 0 0 1 0 0 0 1 5 6 7" objectid="1"/>'), out);
  assert(out.includes('objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 0"'), 'second item untouched');
});

await test('overhangs: a T shape has its bar underside past 45 degrees, its post bottom on the bed', () => {
  const { positions, indices } = tMesh();
  const r = analyzeOverhangs(positions, indices, { limit: 45 });
  assert(near(r.area.bed, 100), 'bed area ' + r.area.bed);
  // bar underside: 30x10 minus the 10x10 post footprint is still modeled as the full 30x10 face here
  assert(near(r.area.over, 300), 'overhang area ' + r.area.over);
  assert(r.cls[0] === OVERHANG.BED, 'post bottom is bed');
});

await test('orientation: the T is best on its side (no overhang, most bed contact), and upright ranks low', () => {
  const { positions, indices } = tMesh();
  const c = suggestOrientations(positions, indices, { limit: 45, max: 20 });
  assert(c.length >= 6, 'candidates ' + c.length);
  const best = c[0];
  assert(best.overArea < 1, 'best has no overhang ' + best.overArea);
  assert(near(Math.abs(best.down[1]), 1, 1e-3) && near(best.bedArea, 350, 1e-2), 'best lies on its side ' + best.down + ' bed ' + best.bedArea);
  const upright = c.find((o) => near(o.down[2], -1, 1e-3));
  const flipped = c.find((o) => near(o.down[2], 1, 1e-3));
  assert(upright && near(upright.overArea, 300, 1e-2), 'upright overhang 300 ' + upright?.overArea);
  // The fixture is two overlapping boxes, so the post's hidden top face (100 mm2) counts as overhang when flipped.
  assert(flipped && near(flipped.overArea, 100, 1e-2) && near(flipped.bedArea, 300, 1e-2), 'flipped ' + flipped?.overArea);
  assert(c.indexOf(upright) > c.indexOf(flipped), 'upright ranks below flipped');
});


await test('3MF plates: objects are grouped by plate and each plate maps onto the bed', async () => {
  const m = await loadModel(src(twoPlate3mf()), 'plates.3mf');
  assert(m.bed && m.bed.x === 270 && m.bed.y === 270, 'bed ' + JSON.stringify(m.bed));
  assert(m.plates && m.plates.length === 2, 'two plates ' + JSON.stringify(m.plates));
  assert(m.plates[0].name === 'Bases' && m.plates[0].objects.join() === '0', 'plate 1 ' + JSON.stringify(m.plates[0]));
  assert(m.plates[1].objects.join() === '1,2', 'plate 2 ' + JSON.stringify(m.plates[1]));
  const s1 = plateShift(1, 2, m.bed, { min: [374, 60, 0], max: [494, 210, 5] });
  assert(s1.fromGrid && s1.dx === -324 && s1.dy === -0, 'plate 2 shift ' + JSON.stringify(s1));
  const odd = plateShift(1, 2, m.bed, { min: [1000, 0, 0], max: [1020, 10, 5] });
  assert(!odd.fromGrid && odd.dx === 135 - 1010, 'fallback centers ' + JSON.stringify(odd));
});


/** A 20 x 10 x 10 block with a round 3 mm hole through it along X, made with Manifold. */
async function blockWithHole() {
  const w = await loadManifold();
  const block = w.Manifold.cube([20, 10, 10]);
  const cyl = w.Manifold.cylinder(30, 1.5, 1.5, 48).rotate([0, 90, 0]).translate([-5, 5, 5]);
  const r = block.subtract(cyl);
  const mesh = r.getMesh();
  const out = { positions: new Float32Array(mesh.vertProperties), indices: new Uint32Array(mesh.triVerts) };
  block.delete(); cyl.delete(); r.delete();
  return out;
}

await test('holes: a sideways 3 mm hole is found, measured and seen as open at both ends', async () => {
  const { positions, indices } = await blockWithHole();
  const hs = findHoles(positions, indices);
  assert(hs.length === 1, 'one hole ' + hs.length);
  const h = hs[0];
  assert(h.kind === 'hole' && near(h.radius, 1.5, 0.01) && near(h.tilt, 90, 0.5) && near(h.length, 20, 0.01) && !h.shaped, JSON.stringify({ ...h, faces: h.faces.length }));
  const ends = openEnds(positions, indices, h);
  assert(ends[0] && ends[1], 'open ends ' + ends);
});

await test('holes: hinge knuckles on one axis are separate holes that share a line', async () => {
  const w = await loadManifold();
  const a = w.Manifold.cube([6, 10, 10]);
  const b = w.Manifold.cube([6, 10, 10]).translate([10, 0, 0]);
  const c = w.Manifold.cube([6, 10, 10]).translate([20, 0, 0]);
  const knuckles = a.add(b).add(c);
  const cyl = w.Manifold.cylinder(40, 1, 1, 48).rotate([0, 90, 0]).translate([-5, 5, 5]);
  const r = knuckles.subtract(cyl);
  const mesh = r.getMesh();
  const hs = findHoles(new Float32Array(mesh.vertProperties), new Uint32Array(mesh.triVerts)).filter((h) => h.kind === 'hole');
  [a, b, c, knuckles, cyl, r].forEach((x) => x.delete());
  assert(hs.length === 3, 'three holes ' + hs.length);
  assert(hs.every((h) => near(h.length, 6, 0.01) && h.line === hs[0].line && h.segments === 3), JSON.stringify(hs.map((h) => [h.length, h.line, h.segment, h.segments])));
  assert(hs.map((h) => h.segment).sort().join() === '0,1,2', 'segments');
});

await test('hole fix: a teardrop cut keeps the mesh watertight and reads back as shaped, pointing up', async () => {
  const { positions, indices } = await blockWithHole();
  const h = findHoles(positions, indices)[0];
  const res = await cutPart(positions, indices, (w) => [holeCutter(w, h, { shape: 'teardrop', radius: h.radius, up: [0, 0, 1], openEnds: [true, true] })]);
  const expected = 20 * 1.5 ** 2 * (1 - Math.PI / 4); // the point above the circle (a square corner less a quarter circle), times length
  assert(res.removedVolume > expected * 0.9 && res.removedVolume < expected * 1.1, 'removed ' + res.removedVolume + ' vs ' + expected);
  const again = findHoles(res.positions, res.indices)[0];
  assert(again && again.shaped && again.pointsTo && again.pointsTo[2] > 0.9, 'shaped and pointing up ' + JSON.stringify(again?.pointsTo));
  assert(res.source.some((s) => s < 0) && res.source.some((s) => s >= 0), 'old and new faces tracked');
  const out = holeOutline('flatTop', 1);
  assert(Math.max(...out.map((p) => p[1])) <= 1 + 1e-9, 'flat top stays within the circle height');
});

await test('3MF mesh edit: cutting a part rewrites only its mesh, keeps paint and updates face counts', async () => {
  const bytes = orcaStyle3mf();
  const m = await loadModel(src(bytes), 'box.3mf');
  const p = m.parts[0];
  assert(p.source && p.source.path === '3D/Objects/object_1.model' && p.source.objectId === 1 && p.source.whole, 'part source ' + JSON.stringify(p.source));
  const pos = m.positions.slice(p.firstVertex * 3, (p.firstVertex + p.vertexCount) * 3);
  const idx = m.indices.slice(p.firstFace * 3, (p.firstFace + p.faceCount) * 3);
  // a 2 mm round hole along X through the 20 x 10 x 5 box, at its middle (box sits at 128,128,2.5 in the file)
  const hole = { kind: 'hole', axis: [1, 0, 0], center: [138, 133, 5], radius: 1, length: 20, coverage: 360, fitError: 0, faces: [], tilt: 90, shaped: false, pointsTo: null };
  const res = await cutPart(pos, idx, (w) => [holeCutter(w, /** @type {any} */ (hole), { shape: 'round', radius: 1, up: [0, 0, 1], openEnds: [true, true] })]);
  const m2 = replacePart(m, 0, res.positions, res.indices, res.source);
  const p2 = m2.parts[0];
  const local = transformPositions(invert12(p2.source.matrix), m2.positions, p2.firstVertex, p2.firstVertex + p2.vertexCount);
  const lidx = m2.indices.slice(p2.firstFace * 3, (p2.firstFace + p2.faceCount) * 3);
  const out = writePackageWithTransforms(openPackage(bytes), new Map(), [{ path: p2.source.path, objectId: p2.source.objectId, positions: local, indices: lidx, source: res.source }]);
  const pkg = openPackage(bytes), pkg2 = openPackage(out);
  for (const [name, data] of pkg.entries) {
    if (name === '3D/Objects/object_1.model' || name === 'Metadata/model_settings.config') continue;
    const d2 = pkg2.entries.get(name);
    assert(d2 && d2.length === data.length && d2.every((b, i) => b === data[i]), 'unchanged ' + name);
  }
  const back = await loadModel(src(out), 'b.3mf');
  assert(back.stats.faces === m2.stats.faces, 'face count ' + back.stats.faces + ' vs ' + m2.stats.faces);
  let worst = 0;
  for (let i = 0; i < m2.positions.length; i++) worst = Math.max(worst, Math.abs(m2.positions[i] - back.positions[i]));
  assert(worst < 1e-4, 'positions ' + worst);
  const bottomPainted = [...back.faceState].filter((s) => s === 2).length;
  assert(bottomPainted >= 2, 'bottom paint kept ' + bottomPainted);
  assert(findHoles(back.positions, back.indices).some((h) => h.kind === 'hole' && near(h.radius, 1, 0.02)), 'the new hole is there');
});

await test('3MF add part: a new part joins a component object and its slicer settings, everything else kept', async () => {
  const bytes = orcaStyle3mf();
  const before = await loadModel(src(bytes), 'a.3mf');
  const o = before.objects[0];
  const b = boxMesh(4, 4, 4, 1, 1, 0);
  const pkg = openPackage(bytes);
  const out = writePackageWithTransforms(pkg, new Map(), [], [{ objectId: /** @type {number} */ (o.objectId), name: 'Support fins', positions: b.positions, indices: b.indices }]);
  const back = await loadModel(src(out), 'b.3mf');
  const ob = back.objects[0];
  assert(ob.partCount === o.partCount + 1, 'one more part');
  const added = back.parts[ob.firstPart + ob.partCount - 1];
  assert(added.name === 'Support fins' && added.faceCount === 12, 'added part ' + added.name + ' ' + added.faceCount);
  const after = openPackage(out);
  for (const [k, v] of pkg.entries) {
    if (/\.model$|model_settings\.config$/.test(k)) continue;
    assert(after.entries.get(k)?.length === v.length, 'kept ' + k);
  }
  const w = weldSoup(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]));
  assert(w.positions.length === 12 && w.indices.join() === '0,1,2,1,3,2', 'weld');
});

/** @param {any} m Manifold @returns {{ positions: Float32Array, indices: Uint32Array }} */
function meshOf(m) {
  const g = m.getMesh();
  return { positions: new Float32Array(g.vertProperties), indices: new Uint32Array(g.triVerts) };
}

await test('lead-in chamfer: 45 degree cones on both open ends remove the expected volume', async () => {
  const { positions, indices } = await blockWithHole();
  const h = findHoles(positions, indices)[0];
  const res = await cutPart(positions, indices, (w) => leadInCutters(w, h, { size: 0.5, openEnds: openEnds(positions, indices, h) }));
  const r = 1.5, c = 0.5;
  const each = (Math.PI * c / 3) * (r * r + r * (r + c) + (r + c) * (r + c)) - Math.PI * r * r * c;
  assert(near(res.removedVolume, 2 * each, 0.08), 'removed ' + res.removedVolume + ' want ' + 2 * each);
  assert(leadInSize(1) === 0.4 && leadInSize(0.5) === 0.3 && leadInSize(5) === 1, 'sizes');
});

await test('counterbore printed face down is found, and the stepped bridge cuts a strip and a square', async () => {
  const w = await loadManifold();
  const block = w.Manifold.cube([20, 20, 10]);
  const wide = w.Manifold.cylinder(4, 3, 3, 96).translate([10, 10, -0.5]);
  const narrow = w.Manifold.cylinder(11, 1.7, 1.7, 96).translate([10, 10, 3.4]);
  const r = block.subtract(wide).subtract(narrow);
  const { positions, indices } = meshOf(r);
  [block, wide, narrow, r].forEach((x) => x.delete());
  const hs = findHoles(positions, indices);
  const cbs = findCounterbores(hs, [0, 0, 1]);
  assert(cbs.length === 1 && near(cbs[0].wide.radius, 3, 0.02) && near(cbs[0].ceiling[2], 3.5, 0.05), 'found ' + JSON.stringify(cbs.map((c) => c.ceiling)));
  assert(findCounterbores(hs, [0, 0, -1]).length === 0, 'printed the other way up it needs nothing');
  const res = await cutPart(positions, indices, (wm) => bridgeCutters(wm, cbs[0], 0.2));
  const rn = 1.7, rw = 3, circle = Math.PI * rn * rn;
  const want = (2 * Math.sqrt(rw * rw - rn * rn) * 2 * rn - circle) * 0.2 + (4 * rn * rn - circle) * 0.2;
  assert(near(res.removedVolume, want, 0.15), 'removed ' + res.removedVolume + ' want ' + want);
});

await test('bottom edges: a sharp box gets a 0.4 mm stepped chamfer, and a rounded foot is measured', async () => {
  const w = await loadManifold();
  const box = w.Manifold.cube([10, 10, 10]);
  const { positions, indices } = meshOf(box);
  box.delete();
  const res = await cutPart(positions, indices, (wm, part) => bottomChamferCutters(wm, part, { height: 0.4, layer: 0.2, zmin: 0 }));
  const want = (100 - 9.2 * 9.2) * 0.2 + (100 - 9.6 * 9.6) * 0.2;
  assert(near(res.removedVolume, want, 0.05), 'removed ' + res.removedVolume + ' want ' + want);
  // a puck with a 2 mm rounded bottom edge, made by spinning its profile
  const prof = [[0, 0], [8, 0]];
  for (let k = 1; k <= 16; k++) { const t = -Math.PI / 2 + (k / 16) * (Math.PI / 2); prof.push([8 + 2 * Math.cos(t), 2 + 2 * Math.sin(t)]); }
  prof.push([10, 10], [0, 10]);
  const cs = new w.CrossSection([prof]);
  const puck = w.Manifold.revolve(cs, 96);
  const g = meshOf(puck);
  cs.delete(); puck.delete();
  const m = await withPart(g.positions, g.indices, (_w, part) => measureBottomRound(part, 0));
  assert(m.round && m.height >= 1.5 && m.height <= 2.25 && m.steep > 1.3, 'rounded edge ' + JSON.stringify(m));
  const flat = await withPart(positions, indices, (_w, part) => measureBottomRound(part, 0));
  assert(!flat.round && flat.height === 0, 'sharp box has no round ' + JSON.stringify(flat));
  // once chamfered, a 45 degree edge is not a round
  const ch = await withPart(res.positions, res.indices, (_w, part) => measureBottomRound(part, 0));
  assert(!ch.round, 'a chamfer is not a round ' + JSON.stringify(ch));
});

await test('holes: a short sideways hole is still found after a flat top and lead-in chamfers', async () => {
  const w = await loadManifold();
  for (const lead of [0.3, 0.4]) {
    const box = w.Manifold.cube([20, 3.8, 20]).subtract(w.Manifold.cylinder(12, 1, 1, 48).rotate([90, 0, 0]).translate([10, 11, 10]));
    const { positions, indices } = meshOf(box);
    box.delete();
    const h = findHoles(positions, indices).filter((x) => x.kind === 'hole');
    const ends = openEnds(positions, indices, h[0]);
    const r = await cutPart(positions, indices, (wm) => [holeCutter(wm, h[0], { shape: 'flatTop', radius: 1.05, up: [0, 0, 1], openEnds: ends }), ...leadInCutters(wm, h[0], { size: lead, openEnds: ends, radius: 1.05 })]);
    const again = findHoles(r.positions, r.indices).filter((x) => x.kind === 'hole');
    assert(again.length === 1 && near(again[0].radius, 1.05, 0.02) && again[0].shaped, `lead ${lead}: ` + JSON.stringify(again.map((x) => [x.radius, x.coverage])));
  }
});

await test('fits: a pin in a hole of another part, chamfered pin tip, widened hole', async () => {
  const w = await loadManifold();
  // part A: a 20x20x6 block with a 6.4 mm hole straight through; part B: a 6 mm pin standing in it
  const block = w.Manifold.cube([20, 20, 6]).subtract(w.Manifold.cylinder(8, 3.2, 3.2, 96).translate([10, 10, -1]));
  const a = meshOf(block);
  const pinM = w.Manifold.cylinder(10, 3, 3, 96).translate([10, 10, -2]);
  const b = meshOf(pinM);
  const ha = findHoles(a.positions, a.indices).filter((h) => h.kind === 'hole');
  const pb = findHoles(b.positions, b.indices).filter((h) => h.kind === 'pin');
  assert(ha.length === 1 && pb.length === 1, `found ${ha.length} holes, ${pb.length} pins`);
  const j = findJoints(pb.map((hole) => ({ part: 1, hole })), ha.map((hole) => ({ part: 0, hole })));
  assert(j.length === 1 && near(j[0].gap, 0.4, 0.03) && near(j[0].overlap, 6, 0.1), 'joint ' + JSON.stringify(j.map((x) => [x.gap, x.overlap])));
  // a pin off to the side is no joint
  const far = { ...pb[0], center: [pb[0].center[0] + 5, pb[0].center[1], pb[0].center[2]] };
  assert(findJoints([{ part: 1, hole: far }], ha.map((hole) => ({ part: 0, hole }))).length === 0, 'offset pin is not a joint');
  // chamfer the top of a pin standing on a base: only the top end is free
  const post = w.Manifold.cube([20, 20, 4]).add(w.Manifold.cylinder(10, 3, 3, 128).translate([10, 10, 4]));
  const pm = meshOf(post);
  const pins = findHoles(pm.positions, pm.indices).filter((h) => h.kind === 'pin');
  assert(pins.length === 1, 'post pin found');
  const ends = openEnds(pm.positions, pm.indices, pins[0]);
  assert(ends.filter(Boolean).length === 1, 'one free end ' + ends);
  const res = await cutPart(pm.positions, pm.indices, (wm) => pinTipCutters(wm, pins[0], { size: 0.5, freeEnds: ends }));
  const r = 3, s = 0.5;
  const want = Math.PI * r * r * s - (Math.PI * s / 3) * (r * r + r * (r - s) + (r - s) * (r - s));
  assert(near(res.removedVolume, want, want * 0.05), 'tip chamfer removed ' + res.removedVolume + ' want ' + want);
  // widen the 6.4 mm hole to 6.8 mm
  const ea = openEnds(a.positions, a.indices, ha[0]);
  const wid = await cutPart(a.positions, a.indices, (wm) => [widenCutter(wm, ha[0], 3.4, ea)]);
  const wantW = Math.PI * (3.4 * 3.4 - 3.2 * 3.2) * 6;
  assert(near(wid.removedVolume, wantW, wantW * 0.05), 'widened ' + wid.removedVolume + ' want ' + wantW);
  // the pin sits 0.2 mm from the hole wall all round
  const [gap] = await partGaps([a, b], [[0, 1]], 2);
  assert(near(gap, 0.2, 0.02), 'min gap ' + gap);
  block.delete(); pinM.delete(); post.delete();
});

await test('fits: gap table, test plate and reading the test back', async () => {
  assert(holeDiameterFor(1.75, 0.35) === 2.1, 'filament pin hole');
  assert(fitOfGap(0.36, DEFAULT_GAPS.PLA) === 'turn' && fitOfGap(-0.3, DEFAULT_GAPS.PLA) === 'tight', 'fit of a gap');
  assert(labelPolygons('-5', 0, 0, 3).length === 1 + 5, 'minus and five');
  const w = await loadManifold();
  const plate = calibrationPlate(w, { material: 'PLA' });
  assert(plate.objects.length === 7, 'seven objects: ' + plate.objects.length);
  assert(plate.holeGaps.length === 12 && plate.holeGaps[0] === -0.05, 'hole gaps ' + plate.holeGaps);
  for (const o of plate.objects) {
    assert(o.indices.length > 300, o.name + ' has triangles');
    const m = new w.Mesh({ numProp: 3, vertProperties: o.positions, triVerts: o.indices });
    m.merge();
    const man = new w.Manifold(m);
    assert(man.status() === 'NoError' && !man.isEmpty(), o.name + ' is watertight: ' + man.status());
    man.delete();
  }
  const bar = plate.objects[0];
  const holes = findHoles(bar.positions, bar.indices).filter((h) => h.kind === 'hole' && h.radius > 2.5);
  assert(holes.length === 12, 'bar holes found: ' + holes.length);
  const sizes = holes.map((h) => h.radius * 2).sort((x, y) => x - y);
  assert(near(sizes[0], 5.95, 0.02) && near(sizes[11], 6.5, 0.02), 'hole sizes ' + sizes.map((x) => x.toFixed(3)));
  // the rings: each disc must be a separate shell from its ring (they print apart)
  const rings = plate.objects[2];
  const shells = countShells(rings.indices, rings.positions.length / 3);
  assert(shells === plate.ringGaps.length * 2, 'ring shells ' + shells);
  const g = gapsFromTest(DEFAULT_GAPS.PLA, plate.holeGaps, plate.ringGaps, { press: 1, snug: 3, slide: 2, turn: 7, fuse: 2 });
  assert(g.press === 0 && g.snug === 0.1 && g.slide === 0.1 && g.turn === 0.3 && g.fuse === 0.3, 'read back ' + JSON.stringify(g));
});

/** Connected pieces of a triangle mesh (after welding equal corners). */
function countShells(/** @type {Uint32Array} */ idx, /** @type {number} */ V) {
  const parent = Array.from({ length: V }, (_, i) => i);
  const find = (/** @type {number} */ x) => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x; };
  for (let f = 0; f < idx.length; f += 3) { const a = find(idx[f]); parent[find(idx[f + 1])] = a; parent[find(idx[f + 2])] = a; }
  const used = new Set(); for (const i of idx) used.add(find(i));
  return used.size;
}

await test('hardware: right-hand threads, a nut that runs on its bolt, pins and rivets, and bolt joints', async () => {
  const w = await loadManifold();
  const rod = threadedRod(w, { d: 6, pitch: 1, length: 10 });
  const crest = (/** @type {number} */ z) => { const c = rod.slice(z); let best = 0, ang = 0; for (const [x, y] of c.toPolygons()[0]) { const r = Math.hypot(x, y); if (r > best) { best = r; ang = Math.atan2(y, x); } } c.delete(); return ang; };
  let turn = crest(2.25) - crest(2);
  if (turn < 0) turn += 2 * Math.PI;
  assert(turn > Math.PI / 4 && turn < (3 * Math.PI) / 4, 'right hand: crest turns counter-clockwise going up ' + turn);
  rod.delete();
  // a nut cut with the same thread, grown by the clearance, never touches the bolt
  const bolt = threadedRod(w, { d: 6, pitch: 1, length: 12, offset: -0.1 });
  const body = w.Manifold.cylinder(5, 6, 6, 64).translate([0, 0, 3]);
  const cut = threadedRod(w, { d: 6, pitch: 1, length: 12, offset: 0.1 });
  const nut = body.subtract(cut);
  assert(nut.intersect(bolt).volume() < 1e-3, 'nut runs on the bolt');
  const off = bolt.rotate([0, 0, 180]);
  assert(nut.intersect(off).volume() > 1, 'a bolt half a turn out of step would clash');
  for (const m of [bolt, body, cut, nut, off]) m.delete();
  for (const size of ['M5', 'M6', 'M8']) {
    const b = printedBolt(w, { size, length: 16, clearance: 0.4 });
    const n = printedNut(w, { size, clearance: 0.4 });
    assert(b.solid.status() === 'NoError' && n.solid.status() === 'NoError' && n.solid.genus() === 1, size + ' solids');
    const bb = b.solid.boundingBox();
    assert(Math.abs(bb.min[2]) < 1e-6 && near(bb.max[0] - bb.min[0], 16 + Math.max(2.5, 0.7 * Number(size.slice(1))), 0.05), size + ' bolt lies flat ' + JSON.stringify(bb));
    b.solid.delete(); n.solid.delete();
  }
  const p = snapPin(w, { hole: 3.4, grip: 8, gap: 0.25 });
  assert(p.solid.decompose().length === 1 && p.solid.genus() === 0, 'snap pin is one piece');
  const r = rivet(w, { hole: 3.4, grip: 8, gap: 0.15 });
  const placed = layOut(w, [p, r], 100);
  assert(placed.length === 2 && placed.every((x) => Math.abs(x.solid.boundingBox().min[2]) < 1e-6), 'laid out on the bed');
  for (const x of placed) x.solid.delete();
  // joints
  const CL = { M3: 3.4, M4: 4.5, M5: 5.5 };
  assert(sizeForHole(3.4, CL) === 'M3' && sizeForHole(4.6, CL) === 'M4' && sizeForHole(2.0, CL) === null, 'sizes for holes');
  assert(sizeForHole(3.0, CL) === 'M3' && sizeForHole(3.0, CL, true) === null, 'strict leaves out a hole the bolt only just fits');
  assert(sizeForPilot(2.6) === 'M3' && sizeForPilot(4.2) === 'M5', 'pilot holes');
  const mk = (/** @type {number} */ z, /** @type {number} */ len, d = 3.4) => ({ kind: 'hole', axis: [0, 0, 1], center: [10, 10, z], radius: d / 2, length: len });
  const holes = [{ part: 0, hole: mk(2, 4) }, { part: 1, hole: mk(6.5, 5) }, { part: 2, hole: mk(30, 4) }, { part: 3, hole: mk(2, 4, 4.5) }];
  const j = boltJoints(/** @type {any} */ (holes), CL);
  assert(j.length === 1 && j[0].size === 'M3' && near(j[0].grip, 9, 1e-6) && j[0].members.length === 2, 'one joint through two parts ' + JSON.stringify(j.map((x) => [x.size, x.grip])));
  assert(recommendHardware({ size: 'M3', apart: 'often', load: 'light', material: 'PLA' }).pick === 'pin', 'small threads get a pin');
  assert(recommendHardware({ size: 'M6', apart: 'often', load: 'light', material: 'PLA' }).pick === 'bolt', 'M6 gets a bolt');
  assert(recommendHardware({ size: 'M6', apart: 'often', load: 'heavy', material: 'PLA' }).pick === 'metal', 'heavy keeps metal');
});

await test('features: split joints that fit, a hinge that opens, and features at a point', async () => {
  const { loadManifold } = await import('../src/csg.js');
  const { splitPart, addFeature, surfaceHit, latchSize, faceThickness, sectionAt } = await import('../src/features.js');
  const { DEFAULT_GAPS } = await import('../src/fits.js');
  const w = await loadManifold();
  const gaps = DEFAULT_GAPS.PLA;
  const block = w.Manifold.cube([60, 40, 30]);
  const box = w.Manifold.cube([60, 40, 32.4]).subtract(w.Manifold.cube([55.2, 35.2, 27.6]).translate([2.4, 2.4, 2.4]));
  const s = sectionAt(w, box, 'z', 26);
  assert(near(faceThickness(s.cs), 2.4, 0.05), 'a thin wall reads its own thickness, not its corners ' + faceThickness(s.cs));
  s.part.delete(); s.cs.delete();
  for (const [part, at, joint] of [[block, 15, 'pins'], [block, 15, 'pegs'], [block, 15, 'dovetail'], [block, 15, 'tongue'], [box, 26, 'tongue'], [box, 26, 'hinge']]) {
    const r = splitPart(w, part, { axis: 'z', at, joint, gaps, layout: false, side: [0, 1, 0] });
    const [a, b] = /** @type {any[]} */ (r.halves);
    const ov = a.intersect(b);
    assert(ov.volume() < 1e-3, `${joint}: the halves don't overlap (${ov.volume()})`);
    assert(!r.info.warnings.length, `${joint}: no warnings ${r.info.warnings}`);
    if (joint === 'dovetail') {
      const lifted = b.translate([0, 0, 1]);
      assert(lifted.intersect(a).volume() > 1, 'the dovetail holds the halves together');
      const slid = b.translate([-1, 0, 0]);
      assert(slid.intersect(a).volume() < 1e-3, 'and slides out the open end');
    }
    if (joint === 'hinge') {
      for (const ang of [45, 90, 120]) {
        const open = b.translate([0, -40, -26]).rotate([-ang, 0, 0]).translate([0, 40, 26]);
        assert(open.intersect(a).volume() < 1e-3, `the hinge opens to ${ang} degrees`);
      }
    }
    a.delete(); b.delete();
  }
  const laid = splitPart(w, block, { axis: 'x', at: 30, joint: 'pins', gaps });
  const lb = laid.solid.boundingBox();
  assert(laid.info.pieces === 4 && near(lb.min[2], 0, 1e-6) && laid.info.loose[0].count === 2, 'laid out: two halves and two pins on the bed ' + JSON.stringify(laid.info));
  laid.solid.delete();
  const g = box.getMesh();
  const hit = /** @type {{ point: number[], normal: number[] }} */ (surfaceHit(g.vertProperties, g.triVerts, [30, -10, 15], [0, 1, 0]));
  assert(near(hit.point[1], 0, 1e-6) && near(hit.normal[1], -1, 1e-6), 'a ray finds the front face');
  const hole = addFeature(w, box, g.vertProperties, g.triVerts, { kind: 'clearance', size: 'M3', point: hit.point, normal: hit.normal });
  assert(near(hole.info.sizes.wall, 2.4, 0.01) && hole.solid.volume() < box.volume(), 'clearance hole through the wall');
  const latch = addFeature(w, box, g.vertProperties, g.triVerts, { kind: 'latch', point: hit.point, normal: hit.normal, material: 'PLA', often: 'often' });
  assert(latch.solid.volume() > box.volume() && latch.solid.decompose().length === box.decompose().length && !latch.info.warnings.length, 'latch arm joins the wall');
  assert(latchSize({ material: 'PLA', often: 'often', hook: 1, thickness: 1.6 }).length === 14.5, 'latch length from strain');
  let threw = false;
  try {
    addFeature(w, box, g.vertProperties, g.triVerts, { kind: 'insert', size: 'M3', point: hit.point, normal: hit.normal });
  } catch {
    threw = true;
  }
  assert(threw, 'an insert longer than the wall is refused');
  for (const x of [hole.solid, latch.solid, block, box]) x.delete();
});

await test('checks: thin walls, posts, corners, bridges and latch arms', async () => {
  const { loadManifold } = await import('../src/csg.js');
  const C = await import('../src/checks.js');
  const { addFeature } = await import('../src/features.js');
  const w = await loadManifold();
  const { Manifold } = w;
  const box = (/** @type {number[]} */ s, /** @type {number[]} */ t) => Manifold.cube(s).translate(t);
  const part = Manifold.union([
    box([60, 40, 4], [0, 0, 0]),
    box([0.5, 20, 8], [2, 10, 4]), // a 0.5 mm fin
    box([2, 2, 12], [10, 5, 4]), // a 2 mm post
    box([3, 30, 10], [20, 5, 4]), // a wall with square inside corners
    box([3, 30, 14], [40, 5, 4]), box([3, 30, 14], [55, 5, 4]), box([18, 30, 2], [40, 5, 18]), // a 12 mm bridge
  ]);
  const arr = (/** @type {any} */ m) => {
    const g = m.getMesh();
    const P = new Float32Array((g.vertProperties.length / g.numProp) * 3);
    for (let i = 0; i < P.length / 3; i++) for (let k = 0; k < 3; k++) P[i * 3 + k] = g.vertProperties[i * g.numProp + k];
    return { positions: P, indices: g.triVerts };
  };
  const r = C.checkObject(w, [arr(part)], { nozzle: 0.4, layer: 0.2, bridge: 10, bedZ: 0 });
  assert(r.thin.length === 1 && r.thin[0].sides.length === 2 && near(r.thin[0].thinnest, 0.5, 1e-3) && r.thin[0].kind === 'side', 'the fin is one thin wall, both sides ' + JSON.stringify(r.thin.map((s) => [s.thinnest, s.sides.length])));
  assert(r.posts.length === 1 && near(r.posts[0].width, 2, 1e-6) && near(r.posts[0].height, 12, 0.5), 'the post ' + JSON.stringify(r.posts));
  assert(r.corners.some((k) => k.angle === 90 && near(k.length, 30, 1e-3)), 'square inside corners along the wall');
  assert(r.bridges.length === 1 && near(r.bridges[0].width, 12, 0.05), 'the 12 mm bridge ' + JSON.stringify(r.bridges.map((b) => b.width)));
  assert(!C.checkObject(w, [arr(part)], { nozzle: 0.4, layer: 0.2, bridge: 15, bedZ: 0 }).bridges.length, 'a 15 mm limit bridges it');
  assert(!r.arms.length, 'no latch arms in walls, posts or fins');
  // fixes
  const thick = C.thickenSolid(w, r.positions, r.indices, r.thin[0], { bedZ: 0 });
  const grown = part.add(thick);
  assert(!C.checkObject(w, [arr(grown)], { nozzle: 0.4, layer: 0.2, bridge: 15, bedZ: 0 }).thin.length, 'thickened past two nozzle widths');
  const k = /** @type {any} */ (r.corners.find((q) => q.angle === 90 && near(q.length, 30, 1e-3)));
  const fill = C.cornerFiller(w, k, 2);
  const added = part.add(fill).volume() - part.volume();
  assert(added > 25 && added < 30, `a 2 mm round fills about 26 mm3 (${added.toFixed(1)})`);
  // the feature library's own latch reads back as a good arm with a lead-in and a chamfered root
  const block = Manifold.cube([40, 30, 20]);
  const b = arr(block);
  const lt = addFeature(w, block, b.positions, b.indices, { kind: 'latch', point: [20, 0, 10], normal: [0, -1, 0], material: 'PLA', often: 'sometimes' });
  const rl = C.checkObject(w, [arr(lt.solid)], { nozzle: 0.4, layer: 0.2, bridge: 10, bedZ: 0 });
  assert(rl.arms.length === 1, 'finds the latch arm');
  const a = rl.arms[0];
  const st = C.armStrain(a, { material: 'PLA', often: 'sometimes', strainTable: { PLA: 0.02 } });
  assert(near(a.thickness, 1.6, 0.05) && near(a.hook, 1, 0.05) && a.leadIn <= 35 && !a.standsUp && st.ok && !C.rootCorner(a, rl.corners), 'the arm checks out ' + JSON.stringify({ ...a, faces: 0 }));
  // a square hook gets a lead-in cut
  const sq = Manifold.union([box([60, 40, 4], [0, 0, 0]), box([1.5, 8, 14], [30, 30, 4]), box([1.2, 8, 1.5], [31.5, 30, 16.5])]);
  const rs = C.checkObject(w, [arr(sq)], { nozzle: 0.4, layer: 0.2, bridge: 10, bedZ: 0 });
  const arm = rs.arms[0];
  assert(arm && arm.leadIn === 90 && arm.standsUp && C.rootCorner(arm, rs.corners), 'square hook, standing up, sharp root');
  const cut = C.leadInCutter(w, rs.positions, rs.indices, arm);
  const after = sq.subtract(cut);
  const ra = C.checkObject(w, [arr(after)], { nozzle: 0.4, layer: 0.2, bridge: 10, bedZ: 0 }).arms[0];
  assert(ra && ra.leadIn < 60 && near(ra.hook, 1.2, 0.05), 'the lead-in keeps the hook ' + JSON.stringify(ra && ra.leadIn));
  for (const x of [part, thick, grown, fill, block, lt.solid, sq, cut, after]) x.delete();
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
