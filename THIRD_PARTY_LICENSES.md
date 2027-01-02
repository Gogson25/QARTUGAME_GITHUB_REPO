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
- **QartuGame Unity Adapter (`src/shared/parsers/unity/*`, `electron/services/unity*.ts`)** — First-party pure TypeScript (LZ4 block codec, **Unity-compatible LZMA1 codec**, SerializedFile v14–v22 parser/rebuilder with TypeTree preservation, I2 Localization binary/CSV engine, generic MonoBehaviour/TypeTree patcher with dialogue speaker context, **pure-TS Mono ECMA-335 field-signature TypeTree synthesizer**, **5-layer TypeTree recovery registry**, read-only IL2CPP metadata inspector, UnityFS AssetBundle parser/rebuilder supporting None/LZ4/LZ4HC/LZMA + `blocksInfoAtEnd` + `0x200` alignment, Addressables catalog inspector/updater, multi-framework adapters for Unity Localization / Smart / Lean / Polyglot / Yarn / Dialogue System / Fungus / XML / RESX / flat JSON, and Euclidean TMP SDF atlas rasterizer). No proprietary or GPL Unity binaries are bundled.
- **`opentype.js`** (`^2.0.2`, `https://github.com/opentypejs/opentype.js`) — MIT License (pure-JS TrueType/OpenType glyph outline & kerning reader used for Georgian TMP SDF atlas generation).
- **`@types/opentype.js`** (`^1.3.10`) — MIT License.
- **`better-sqlite3`** (`^13.2.0`, `https://github.com/WiseLibs/better-sqlite3`) — MIT License (already bundled in QartuGame; also reused for safe copy-based Unity SQLite localization DB inspection/rebuilding).

## Bundled Unity Companion Helper (`tools/QartuUnityHelper` v1.1.0, built on Windows CI)
- **AssetsTools.NET** (`3.0.6`, `https://github.com/nesrak1/AssetsTools.NET`) — MIT License.
- **AssetsTools.NET.MonoCecil** (`3.0.6`, `https://github.com/nesrak1/AssetsTools.NET`) — MIT License.
- **AssetsTools.NET.Cpp2IL** (`3.0.6`, `https://github.com/nesrak1/AssetsTools.NET`) — MIT License (integrates LibCpp2IL/Cpp2IL for IL2CPP TypeTree recovery).
- **Mono.Cecil** (`0.11.6`, `https://github.com/jbevain/cecil`) — MIT License.
- **LZHAM note**: UnityFS bundles compressed with LZHAM (flag `0x04`) are detected and diagnosed explicitly without bundling any third-party/non-MIT LZHAM native libraries.

## Optional User-Installed Unity Tools (Installed Separately via Tool Manager)
- **Cpp2IL** (`2022.1.0-pre-release.16` fallback / latest release, `https://github.com/SamboyCoding/Cpp2IL`) — MIT License (optional read-only IL2CPP metadata analyzer).
- **Note on `classdata.tpk`**: Not bundled directly in source control; users may supply a compatible `classdata.tpk` generated from AssetRipper/Tpk or UABEA (MIT) when inspecting stripped files without embedded TypeTrees.
