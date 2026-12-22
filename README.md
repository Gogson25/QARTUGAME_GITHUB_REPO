# QartuGame

**Created by Gogson25 — გოგა ოთარაშვილის მიერ**  
**Founder & Developer: Gogson25 (გოგა ოთარაშვილი)**

**QartuGame** is a free, local-first Windows desktop localization studio for translating Unreal Engine 4 and Unreal Engine 5 PC games into **Georgian (`ქართული`)**.

> No subscriptions. No pay-per-word fees. No mandatory cloud API. No fake demo projects pre-loaded into your library.

## Real Capabilities

- **Zero-dependency binary & text parsers (`src/shared/parsers/*`)**:
  - Unreal binary `.locres` reader (v0–v3) & Georgian-safe Compact v1 UTF-16LE writer
  - TrueType/OpenType SFNT `.ttf`/`.otf` binary inspector (`name`, `maxp`, `cmap` Format 4/12) across `U+10A0–U+10FF`, `U+1C90–U+1CBF` (Mtavruli), and `U+2D00–U+2D2F`
  - `.po`/`.pot`, `.manifest`, `.json`, `.xml`, `.ini`, multi-line RFC-4180 `.csv`, and `.srt`/`.vtt` subtitles
- **Local AI integration (`electron/services/localAiService.ts`, `src/views/ModelsView.tsx`)**:
  - Real Ollama CLI detection, `/api/tags`, streaming `/api/pull`, `/api/delete`, `/api/chat` with cancellation & timing
  - Candidate models: `translategemma:12b`, `translategemma:27b`, `qwen3:14b`, `qwen3:30b` (never marked installed unless Ollama confirms)
  - Side-by-side Georgian translation benchmark separating automatic checks from human ratings
- **Quality & Safety**:
  - Token protection for `{PlayerName}`, `{0}`, `%s`, `%02d`, `$VARIABLE`, `${VAR}`, `[KEY]`, `<tag>...</>`, `\n`, with duplicate & unbalanced markup checks
  - 5 translation modes (`natural`, `contextual`, `literary`, `ui`, `manual`), character profiles, glossary, fuzzy translation memory, per-entry history revert
  - SQLite persistence (WAL mode, parameterized queries) with atomic JSON fallback
  - SHA-256 backup manifest, install confirmation, one-click verified restore, and anti-cheat awareness
  - Path traversal confinement (`assertPathInside`), localhost-only AI endpoint guard, formula-safe CSV export

## Multi-GB Archive Explorer & Dependency Manager

- **Archive Explorer (`src/views/ArchiveExplorerView.tsx`, `electron/services/archiveService.ts`)**:
  - Direct disk-based browsing of multi-GB Unreal Engine `.pak` (via `RePak`) and UE5 IoStore `.utoc`/`.ucas` (via `Retoc`) archives without loading whole files into RAM.
  - Streaming line-by-line index reader, pagination for 100k+ entries, selective & full extraction with disk-space check (`fs.statfsSync`), path-traversal rejection, `.pak` repacking, cancellation, and live stdout/stderr log tail.
- **Automatic Dependency Manager (`src/views/ToolsView.tsx`, `electron/services/dependencyManager.ts`)**:
  - Installs official open-source releases into `%LOCALAPPDATA%\QartuGame\tools\` (non-admin, update-safe):
    - **RePak**: `https://github.com/trumank/repak`
    - **Retoc**: `https://github.com/trumank/retoc`
    - **UnrealLocres**: `https://github.com/akintos/UnrealLocres`
    - **QartuUeHelper**: `tools/QartuUeHelper` (.NET 10 helper built with CUE4Parse [Apache-2.0] + UAssetAPI [MIT])
    - **FFmpeg (LGPL)**: `https://github.com/BtbN/FFmpeg-Builds` (optional audio conversion only)
  - HTTPS host allowlist, SHA-256 verification when published, Zip-Slip protection, persisted `tools-manifest.json`, and real binary health checks (`spawn`, `shell: false`). Proprietary Oodle DLLs (`oo2core_*.dll`) are **never** downloaded automatically.

## Honest Format Limitations

- Browser preview parses real files/folders locally, validates fonts/subtitles, and compiles/downloads real `.locres`/`.po`/`.csv`/`.json` files. Multi-GB `.pak`/`.utoc`/`.ucas` streaming, Dependency Manager installs, native SQLite, Steam/Epic scanning, Ollama CLI pulling, and direct game-folder patch installation require the Electron Windows desktop app.

## Scripts

```bash
npm install
npm run dev            # Browser studio (Vite)
npm run dev:desktop    # Electron desktop app
npm run generate:icon  # Generate multi-size Windows build/icon.ico (16/32/48/256px)
npm run test           # Automated unit & integration tests
npm run build          # Build React renderer into dist/
npm run build:electron # Compile Electron backend into dist-electron/
npm run dist:win       # Build release/QartuGame-Setup.exe (Windows)
npm run dist:portable  # Build release/QartuGame-Portable.exe (Windows)
```

## Windows Packaging (CI & Local)

`.github/workflows/build-windows.yml` runs on `windows-latest`, runs Electron type-checks & `npm test`, generates `build/icon.ico`, builds both renderer and Electron main process, and packages `QartuGame-Setup.exe` and `QartuGame-Portable.exe` via `electron-builder`.

See [`README.ka.md`](README.ka.md) for the Georgian guide and [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md) for dependency licenses.
