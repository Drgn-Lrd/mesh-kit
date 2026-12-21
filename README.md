# mesh-kit

Shared browser code for [PrintOptimizer](https://github.com/Drgn-Lrd/PrintOptimizer) and
[MeshPainter](https://github.com/Drgn-Lrd/MeshPainter): reading and writing STL and 3MF,
the 3MF paint codec, mesh topology, overhang and orientation analysis, and the shared theme.

Everything is plain JavaScript modules with no build step, so it runs straight from static files.

## How the tools use it

Each tool keeps a pinned copy of a numbered mesh-kit release in its own `vendor/mesh-kit/` folder
(the release number is in `vendor/mesh-kit/VERSION`). A change here reaches a tool only when that
tool is moved to the new release, so one site can't break the other by surprise.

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
| `csg.js` | Cuts shapes out of a part with Manifold, tracking where each triangle came from |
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
