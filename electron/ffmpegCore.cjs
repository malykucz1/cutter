const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SAMPLE_PATH = path.join(os.tmpdir(), 'cutter-sample.mp4');

let cachedHealth = null;
let sampleGenerationPromise = null;

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function sanitizeBaseName(raw) {
  const base = path.parse(raw || 'clip').name;
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'clip';
}

function checkFfmpegHealth() {
  if (cachedHealth) return Promise.resolve(cachedHealth);
  return new Promise((resolve) => {
    execFile('ffmpeg', ['-version'], { timeout: 5000 }, (err, stdout) => {
      if (err) {
        resolve({ ok: false, ffmpeg: false, version: '' });
        return;
      }
      const firstLine = (stdout || '').split('\n')[0] || '';
      const match = firstLine.match(/ffmpeg version\s+([^\s]+)/i);
      cachedHealth = {
        ok: true,
        ffmpeg: true,
        version: match ? match[1] : firstLine.trim().slice(0, 48),
      };
      resolve(cachedHealth);
    });
  });
}

function parseFrameRate(raw) {
  if (!raw) return 30;
  const parts = String(raw).split('/').map(Number);
  if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
    const val = parts[0] / parts[1];
    return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : 30;
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 30;
}

function probeMedia(filePath) {
  const fallbackSize = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
  return new Promise((resolve) => {
    execFile(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_streams', '-show_format', filePath],
      { timeout: 10000 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve({
            duration: 0,
            width: 0,
            height: 0,
            fps: 30,
            hasAudio: false,
            codec: 'unknown',
            size: fallbackSize,
          });
          return;
        }
        try {
          const data = JSON.parse(stdout);
          const streams = data.streams || [];
          const vStream = streams.find((s) => s.codec_type === 'video');
          const aStream = streams.find((s) => s.codec_type === 'audio');

          let width = vStream?.width || 0;
          let height = vStream?.height || 0;

          // Match browser/ffmpeg auto-rotation display dimensions
          let rot = 0;
          if (vStream?.tags?.rotate) {
            rot = Math.abs(parseInt(vStream.tags.rotate, 10)) % 360;
          } else if (vStream?.side_data_list) {
            const sd = vStream.side_data_list.find((d) => typeof d.rotation === 'number');
            if (sd && typeof sd.rotation === 'number') {
              rot = Math.abs(Math.round(sd.rotation)) % 360;
            }
          }
          if (rot === 90 || rot === 270) {
            const tmp = width;
            width = height;
            height = tmp;
          }

          const duration = parseFloat(data.format?.duration || '0') || 0;
          const size = parseInt(data.format?.size || String(fallbackSize), 10) || fallbackSize;
          const fps = parseFrameRate(vStream?.avg_frame_rate || vStream?.r_frame_rate);

          resolve({
            duration,
            width,
            height,
            fps,
            hasAudio: Boolean(aStream),
            codec: vStream?.codec_name || 'unknown',
            size,
          });
        } catch {
          resolve({
            duration: 0,
            width: 0,
            height: 0,
            fps: 30,
            hasAudio: false,
            codec: 'unknown',
            size: fallbackSize,
          });
        }
      },
    );
  });
}

function ensureSampleClip() {
  if (fs.existsSync(SAMPLE_PATH) && fs.statSync(SAMPLE_PATH).size > 10000) {
    return Promise.resolve(SAMPLE_PATH);
  }
  if (sampleGenerationPromise) return sampleGenerationPromise;

  sampleGenerationPromise = new Promise((resolve, reject) => {
    const tmpTarget = `${SAMPLE_PATH}.tmp.mp4`;
    const args = [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1280x720:rate=30:duration=8',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=8:sample_rate=44100',
      '-af',
      'volume=0.12',
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      '-shortest',
      tmpTarget,
    ];
    const proc = spawn('ffmpeg', args);
    let stderr = '';
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    proc.on('error', (err) => {
      sampleGenerationPromise = null;
      reject(err);
    });
    proc.on('close', (code) => {
      sampleGenerationPromise = null;
      if (code === 0 && fs.existsSync(tmpTarget)) {
        fs.renameSync(tmpTarget, SAMPLE_PATH);
        resolve(SAMPLE_PATH);
      } else {
        reject(new Error(`Failed to generate sample clip (exit ${code}): ${stderr.slice(-400)}`));
      }
    });
  });

  return sampleGenerationPromise;
}

