/**
 * mesh-kit tests. Run with:  node tests/run.mjs
 */
import { blobSource } from '../src/byte-source.js';
import { loadModel } from '../src/model-loader.js';
import { writeStl } from '../src/stl-writer.js';
import { openPackage, writePackageWithTransforms, setBuildTransforms } from '../src/threemf-package.js';
import { mul12, axisAngle, rotationBetween, apply12, translation12, fromColumn4, toColumn4 } from '../src/transform.js';
import { analyzeOverhangs, OVERHANG } from '../src/overhang.js';
import { suggestOrientations } from '../src/orientation.js';
import { SUBDIV } from '../src/model-data.js';
import { boxMesh, tMesh, orcaStyle3mf, twoPlate3mf } from './fixtures.js';
import { plateShift } from '../src/plates.js';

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

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
