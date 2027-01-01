# Third-Party Dependencies & Referenced Tools

## Bundled / Runtime Libraries
- **React / React DOM** — MIT License
- **Vite** — MIT License
- **Tailwind CSS** — MIT License
- **Lucide Icons** — ISC License
- **Express** — MIT License

## Recommended External Unreal Engine Tools (Installed Separately by User via Tool Manager)
- **RePak** (`https://github.com/DaKao823/repak`) — MIT / Apache-2.0
- **Retoc** (`https://github.com/trumank/retoc`) — MIT
- **UnrealLocres** (`https://github.com/akintos/UnrealLocres`) — MIT
- **CUE4Parse** (`https://github.com/FabianFG/CUE4Parse`) — Apache-2.0 (used in `QartuUeHelper`)
- **UAssetAPI** (`https://github.com/atenfyr/UAssetAPI`) — MIT (used in `QartuUeHelper`)
- **FFmpeg** (`https://github.com/FFmpeg/FFmpeg`) — LGPL-2.1+

## Georgian Fonts
- **Noto Sans Georgian / Noto Serif Georgian** — SIL Open Font License 1.1 (Copyright 2010, 2012–2020 Google Inc.; 2015–2020 Google LLC; source: `https://github.com/googlei18n/noto-fonts`)
  - Test fixture only (excluded from production installer): `tests/fixtures/fonts/NotoSerifGeorgian-Regular.ttf` (`61452` bytes, SHA-256: `4489ca2f28b4a79b16bc8ba6a857a8cd14857e04a14b8fa1031b7b84a00fe537`, license notice: `tests/fixtures/fonts/OFL.txt`).
- **FiraGO** — SIL Open Font License 1.1 (download separately)
- **DejaVu Sans** — Bitstream Vera / DejaVu License (download separately)

## Built-In Unity Engine Support
- **QartuGame Unity Adapter (`src/shared/parsers/unity/*`, `electron/services/unity*.ts`)** — First-party pure TypeScript (LZ4 block codec, SerializedFile v14–v22 parser/rebuilder with TypeTree preservation, I2 Localization binary/CSV engine, generic MonoBehaviour/TypeTree patcher, read-only Mono ECMA-335 & IL2CPP metadata inspectors, UnityFS AssetBundle parser/rebuilder, Addressables catalog inspector/updater, multi-framework adapters for Unity Localization / Smart / Lean / Polyglot / Yarn / Dialogue System / Fungus / XML / RESX / flat JSON, and Euclidean TMP SDF atlas rasterizer). No external proprietary or GPL Unity binaries are bundled.
- **`opentype.js`** (`^2.0.2`, `https://github.com/opentypejs/opentype.js`) — MIT License (pure-JS TrueType/OpenType glyph outline & kerning reader used for Georgian TMP SDF atlas generation).
- **`@types/opentype.js`** (`^1.3.10`) — MIT License.
- **`better-sqlite3`** (`^13.2.0`, `https://github.com/WiseLibs/better-sqlite3`) — MIT License (already bundled in QartuGame; also reused for safe copy-based Unity SQLite localization DB inspection/rebuilding).

