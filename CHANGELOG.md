# Changelog

## 0.9.1 (2026-12-28)

- `checks.js`: a latch arm's root counts as sharp only where the arm meets the wall it grows from, and a seam under
  0.05 mm where two surfaces touch isn't read as a thin wall.

## 0.9.0 (2026-12-28)

- New `checks.js`, deeper checks on a part as it sits for printing. `checkObject` joins an object's parts (so an inlay
  or label part doesn't read as a thin wall) and finds side walls under two nozzle widths and floors under two
  layers (`thinWalls`, both faces of a wall as one spot, with the open room in front of each side), small posts that
  wobble and snap (`smallPosts`, by slicing), sharp inside corners (`insideCorners`), flat ceilings wider than the
  longest bridge (`longBridges`), and snap-fit arms already in the model (`latchArms`: thickness, length, hook, the
  hook's lead-in angle, whether it stands up). `armStrain` checks the root's stretch against the material.
- Fixes: `thickenSolid` grows a thin wall to its target on the sides with room, `cornerFiller` rounds a corner (or
  fills it at 45 degrees under a ceiling), `leadInCutter` slopes a square hook's front, and `rootCorner` finds a
  sharp arm root to round.
- `faceDepths`, `buildBvh` and `rayBvh` give fast thickness by ray casting.
- `overhang.js`: a flat ceiling's width is measured over turns of 2 degrees, so a short bridge isn't read as wider
  than it is and marked as an overhang.

## 0.8.0 (2026-12-28)

- New `features.js`, the feature library. `splitPart` cuts a part across x, y or z and joins the halves with loose
  pins (sized to the cut face and kept where the holes stay inside both halves), pegs, a dovetail with a stop, a tongue
  and groove (a lip on a thin wall) or a filament or pin hinge with 45 degree supports under the knuckles, then lays
  the pieces out cut face down or up, whichever prints best. `addFeature` adds, at a point on a face, a bolt
  clearance hole, a nut trap (a corner up when sideways, a one-layer skin when facing down), a heat-set insert
  pocket, a snap-fit latch arm sized by `latchSize` from the material's allowed strain, or a latch window.
  `surfaceHit`, `raycast` and `wallThickness` find a spot and how thick the wall is there.
- `csg.js`: `editPart` runs any Manifold change on a part (cut, add or split) and keeps paint on the surface that's
  left.
- `hardware.js`: `sitOnFlat` and `alongX` are exported for other builders.

## 0.7.1 (2026-12-25)

- `hardware.js`: `sizeForHole` takes a `strict` flag, which `boltJoints` uses, so a hinge-pin hole isn't taken for an
  M2 bolt hole; new `sizeForPilot` for holes a screw threads into.

## 0.7.0 (2026-12-25)

- New `hardware.js`: ISO metric coarse threads (`threadedRod`, right-handed, one outline extruded with a twist),
  `printedBolt` (laid on a flat so the layers run along the shaft), `printedNut` (lead-in chamfers both ends),
  `snapPin` (split barbed end), `rivet` (tail to flare with heat), `boltJoints` (clearance holes lined up through two
  or more parts), `sizeForHole`, `recommendHardware` (keeps metal for knocks, shaking, heat or a person's weight) and
  `layOut`.
- `fits.js`: the gap table has a `thread` clearance for printed bolts and nuts; the fit test print adds an M6 and an
  M8 bolt and nut (none for TPU); `gapsFromTest` tightens or loosens the thread clearance from what the user saw.

## 0.6.2 (2026-12-24)

- `holes.js`: holes cut with a flat top and lead-in chamfers are found again afterward. Seeds now start from the
  longest bent edges, so a hole's long wall facets claim the wall before a chamfer's short facets can, and two halves
  of one wall that a cut left unjoined are joined back into one hole.

## 0.6.1 (2026-12-24)

- `fits.js`: `findJoints` also finds a pin that is a separate shell of the same mesh (print-in-place models saved as
  one body). `widenCutter` and `hole-fix.js`'s `holeCutter` take a `keep` radius, so widening a hole leaves the pin
  inside it alone.

## 0.6.0 (2026-12-24)

- New `fits.js`: a gap table for press, snug, sliding and turning fits plus the print-in-place gap, with starting
  values for PLA, PETG, ASA-CF and TPU (TPU's tightest fit is a stretch fit). `findJoints` finds pins sitting inside
  holes of another part; `pinTipCutters` chamfers a pin's free ends; `widenCutter` opens a hole to a new diameter;
  `calibrationPlate` builds the fit test print (a bar of labeled holes, a test pin, and turning rings with a 45 degree
  groove); `gapsFromTest` turns what the user saw on it into a gap set.
- `csg.js`: `partGaps` measures the smallest distance between pairs of parts.

## 0.5.0 (2026-12-24)

- `hole-fix.js`: `leadInCutters` cuts 45 degree lead-in chamfers into a hole's open ends; `leadInSize` picks a size.
- New `counterbore.js`: `findCounterbores` finds a wide pocket under a narrow hole (printed face down);
  `bridgeCutters` makes the stepped bridge (a strip, then a square, one layer each).
- New `bottom-edge.js`: `measureBottomRound` measures a rounded bottom edge and tells it from a 45 degree chamfer; `bottomChamferCutters` turns the
  bottom into a 45 degree chamfer, layer by layer (also used for an elephant-foot chamfer).
- `csg.js`: `cutPart` passes the part to the cutter builder; new `withPart` for measuring a part.

## 0.4.0 (2026-12-21)

- `threemf-package.js`: `addParts` adds new parts (support fins, bed pads) to objects built from components, as
  OrcaSlicer, Snapmaker Orca and Bambu Studio write them, and lists them in `model_settings.config` so they show as
  their own parts in the slicer. `writePackageWithTransforms` takes them as a fourth argument. `weldSoup` turns a
  triangle soup into shared vertices.

## 0.3.1 (2026-12-21)

- holes: holes on one axis with a gap between them (hinge knuckles) are now separate holes instead of one
  long hole, so each gets its own cutter and nothing between them is cut. They share a `line` number, with
  `segment` and `segments` giving each one's place on the line.

## 0.3.0 (2026-12-21)

- New: `holes.js` finds round holes and pins in triangle meshes (axis, diameter, length, how far round, tilt, and whether the hole is already a teardrop, flat top or diamond).
- New: `hole-fix.js` builds teardrop, flat-top, diamond and round cutters, and checks which hole ends open to air.
- New: `csg.js` cuts shapes out of a part with Manifold (WebAssembly) and reports which old triangle each new one came from.
- New: `model-edit.js` swaps one part's mesh in a loaded model, carrying paint across.
- `threemf-package.js` can replace part meshes in a 3MF, keeping every surviving triangle's attributes, and updates the face counts in `model_settings.config`.
- `overhang.js`: a degree of tolerance at the limit, short bridges and hidden faces between parts are no longer overhangs, sideways hole faces get their own class.
- `threemf-reader.js` records where each part's mesh lives (`part.source`).
- `lib/manifold.js` and `lib/manifold.wasm`: Manifold 4.0.0 (Apache-2.0).

## 0.2.0 (2026-12-21)

- `threemf-reader.js` reads build plates from Orca / Bambu `model_settings.config` (`model.plates`) and the bed size from `printable_area` (`model.bed`), and records each object's build object id.
- New: `plates.js` maps a plate's objects onto a bed that starts at (0, 0).

## 0.1.0 (2026-12-21)

- First release. Core modules moved over from MeshPainter.
- `threemf-reader.js` now records each object's build item index and transform.
- New: `threemf-package.js`, `stl-writer.js`, `transform.js`, `overhang.js`, `orientation.js`, `theme.css`, tests.
