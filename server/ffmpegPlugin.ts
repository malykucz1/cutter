import type { Plugin, Connect } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { spawn, execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

interface ProbeInfo {
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  codec: string;
  size: number;
}

interface UploadedFile {
  filePath: string;
  originalName: string;
  probe: ProbeInfo;
  createdAt: number;
}

interface ExportJob {
  id: string;
  status: 'running' | 'done' | 'error';
  progress: number;
  outputPath: string;
  filename: string;
  contentType: string;
  outputSize: number;
  error?: string;
}

interface ExportRequestBody {
  fileId: string;
  sourceWidth?: number;
  sourceHeight?: number;
  trimStart: number;
  trimEnd: number;
  crop: { x: number; y: number; w: number; h: number };
  zoom: number;
  panX: number;
  panY: number;
  rotate: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
  speed: number;
  muted: boolean;
  volume: number;
  format: 'mp4' | 'gif';
  quality: 'high' | 'balanced' | 'small';
}

const TEMP_DIR = path.join(os.tmpdir(), 'cutter-sessions');
const SAMPLE_PATH = path.join(os.tmpdir(), 'cutter-sample.mp4');
const uploads = new Map<string, UploadedFile>();
const jobs = new Map<string, ExportJob>();

let cachedHealth: { ok: boolean; ffmpeg: boolean; version: string } | null = null;
let sampleGenerationPromise: Promise<string> | null = null;

function ensureTempDir() {
  if (!fs.existsSync(TEMP_DIR)) {
    fs.mkdirSync(TEMP_DIR, { recursive: true });
  }
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 2 * 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as T);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sanitizeBaseName(raw: string): string {
  const base = path.parse(raw || 'clip').name;
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'clip';
}

function checkFfmpegHealth(): Promise<{ ok: boolean; ffmpeg: boolean; version: string }> {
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

function parseFrameRate(raw?: string): number {
  if (!raw) return 30;
  const parts = raw.split('/').map(Number);
  if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
    const val = parts[0] / parts[1];
    return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : 30;
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 30;
}

function probeMedia(filePath: string): Promise<ProbeInfo> {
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
          const data = JSON.parse(stdout) as {
            streams?: Array<{
              codec_type?: string;
              codec_name?: string;
              width?: number;
              height?: number;
              r_frame_rate?: string;
              avg_frame_rate?: string;
              tags?: { rotate?: string };
              side_data_list?: Array<{ rotation?: number }>;
            }>;
            format?: { duration?: string; size?: string };
          };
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

function ensureSampleClip(): Promise<string> {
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

function streamFileWithRanges(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string,
  contentType: string,
  extraHeaders?: Record<string, string>,
) {
  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const range = req.headers.range;

  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  res.setHeader('Content-Type', contentType);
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

function buildAtempoChain(speed: number): string[] {
  const filters: string[] = [];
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

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function startExportJob(upload: UploadedFile, body: ExportRequestBody): ExportJob {
  ensureTempDir();
  const jobId = crypto.randomBytes(8).toString('hex');
  const format = body.format === 'gif' ? 'gif' : 'mp4';
  const ext = format === 'gif' ? 'gif' : 'mp4';
  const baseName = sanitizeBaseName(upload.originalName);
  const filename = `${baseName}-cut.${ext}`;
  const outputPath = path.join(TEMP_DIR, `export-${jobId}.${ext}`);

  const job: ExportJob = {
    id: jobId,
    status: 'running',
    progress: 0,
    outputPath,
    filename,
    contentType: format === 'gif' ? 'image/gif' : 'video/mp4',
    outputSize: 0,
  };
  jobs.set(jobId, job);

  const probeDuration = upload.probe.duration || 1;
  const trimStart = clamp(Number(body.trimStart) || 0, 0, Math.max(0, probeDuration - 0.05));
  const rawEnd = Number(body.trimEnd);
  const trimEnd = clamp(
    Number.isFinite(rawEnd) && rawEnd > trimStart ? rawEnd : probeDuration,
    trimStart + 0.05,
    probeDuration > 0 ? probeDuration : trimStart + 3600,
  );
  const trimDuration = Math.max(0.05, trimEnd - trimStart);
  const speed = clamp(Number(body.speed) || 1, 0.25, 4);
  const expectedOutSec = trimDuration / speed;

  const srcW = Math.max(2, Math.round(Number(body.sourceWidth) || upload.probe.width || 1280));
  const srcH = Math.max(2, Math.round(Number(body.sourceHeight) || upload.probe.height || 720));
  const rotate = body.rotate === 90 || body.rotate === 180 || body.rotate === 270 ? body.rotate : 0;
  const flipH = Boolean(body.flipH);
  const flipV = Boolean(body.flipV);

  const ow = rotate === 90 || rotate === 270 ? srcH : srcW;
  const oh = rotate === 90 || rotate === 270 ? srcW : srcH;

  const cropX = clamp(Number(body.crop?.x ?? 0), 0, 0.99);
  const cropY = clamp(Number(body.crop?.y ?? 0), 0, 0.99);
  const cropW = clamp(Number(body.crop?.w ?? 1), 0.02, 1 - cropX);
  const cropH = clamp(Number(body.crop?.h ?? 1), 0.02, 1 - cropY);
  const zoom = clamp(Number(body.zoom) || 1, 1, 4);
  const panX = clamp(Number(body.panX) || 0, -1, 1);
  const panY = clamp(Number(body.panY) || 0, -1, 1);

  const vFilters: string[] = [];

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

  const args: string[] = [
    '-y',
    '-ss',
    trimStart.toFixed(4),
    '-t',
    trimDuration.toFixed(4),
    '-i',
    upload.filePath,
  ];

  if (format === 'gif') {
    const gifWidth = Math.min(720, outW);
    vFilters.push(`fps=15`);
    vFilters.push(`scale=${gifWidth}:-1:flags=lanczos`);
    const chain = `${vFilters.join(',')},split[s0][s1];[s0]palettegen=max_colors=192[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3`;
    args.push('-vf', chain, '-an', '-loop', '0');
  } else {
    if (vFilters.length > 0) {
      args.push('-vf', vFilters.join(','));
    }
    const crfMap: Record<string, string> = {
      high: '18',
      balanced: '22',
      small: '28',
    };
    const crf = crfMap[body.quality] || '22';
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      crf,
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
    );

    const muted = Boolean(body.muted);
    const volume = clamp(Number(body.volume ?? 1), 0, 2);
    if (upload.probe.hasAudio && !muted) {
      const aFilters: string[] = buildAtempoChain(speed);
      if (Math.abs(volume - 1) > 0.01) {
        aFilters.push(`volume=${volume.toFixed(3)}`);
      }
      if (aFilters.length > 0) {
        args.push('-af', aFilters.join(','));
      }
      args.push('-c:a', 'aac', '-b:a', '192k');
    } else {
      args.push('-an');
    }
  }

  args.push('-progress', 'pipe:1', '-nostats', outputPath);

  const proc = spawn('ffmpeg', args);
  let stderr = '';
  let stdoutBuf = '';

  proc.stdout.on('data', (chunk: Buffer) => {
    stdoutBuf += chunk.toString('utf8');
    const lines = stdoutBuf.split(/\r?\n/);
    stdoutBuf = lines.pop() || '';
    for (const line of lines) {
      if (line.startsWith('out_time_us=')) {
        const us = parseInt(line.slice('out_time_us='.length), 10);
        if (Number.isFinite(us) && us >= 0 && expectedOutSec > 0) {
          const pct = clamp(us / (expectedOutSec * 1_000_000), 0, 0.99);
          job.progress = Math.max(job.progress, pct);
        }
      } else if (line === 'progress=end') {
        job.progress = 1;
      }
    }
  });

  proc.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
    if (stderr.length > 8000) stderr = stderr.slice(-4000);
  });

  proc.on('error', (err) => {
    job.status = 'error';
    job.error = err.message;
  });

  proc.on('close', (code) => {
    if (code === 0 && fs.existsSync(outputPath)) {
      job.status = 'done';
      job.progress = 1;
      job.outputSize = fs.statSync(outputPath).size;
    } else {
      job.status = 'error';
      job.error = stderr.trim().split('\n').slice(-4).join(' | ') || `ffmpeg exited with code ${code}`;
    }
  });

  return job;
}

function createApiMiddleware(): Connect.NextHandleFunction {
  return async (req, res, next) => {
    const rawUrl = req.url || '';
    if (!rawUrl.startsWith('/api/')) {
      next();
      return;
    }

    const url = new URL(rawUrl, 'http://localhost');
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    try {
      if (method === 'GET' && pathname === '/api/health') {
        const health = await checkFfmpegHealth();
        sendJson(res, 200, health);
        return;
      }

      if (method === 'GET' && pathname === '/api/sample') {
        const samplePath = await ensureSampleClip();
        streamFileWithRanges(req, res, samplePath, 'video/mp4', {
          'X-Sample-Name': 'sample-clip.mp4',
          'Cache-Control': 'public, max-age=3600',
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/upload') {
        ensureTempDir();
        const fileId = crypto.randomBytes(8).toString('hex');
        const originalNameHeader = req.headers['x-file-name'];
        const originalName =
          typeof originalNameHeader === 'string'
            ? decodeURIComponent(originalNameHeader)
            : 'clip.mp4';
        const ext = path.extname(originalName).replace(/[^a-zA-Z0-9.]/g, '') || '.mp4';
        const filePath = path.join(TEMP_DIR, `upload-${fileId}${ext}`);
        const writeStream = fs.createWriteStream(filePath);

        await new Promise<void>((resolve, reject) => {
          req.pipe(writeStream);
          writeStream.on('finish', resolve);
          writeStream.on('error', reject);
          req.on('error', reject);
        });

        const stat = fs.statSync(filePath);
        if (stat.size === 0) {
          fs.unlinkSync(filePath);
          sendJson(res, 400, { error: 'Empty upload received' });
          return;
        }

        const probe = await probeMedia(filePath);
        uploads.set(fileId, {
          filePath,
          originalName,
          probe,
          createdAt: Date.now(),
        });

        sendJson(res, 200, { fileId, probe });
        return;
      }

      if (method === 'POST' && pathname === '/api/export') {
        const body = await readJsonBody<ExportRequestBody>(req);
        const upload = uploads.get(body.fileId);
        if (!upload || !fs.existsSync(upload.filePath)) {
          sendJson(res, 404, { error: 'Uploaded clip not found. Please try exporting again' });
          return;
        }
        const job = startExportJob(upload, body);
        sendJson(res, 200, { jobId: job.id });
        return;
      }

      const statusMatch = pathname.match(/^\/api\/export\/([a-f0-9]+)\/status$/);
      if (method === 'GET' && statusMatch) {
        const job = jobs.get(statusMatch[1]);
        if (!job) {
          sendJson(res, 404, { error: 'Export job not found' });
          return;
        }
        sendJson(res, 200, {
          status: job.status,
          progress: job.progress,
          outputSize: job.outputSize,
          filename: job.filename,
          error: job.error,
        });
        return;
      }

      const downloadMatch = pathname.match(/^\/api\/export\/([a-f0-9]+)\/download$/);
      if (method === 'GET' && downloadMatch) {
        const job = jobs.get(downloadMatch[1]);
        if (!job || job.status !== 'done' || !fs.existsSync(job.outputPath)) {
          sendJson(res, 404, { error: 'Export file not ready' });
          return;
        }
        streamFileWithRanges(req, res, job.outputPath, job.contentType, {
          'Content-Disposition': `attachment; filename="${job.filename}"`,
        });
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Internal server error';
      sendJson(res, 500, { error: message });
    }
  };
}

export function ffmpegPlugin(): Plugin {
  const middleware = createApiMiddleware();
  return {
    name: 'cutter-ffmpeg-api',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
