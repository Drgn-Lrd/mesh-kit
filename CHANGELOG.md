# Changelog

## 0.2.0 (2026-12-21)

- `threemf-reader.js` reads build plates from Orca / Bambu `model_settings.config` (`model.plates`) and the bed size from `printable_area` (`model.bed`), and records each object's build object id.
- New: `plates.js` maps a plate's objects onto a bed that starts at (0, 0).

## 0.1.0 (2026-12-21)

- First release. Core modules moved over from MeshPainter.
- `threemf-reader.js` now records each object's build item index and transform.
- New: `threemf-package.js`, `stl-writer.js`, `transform.js`, `overhang.js`, `orientation.js`, `theme.css`, tests.
