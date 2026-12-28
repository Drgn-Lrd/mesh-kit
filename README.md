# mesh-kit

Shared browser code for Drgn_Lrd's 3D printing tools ([PrintOptimizer](https://github.com/Drgn-Lrd/PrintOptimizer),
[BracketForge](https://github.com/Drgn-Lrd/BracketForge), [SwitchForge](https://github.com/Drgn-Lrd/SwitchForge)), started from [MeshPainter](https://github.com/Drgn-Lrd/MeshPainter): reading and writing STL and 3MF,
the 3MF paint codec, mesh topology, overhang and orientation analysis, and the shared theme.

Everything is plain JavaScript modules with no build step, so it runs straight from static files.

## How the tools use it

mesh-kit is served once, with GitHub Pages, at `drgn-lrd.github.io/mesh-kit/`, and every tool loads it from there
instead of keeping its own copy.

- **Releases** live in numbered folders such as `v0.7.1/` (a full copy of `src/` and `lib/` at that release). A
  release folder never changes once a tool uses it. A tool loads one release by relative path, for example
  `import { loadModel } from '../../mesh-kit/v0.7.1/src/model-loader.js'` from a file in the tool's `js/` folder,
  and moves to a newer release on purpose, after it's tested. That way one change can't break another tool by surprise.
- **`site/`** holds what every page shares and should change everywhere at once: `nav.js` and `nav.css` (the
  Home / Forges / Optimizers menu), `tools.js` (the list of tools the menu and home page show) and `theme.css`
  (the colors). Add a new tool to `tools.js` and it appears in the menu on every page.
  Each tool in `tools.js` has a `status` list (Available, Adding features, In progress) that shows as pills in the
  menu, on the home page cards and beside the tool's name wherever a page has `<span data-tool-pills></span>`.
  `version.js` draws the version line at the foot of a page (version, when it was updated, and whether a newer one
  is out) from a `data-site-version` element plus a `version.json` beside the page; bump both together with
  `node tools/stamp-version.mjs ../ToolFolder X.Y.Z`, which writes the real current time (never a guessed or
  rounded-up one). If a page still carries a time later than the viewer's clock, the line shows only the day.
- **`src/` and `lib/`** are where the next release is worked on. No tool loads them directly.

To cut a release: bump `VERSION`, add a `CHANGELOG.md` entry, copy `src/`, `lib/`, `LICENSE` and `VERSION` into a new
`vX.Y.Z/` folder, then move each tool to it and run that tool's tests.

### Working on a tool locally

Because tools reach mesh-kit by relative path, clone the repos side by side, the same way the site lays them out:

```
some-folder/
  mesh-kit/
  PrintOptimizer/
  BracketForge/
```

Each tool's `node tests/run.mjs` then finds the release it loads, such as `../mesh-kit/v0.9.0/`. To try a tool in a browser, serve `some-folder/`
(not the tool's own folder) and open `/PrintOptimizer/`.

## Modules (`src/`)

| Module | What it does |
| --- | --- |
| `model-loader.js` | Opens an STL or 3MF, detected from its content |
| `stl-reader.js`, `stl-writer.js` | Binary and text STL in, binary STL out |
| `threemf-reader.js` | Plain, PrusaSlicer and Orca/Bambu 3MF projects, with per-triangle paint, components and build transforms |
| `threemf-writer.js` | Writes a painted 3MF from a model (used by MeshPainter) |
| `threemf-package.js` | Edits a 3MF in place: rewrites build transforms and copies every other entry byte for byte |
| `paint-codec.js` | The `paint_color` / `mmu_segmentation` paint tree used by Orca, Bambu Studio and PrusaSlicer |
| `mesh-topology.js` | Edge neighbors and connected pieces |
| `transform.js` | 3MF 12-value transforms, rotations, three.js conversion |
| `overhang.js` | Per-face overhang angle and class for a given limit |
| `orientation.js` | Suggests which side should face the bed |
| `holes.js` | Finds round holes and pins, with their axis, size, tilt and whether they're already shaped |
| `hole-fix.js` | Teardrop, flat-top, diamond and round hole shapes as cutters |
| `csg.js` | Cuts shapes out of a part with Manifold (or makes any other change to it), tracking where each triangle came from |
| `fits.js` | The gap table for each filament, pins in holes, and the fit test print |
| `hardware.js` | Printed bolts, nuts, snap pins and rivets, and bolt joints |
| `features.js` | The feature library: split a part with a joint, and latches, nut traps, insert pockets and holes at a point |
| `checks.js` | Deeper checks: thin walls, small posts, sharp inside corners, long bridges and latch arms, with fixes |
| `model-edit.js` | Swaps one part's mesh in a loaded model, carrying paint across |
| `plates.js` | Where each build plate of a multi-plate project sits, so one plate can be shown on the bed |
| `round-trip-check.js` | Compares a model with the same model read back from an export |
| `save-file.js` | Hands a generated file to the user |
| `theme.css` | The shared look: parchment light mode, near-black and brushed steel dark mode |

`lib/` holds three.js r186 with OrbitControls (MIT), fflate 0.8.3 (MIT) and Manifold 4.0.0 (Apache-2.0, `manifold-LICENSE.txt`).

## Tests

```
node tests/run.mjs
```

## Credits

The reader, writer, paint codec, zip and topology modules started as part of MeshPainter.

## License

GPL-3.0, the same as MeshPainter. The bundled libraries keep their own licenses (MIT and Apache-2.0).