function guessMimeType(filePath) {
  const ext = path.extname(filePath || '').toLowerCase();
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.mkv') return 'video/x-matroska';
  if (ext === '.avi') return 'video/x-msvideo';
  if (ext === '.gif') return 'image/gif';
  return 'video/mp4';
}

function streamFileWithRanges(req, res, filePath, contentType) {
  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const range = req.headers.range;

  res.setHeader('Content-Type', contentType || guessMimeType(filePath));
  res.setHeader('Accept-Ranges', 'bytes');

  if (range) {
    const match = range.match(/bytes=(\d*)-(\d*)/);
    if (!match) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.end();
      return;
    }
    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = match[2] ? parseInt(match[2], 10) : totalSize - 1;
    const clampedEnd = Math.min(end, totalSize - 1);
    if (start >= totalSize || start > clampedEnd) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.end();
      return;
    }
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${start}-${clampedEnd}/${totalSize}`);
    res.setHeader('Content-Length', clampedEnd - start + 1);
    fs.createReadStream(filePath, { start, end: clampedEnd }).pipe(res);
  } else {
    res.statusCode = 200;
    res.setHeader('Content-Length', totalSize);
    fs.createReadStream(filePath).pipe(res);
  }
}

function buildAtempoChain(speed) {
  const filters = [];
  let remaining = Math.max(0.25, Math.min(4, speed));
  while (remaining > 2.0) {
    filters.push('atempo=2.0');
    remaining /= 2.0;
  }
  while (remaining < 0.5) {
    filters.push('atempo=0.5');
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1.0) > 0.001) {
    filters.push(`atempo=${remaining.toFixed(4)}`);
  }
  return filters;
}

/** Clamps ranges from the renderer to the clip and drops anything invalid */
function cleanRanges(raw, duration) {
  const max = duration > 0 ? duration : Infinity;
  return (Array.isArray(raw) ? raw : [])
    .map((r) => ({ start: clamp(Number(r?.start), 0, max), end: clamp(Number(r?.end), 0, max) }))
    .filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end - r.start > 0.001)
    .sort((a, b) => a.start - b.start);
}

function runExport(inputPath, probe, options, outputPath, onProgress) {
  const format = options.format === 'gif' ? 'gif' : 'mp4';
  if (path.resolve(outputPath).toLowerCase() === path.resolve(inputPath).toLowerCase()) {
    throw new Error('Pick a different file name, this one would replace the original video');
  }
  const segments = cleanRanges(options.segments, probe.duration);
  if (segments.length === 0) {
    throw new Error('Nothing left to export');
  }
  // Times inside the filter graph are relative to the start of the first kept part
  const offset = segments[0].start;
  const keptDuration = segments.reduce((sum, r) => sum + r.end - r.start, 0);
  const speed = clamp(Number(options.speed) || 1, 0.25, 4);
  const expectedOutSec = keptDuration / speed;

  const srcW = Math.max(2, Math.round(Number(options.sourceWidth) || probe.width || 1280));
  const srcH = Math.max(2, Math.round(Number(options.sourceHeight) || probe.height || 720));
  const rotate =
    options.rotate === 90 || options.rotate === 180 || options.rotate === 270
      ? options.rotate
      : 0;
  const flipH = Boolean(options.flipH);
  const flipV = Boolean(options.flipV);

  const ow = rotate === 90 || rotate === 270 ? srcH : srcW;
  const oh = rotate === 90 || rotate === 270 ? srcW : srcH;

  const cropX = clamp(Number(options.crop?.x ?? 0), 0, 0.99);
  const cropY = clamp(Number(options.crop?.y ?? 0), 0, 0.99);
  const cropW = clamp(Number(options.crop?.w ?? 1), 0.02, 1 - cropX);
  const cropH = clamp(Number(options.crop?.h ?? 1), 0.02, 1 - cropY);
  const zoom = clamp(Number(options.zoom) || 1, 1, 4);
  const panX = clamp(Number(options.panX) || 0, -1, 1);
  const panY = clamp(Number(options.panY) || 0, -1, 1);

  const vFilters = [];

  if (rotate === 90) vFilters.push('transpose=1');
  else if (rotate === 180) vFilters.push('hflip', 'vflip');
  else if (rotate === 270) vFilters.push('transpose=2');
  if (flipH) vFilters.push('hflip');
  if (flipV) vFilters.push('vflip');

  const cw = cropW * ow;
  const ch = cropH * oh;
  const cx = cropX * ow;
  const cy = cropY * oh;

  const outW = Math.max(2, Math.round(cw / 2) * 2);
  const outH = Math.max(2, Math.round(ch / 2) * 2);

  if (zoom > 1.001) {
    const zw = cw / zoom;
    const zh = ch / zoom;
    const maxDx = (cw - zw) / 2;
    const maxDy = (ch - zh) / 2;
    const rw = Math.max(2, Math.min(ow, Math.round(zw)));
    const rh = Math.max(2, Math.min(oh, Math.round(zh)));
    const sx = Math.max(0, Math.min(ow - rw, Math.round(cx + maxDx - panX * maxDx)));
    const sy = Math.max(0, Math.min(oh - rh, Math.round(cy + maxDy - panY * maxDy)));
    vFilters.push(`crop=${rw}:${rh}:${sx}:${sy}`);
    vFilters.push(`scale=${outW}:${outH}:flags=lanczos`);
  } else if (cropX > 0.0005 || cropY > 0.0005 || cropW < 0.9995 || cropH < 0.9995) {
    const rw = Math.max(2, Math.min(ow, outW));
    const rh = Math.max(2, Math.min(oh, outH));
    const sx = Math.max(0, Math.min(ow - rw, Math.round(cx)));
    const sy = Math.max(0, Math.min(oh - rh, Math.round(cy)));
    vFilters.push(`crop=${rw}:${rh}:${sx}:${sy}`);
  } else if (ow % 2 !== 0 || oh % 2 !== 0) {
    vFilters.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');
  }

  if (Math.abs(speed - 1) > 0.001) {
    vFilters.push(`setpts=PTS/${speed.toFixed(5)}`);
  }

  const withAudio = format === 'mp4' && probe.hasAudio && !options.muted;
  const n = segments.length;
  const rel = (time) => (time - offset).toFixed(4);
  const graph = [`[0:v:0]split=${n}${segments.map((_, i) => `[vs${i}]`).join('')}`];
  if (withAudio) {
    const mutes = cleanRanges(options.mutes, probe.duration);
    const silence =
      mutes.length > 0
        ? `volume=0:enable='${mutes.map((r) => `between(t,${rel(r.start)},${rel(r.end)})`).join('+')}',`
        : '';
    graph.push(`[0:a:0]${silence}asplit=${n}${segments.map((_, i) => `[as${i}]`).join('')}`);
  }
  segments.forEach((r, i) => {
    const range = `start=${rel(r.start)}:end=${rel(r.end)}`;
    // Shift by the cut time, not STARTPTS, so audio and video keep their exact offset
    graph.push(`[vs${i}]trim=${range},setpts=PTS-${rel(r.start)}/TB[v${i}]`);
    if (withAudio) graph.push(`[as${i}]atrim=${range},asetpts=PTS-${rel(r.start)}/TB[a${i}]`);
  });
  graph.push(
    `${segments.map((_, i) => (withAudio ? `[v${i}][a${i}]` : `[v${i}]`)).join('')}` +
      `concat=n=${n}:v=1:a=${withAudio ? 1 : 0}[vc]${withAudio ? '[ac]' : ''}`,
  );

  const encodeArgs = [];
  if (format === 'gif') {
    const gifWidth = Math.min(720, outW);
    vFilters.push('fps=15');
    vFilters.push(`scale=${gifWidth}:-1:flags=lanczos`);
    graph.push(
      `[vc]${vFilters.join(',')},split[s0][s1]`,
      '[s0]palettegen=max_colors=192[p]',
      '[s1][p]paletteuse=dither=bayer:bayer_scale=3[v]',
    );
    encodeArgs.push('-loop', '0');
  } else {
    graph.push(`[vc]${vFilters.join(',') || 'null'}[v]`);
    const crfMap = { high: '18', balanced: '22', small: '28' };
    encodeArgs.push(
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      crfMap[options.quality] || '22',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
    );
    if (withAudio) {
      const volume = clamp(Number(options.volume ?? 1), 0, 2);
      const aFilters = buildAtempoChain(speed);
      if (Math.abs(volume - 1) > 0.01) {
        aFilters.push(`volume=${volume.toFixed(3)}`);
      }
      graph.push(`[ac]${aFilters.join(',') || 'anull'}[a]`);
      encodeArgs.push('-map', '[a]', '-c:a', 'aac', '-b:a', '192k');
    }
  }

  const ext = path.extname(outputPath);
  // Render beside the target, so a canceled or failed export never damages an existing file
  const partPath = `${outputPath.slice(0, outputPath.length - ext.length)}.part.${format}`;
  const args = [
    '-y',
    '-ss',
    offset.toFixed(4),
    '-t',
    rel(segments[n - 1].end),
    '-i',
    inputPath,
    '-filter_complex',
    graph.join(';'),
    '-map',
    '[v]',
    ...encodeArgs,
  ];

  args.push('-progress', 'pipe:1', '-nostats', partPath);

  const child = spawn('ffmpeg', args);
  let stderr = '';
  let stdoutBuf = '';
  let lastPct = 0;

  const promise = new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || '';
      for (const line of lines) {
        if (line.startsWith('out_time_us=')) {
          const us = parseInt(line.slice('out_time_us='.length), 10);
          if (Number.isFinite(us) && us >= 0 && expectedOutSec > 0) {
            const pct = clamp(us / (expectedOutSec * 1_000_000), 0, 0.99);
            if (pct > lastPct) {
              lastPct = pct;
              if (onProgress) onProgress(pct);
            }
          }
        } else if (line === 'progress=end') {
          lastPct = 1;
          if (onProgress) onProgress(1);
        }
      }
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 8000) stderr = stderr.slice(-4000);
    });

    child.on('error', reject);

    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(partPath)) {
        try {
          fs.renameSync(partPath, outputPath);
        } catch (err) {
          fs.rmSync(partPath, { force: true });
          reject(new Error(`Could not save the file, it may be open in another app (${err.code})`));
          return;
        }
        if (onProgress) onProgress(1);
        resolve({
          outputPath,
          outputSize: fs.statSync(outputPath).size,
          filename: path.basename(outputPath),
        });
      } else {
        fs.rmSync(partPath, { force: true });
        const msg =
          stderr.trim().split('\n').slice(-4).join(' | ') || `ffmpeg exited with code ${code}`;
        reject(new Error(msg));
      }
    });
  });

  return { child, promise };
}

module.exports = {
  checkFfmpegHealth,
  probeMedia,
  ensureSampleClip,
  streamFileWithRanges,
  runExport,
  sanitizeBaseName,
  guessMimeType,
};
