# Cutter

A simple video editor for Windows. Cut parts out, mute parts, trim, crop and export. Your videos are never uploaded, all editing happens on your computer.

![Cutter with one part cut out, one part muted and another part selected](docs/screenshot.png)

## What it does

- Cut parts out of the middle of a video
- Mute only the parts you choose
- Trim, crop, zoom, rotate and flip
- Change speed (0.5× to 2×) and volume
- Preview your edits before exporting
- Export to MP4 or GIF

## Install

1. Install [FFmpeg](https://ffmpeg.org/download.html), which Cutter uses to read and export video. On Windows 10 or 11, open a terminal and run:

   ```powershell
   winget install Gyan.FFmpeg
   ```

2. Download `Cutter-windows-x64.zip` from the [latest release](https://github.com/malykucz1/cutter/releases/latest).
3. Extract the whole zip, then open `Cutter.exe`.

The app is not code-signed, so Windows may show a warning the first time you open it. You can also build it from source, see below.

## How to edit

1. Drop a video onto the window.
2. Drag across the filmstrip to select a part. Pull its white edges to adjust it.
3. Choose **Cut out** or **Mute part**.
4. Click **Export MP4**.

To bring something back, click the cut or muted part and choose **Put back** or **Unmute part**. To scrub through the video, drag along the time ruler above the filmstrip.

## Shortcuts

| Key | Action |
| --- | --- |
| `Space` | Play or pause |
| `Delete` | Cut out the selected part, or put it back |
| `M` | Mute the selected part, or the whole video if nothing is selected |
| `I` / `O` | Set the start or end of the video |
| `,` / `.` | Step one frame back or forward |
| `C` | Crop |
| `L` | Loop |
| `Ctrl+Z` / `Ctrl+Y` | Undo or redo |
| `Esc` | Clear the selection or leave crop mode |

## Build from source

You need [Node.js](https://nodejs.org) 22.18 or newer, and FFmpeg on your `PATH`.

```powershell
git clone https://github.com/malykucz1/cutter.git
cd cutter
npm ci
npm run app
```

| Command | What it does |
| --- | --- |
| `npm run app` | Build and open the desktop app |
| `npm run dev` | Run it in the browser |
| `npm test` | Run the tests, including real FFmpeg exports |
| `npm run app:package` | Build the Windows app into `dist-app` |

Built with Electron, React, TypeScript, Tailwind CSS and FFmpeg. See [handoff.md](handoff.md) for how it works inside.
