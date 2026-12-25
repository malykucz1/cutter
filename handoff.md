# CUTTER Handoff

Local Windows desktop video viewer, trimmer, cropper, zoomer, and FFmpeg exporter built with Electron, React, TypeScript, and Tailwind CSS v4, designed with the **UNSLOP** system.

---

## Locations

| Item | Path |
| --- | --- |
| Source project | `<project folder>` |
| Deployed desktop app folder | `<app folder>` |
| Deployed executable | `<app folder>\.CUTTER.exe` |
| Global UNSLOP skill | `<skills folder>\unslop\SKILL.md` |

> UNSLOP credit: created by Damir Sokolovsky (`@heydamir`, `https://github.com/heydamir/unslop`), licensed under CC BY 4.0. Keep attribution in any copy or adaptation.

---

## Stack & Architecture

- **Desktop shell:** Electron (`electron/main.cjs`, `electron/preload.cjs`) with a frameless dark title bar (`titleBarStyle: 'hidden'`, `titleBarOverlay` height `55`, `#19191b`), single-instance lock, and native open/save/reveal/open-file dialogs.
- **Zero-copy media streaming (Desktop):** `electron/main.cjs` spins up an ephemeral loopback HTTP server on `127.0.0.1` port `0` gated by a random 24-byte hex session token (`/media/<token>/<fileId>`), streaming directly from disk with HTTP `Range` support (`206 Partial Content`) so `<video>` seeking is instant with no file copying.
- **Media engine:** Native local `ffmpeg` and `ffprobe` via `electron/ffmpegCore.cjs` (desktop) and `server/ffmpegPlugin.ts` (Vite dev/preview browser fallback).
- **Frontend:** Vite 6 (`base: './'` for Electron `loadFile`), React 18, TypeScript (strict), Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react` (`16px`, stroke `1.5`).
- **App icon:** Generated deterministically via `scripts/generate-icon.mjs` into `build/icon.png` (256×256) and `build/icon.ico` (16, 32, 48, 64, 128, 256px).

### Desktop vs. Browser Mode

- **Desktop (`window.cutterDesktop` present):** Opens files via native dialog, Explorer drag-and-drop (`webUtils.getPathForFile`), or command-line arg (dropping a video onto `.CUTTER.exe` or second-instance launch). Exports go straight from source path to the chosen Save As path with live IPC progress (`cutter:export-progress`), followed by **Show in Explorer** and **Open file**.
- **Browser fallback (`npm run dev`):** Uses `server/ffmpegPlugin.ts` endpoints (`/api/health`, `/api/sample`, `/api/upload`, `/api/export`, `/api/export/:jobId/status`, `/api/export/:jobId/download`) with lazy upload caching per file identity.

---

## File Map

| Path | Responsibility |
| --- | --- |
| `electron/main.cjs` | Electron lifecycle, single-instance lock, loopback `Range` media server, IPC handlers, Windows title bar overlay, clean shutdown of active FFmpeg child processes |
| `electron/preload.cjs` | `contextBridge` exposing `window.cutterDesktop` (including `webUtils.getPathForFile`) |
| `electron/ffmpegCore.cjs` | CommonJS FFmpeg/ffprobe engine: health check, rotation-aware probing, cached 8s sample clip generator, `Range` streaming, export pipeline with progress parsing |
| `server/ffmpegPlugin.ts` | Vite dev/preview middleware mirroring `ffmpegCore.cjs` over `/api/*` for browser mode |
| `scripts/generate-icon.mjs` | Pure-Node SDF renderer generating `build/icon.png` and multi-size `build/icon.ico` |
| `build/icon.png`, `build/icon.ico` | Flat matte graphite icon with off-white viewfinder brackets and `#e85d3f` diagonal cut line |
| `vite.config.ts` | Vite config with `base: './'`, React, Tailwind v4, and `ffmpegPlugin()` |
| `src/types.ts` | `CropRect`, `AspectPreset`, `Rotation`, `EditState`, `VideoMeta`, `ExportFormat`, `ExportQuality`, `HealthState`, `FULL_CROP`, `createInitialEdit` |
| `src/desktop.d.ts` | TypeScript declarations for `window.cutterDesktop` |
| `src/utils/geometry.ts` | Oriented/output even pixel sizing, aspect-ratio crop fitting/resizing/moving (`MIN_CROP_SIZE = 0.08`), and preview placement math |
| `src/utils/timecode.ts` | `formatTimecode` (`MM:SS.cc`), `formatShortTick`, `formatDuration`, `formatBytes` |
| `src/hooks/useEditHistory.ts` | Undo/redo stack (max 60 entries) separating `commit` actions from live drag `beginPreview`/`preview`/`endPreview` |
| `src/App.tsx` | Orchestrates clip loading (desktop & web), timer-driven playback of the kept parts, media sync, global drag-and-drop, and keyboard shortcuts |
| `src/components/TopBar.tsx` | 56px header with flat mark, clip metadata, undo/redo, hold-to-compare **Original**, FFmpeg health dot, **Open clip**, **Export MP4**, and Electron drag regions (`app-drag` / `app-no-drag`, `pr-[152px]` for native window controls) |
| `src/components/DropStage.tsx` | Empty state with optical viewfinder corner ticks, **Choose video**, **Load sample clip**, and shortcut keycaps |
| `src/components/VideoStage.tsx` | Live cropped/zoomed/panned/rotated preview mode (wheel zoom, drag pan, click play/pause) and optical Crop mode (dimmed outer mask, rule-of-thirds hairlines, 8 resize handles, corner L-brackets) plus bottom-left HUD (`Preview` / `Crop frame`, output size, zoom reset) |
| `src/components/TimelineDock.tsx` | 164px bottom dock with transport controls, tabular timecodes, `Set in`/`Set out`, ruler ticks, async 16-frame `<video>`/`<canvas>` filmstrip, dimmed trim scrims, vermilion trim handles, and draggable playhead needle |
| `src/components/InspectorPanel.tsx` | 280px right inspector: **Trim**, **Crop** (`Free`, `16:9`, `9:16`, `1:1`, `4:5`, `4:3`), **Zoom and pan** (`1×`–`4×`), **Transform** (rotate 90°, flip H/V), **Playback** (speed `0.5×`–`2×`, volume `0%`–`200%`, mute), and **Reset all edits** |
| `src/components/ExportModal.tsx` | Export dialog with summary rows, format (`MP4 (H.264)` / `GIF`), quality (`High` / `Balanced` / `Small`), live progress bar, and desktop **Show in Explorer** / **Open file** actions (or browser re-download) |

---

## Preview-to-FFmpeg Math Parity

Keep these two files in sync whenever changing crop, zoom, pan, rotate, flip, or speed math:
1. `src/utils/geometry.ts`
2. `electron/ffmpegCore.cjs` (browser mode loads this same engine through `server/ffmpegPlugin.ts`)

### Cutting and muting parts

- `EditState.cuts` and `EditState.mutes` are sorted, non-overlapping `{ start, end }` ranges in source seconds (`src/utils/ranges.ts`).
- Drag on the filmstrip selects a part, the ruler scrubs. Clicking a cut or muted part selects it again so it can be put back.
- Playback skips cuts and applies mutes in a 15ms timer in `src/App.tsx` (animation frames stop while minimized), so `backgroundThrottling` must stay `false` in `electron/main.cjs`.
- Export receives `segments` (kept parts from `getKeptSegments`) and `mutes`, then uses `split`/`trim`/`concat` in one `-filter_complex` graph.
- Exports render to `<name>.part.<ext>` and are renamed when finished, so canceling never damages an existing file.
- `npm test` covers the range logic and real FFmpeg exports.

Exact export filter order:
1. **Input trim:** `-ss <first kept start> -t <span to last kept end>` before `-i`, then mutes, then kept parts joined with `concat`.
2. **Orientation:** `rotate` (`90` → `transpose=1`, `180` → `hflip,vflip`, `270` → `transpose=2`), then `flipH` (`hflip`), `flipV` (`vflip`). Oriented dimensions `(ow, oh)` swap when rotated 90° or 270°. Both `ffprobe` (respecting rotation tags/`side_data_list`) and browser `<video>` auto-rotate on decode; the renderer passes `sourceWidth`/`sourceHeight` from `<video>.videoWidth`/`videoHeight`.
3. **Crop & zoom/pan (normalized `0..1` on oriented frame, pan in `-1..1`):**
   - `cw = crop.w * ow`, `ch = crop.h * oh`, `cx = crop.x * ow`, `cy = crop.y * oh`
   - Even output dimensions: `outW = max(2, round(cw / 2) * 2)`, `outH = max(2, round(ch / 2) * 2)`
   - When `zoom > 1.001`: sub-crop `zw = cw / zoom`, `zh = ch / zoom` with `sx = cx + maxDx - panX * maxDx`, `sy = cy + maxDy - panY * maxDy` (clamped inside frame), then `scale=${outW}:${outH}:flags=lanczos`.
   - When `zoom <= 1.001` and cropped: `crop=${rw}:${rh}:${sx}:${sy}`.
   - Otherwise ensure even dimensions with `scale=trunc(iw/2)*2:trunc(ih/2)*2` when needed.
4. **Speed:** `setpts=PTS/${speed}` for video; audio decomposes `speed` into chained `atempo` filters within `[0.5, 2.0]` (handling `0.25×` to `4×`), plus `volume=${volume}` when not `1`.
5. **Output encoding:**
   - **MP4:** `libx264 -preset fast -crf <18|22|28> -pix_fmt yuv420p -movflags +faststart`, audio `aac -b:a 192k` (or `-an` if muted/no audio).
   - **GIF:** `fps=15`, max width `720px`, palettegen (`max_colors=192`) + paletteuse (`dither=bayer:bayer_scale=3`), `-an -loop 0`.

Note: browser preview caps `<video>.volume` at `1.0`, while FFmpeg applies the full `0..2` (`0%`–`200%`) gain on export.

---

## UNSLOP Design System & Guardrails

- **Product:** A local video trimmer, cropper, and zoom tool for quick clips with frame-accurate FFmpeg export.
- **Character:** Precise, tactile, darkroom-calm.
- **World:** Editing suite and celluloid cutting bench.
- **Moments:** Live optical viewfinder viewport and real 16-frame filmstrip timeline.
- **Signature:** Viewfinder corner registration marks, tabular monospaced timecodes (`00:04.24`), compact keycaps.

Tokens (`src/index.css` & `index.html`):
- Surfaces: `#0f0f10` (deep matte), `#141415` (shell), `#19191b` (panels/bars/modals), `#232325` (raised controls)
- Hairlines: `rgba(237, 237, 237, 0.08)` (strong `0.16`)
- Text: `#ededed` (primary), `#a1a1a6` (secondary), `#85858b` (muted)
- Accent: `#e85d3f` (tally vermilion — playhead/trim/crop frame only)
- Primary button on dark: `#ededed` fill with `#0f0f10` text
- Semantic: `#4cc38a` (ok), `#e5484d` (error)
- Type: `IBM Plex Sans` (400, 500, 600) + `IBM Plex Mono` (400, 500), `tabular-nums` on all numbers
- Motion: `cubic-bezier(0.22, 1, 0.36, 1)`, transition explicit properties only (`color`, `background-color`, `border-color`, `opacity`, `transform`, `width`)

Do not introduce: purple/blue gradients, gradient text, colored glows/shadows, blurred blobs, glassmorphism, emojis, uppercase tracked labels, exclamation marks, trailing periods on labels/buttons, hype copy, `PRO`/`Beta` badges, `transition-all`, or looping pulse/shimmer animations.

---

## Keyboard Shortcuts

Ignored while focus is inside an input, textarea, select, or contentEditable element.

| Key | Action |
| --- | --- |
| `Space` | Play / pause |
| `,` / `.` | Step back / forward one frame |
| `I` / `O` | Set trim start / end to playhead |
| `L` | Toggle loop (defaults ON) |
| `Delete` / `Backspace` | Cut out the selected part, or put it back |
| `M` | Mute or unmute the selected part, or the whole clip when nothing is selected |
| `C` | Toggle crop mode |
| `Ctrl+Z` | Undo |
| `Ctrl+Shift+Z` / `Ctrl+Y` | Redo |
| `Enter` | Exit crop mode (when active) |
| `Escape` | Close export modal (not while rendering), exit crop mode, or clear the selection |

Mouse shortcuts: scroll wheel on Preview zooms (`1×`–`4×`), drag on zoomed Preview pans, click Preview toggles play/pause, drop a video anywhere onto the window to open/replace.

---

## Prerequisites & Commands

**Prerequisites:** Node.js/npm, and `ffmpeg` + `ffprobe` available on `PATH` (verified with `ffmpeg 9.1-full_build-www.gyan.dev`).

Run from `<project folder>` in PowerShell:

```powershell
# Browser dev mode (with Vite FFmpeg middleware on http://localhost:5173)
npm run dev

# Typecheck + production web build (outputs dist/ with base: './')
npx tsc --noEmit; if ($LASTEXITCODE -eq 0) { npm run build }

# Build + launch Electron desktop app directly from source
npm run app

# Regenerate build/icon.png and build/icon.ico if the mark changes
node scripts/generate-icon.mjs

# Build + package standalone Windows app into dist-app\Cutter-win32-x64
npm run app:package
```

### Redeploy to `<app folder>\.CUTTER.exe`

Close Cutter first. The previous build is kept in `dist-app\previous`, and nothing is replaced unless packaging succeeds.

```powershell
npm run app:package
if ($LASTEXITCODE -eq 0) {
  $ErrorActionPreference = 'Stop'
  $dest = "<app folder>"
  if (Test-Path dist-app\previous) { Remove-Item -Recurse -Force dist-app\previous }
  Rename-Item dist-app\Cutter-win32-x64\Cutter.exe .CUTTER.exe
  Move-Item $dest dist-app\previous
  Move-Item dist-app\Cutter-win32-x64 $dest
}
```

Note: always keep `base: './'` in `vite.config.ts` or packaged Electron `loadFile('dist/index.html')` will fail to load assets.

---

## Current Verification Status

- `npx tsc --noEmit` and `npm run build` pass with zero errors.
- `electron/ffmpegCore.cjs` and `server/ffmpegPlugin.ts` were verified end-to-end against `sample-clip.mp4` (`1280×720`, 8s, H.264/AAC): trim `1.0s`→`4.0s`, centered `1:1` crop, `1.5×` zoom, `1.25×` speed produced a valid `720×720`, `2.43s` H.264 + AAC MP4 (`ffprobe` verified).
- Browser QA verified at `1440×900` with zero console errors and zero failed requests: drop state, sample clip + 16-frame filmstrip, crop mode (`1:1`) + bottom-left HUD **Done cropping** toggle fix, zoom (`1.50×`), Export modal completion, and non-overlapping HUD positioning.
- Packaged `.CUTTER.exe` was moved to `<app folder>\.CUTTER.exe` and confirmed launching and responding (`MainWindowTitle: Cutter`).

### Known Minor Quirks & Notes

- On shorter viewports (around `<= 900px` tall), the right inspector scrolls vertically to reach the bottom of **Playback** (all controls remain accessible above **Reset all edits**).
- `electron/main.cjs` expects `ffmpeg` and `ffprobe` on the host machine's `PATH`; they are not bundled inside `.CUTTER.exe`.
- Temporary files: sample clip caches at `os.tmpdir()/cutter-sample.mp4`; browser-mode uploads/exports go to `os.tmpdir()/cutter-sessions`.
- Electron packaging currently targets `win32-x64` (`--ignore="^/(dist-app|src|server|test|docs|handoff|\.git)"`); keep `package.json`, `dist`, `electron`, and `build` included.

---

## Sensible Next Ideas

- Bundle or auto-locate `ffmpeg.exe`/`ffprobe.exe` if sharing `.CUTTER` on machines without FFmpeg on `PATH`.
- Add editable numeric timecode inputs (direct jump / paste `00:02.50`) alongside `-0.1s`/`+0.1s` steppers.
- Add an audio waveform overlay in `TimelineDock.tsx`.
- Make the right inspector slightly tighter or collapsible if targeting smaller laptop screens (`<= 768px` height).
- Add a clean cleanup routine for old files in `os.tmpdir()/cutter-sessions` when using browser mode heavily.
