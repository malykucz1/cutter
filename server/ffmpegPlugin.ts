import type { Plugin, Connect } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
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
  child: ChildProcess;
}

interface ExportRequestBody {
  fileId: string;
  format: 'mp4' | 'gif';
  [option: string]: unknown;
}

interface FfmpegCore {
  checkFfmpegHealth(): Promise<{ ok: boolean; ffmpeg: boolean; version: string }>;
  probeMedia(filePath: string): Promise<ProbeInfo>;
  ensureSampleClip(): Promise<string>;
  sanitizeBaseName(raw: string): string;
  streamFileWithRanges(
    req: IncomingMessage,
    res: ServerResponse,
    filePath: string,
    contentType: string,
  ): void;
  runExport(
    inputPath: string,
    probe: ProbeInfo,
    options: ExportRequestBody,
    outputPath: string,
    onProgress: (progress: number) => void,
  ): { child: ChildProcess; promise: Promise<{ outputSize: number }> };
}

const {
  checkFfmpegHealth,
  probeMedia,
  ensureSampleClip,
  sanitizeBaseName,
  streamFileWithRanges,
  runExport,
} = createRequire(import.meta.url)('../electron/ffmpegCore.cjs') as FfmpegCore;

const TEMP_DIR = path.join(os.tmpdir(), 'cutter-sessions');
const uploads = new Map<string, UploadedFile>();
const jobs = new Map<string, ExportJob>();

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

function startExportJob(upload: UploadedFile, body: ExportRequestBody): ExportJob {
  ensureTempDir();
  const id = crypto.randomBytes(8).toString('hex');
  const ext = body.format === 'gif' ? 'gif' : 'mp4';
  const outputPath = path.join(TEMP_DIR, `export-${id}.${ext}`);
  const { child, promise } = runExport(upload.filePath, upload.probe, body, outputPath, (progress) => {
    job.progress = progress;
  });

  const job: ExportJob = {
    id,
    status: 'running',
    progress: 0,
    outputPath,
    filename: `${sanitizeBaseName(upload.originalName)}-cut.${ext}`,
    contentType: ext === 'gif' ? 'image/gif' : 'video/mp4',
    outputSize: 0,
    child,
  };
  jobs.set(id, job);

  promise.then(
    ({ outputSize }) => {
      job.outputSize = outputSize;
      job.status = 'done';
    },
    (err: Error) => {
      job.error = err.message;
      job.status = 'error';
    },
  );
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
        res.setHeader('Cache-Control', 'public, max-age=3600');
        streamFileWithRanges(req, res, samplePath, 'video/mp4');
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

      const cancelMatch = pathname.match(/^\/api\/export\/([a-f0-9]+)$/);
      if (method === 'DELETE' && cancelMatch) {
        jobs.get(cancelMatch[1])?.child.kill();
        sendJson(res, 200, {});
        return;
      }

      const downloadMatch = pathname.match(/^\/api\/export\/([a-f0-9]+)\/download$/);
      if (method === 'GET' && downloadMatch) {
        const job = jobs.get(downloadMatch[1]);
        if (!job || job.status !== 'done' || !fs.existsSync(job.outputPath)) {
          sendJson(res, 404, { error: 'Export file not ready' });
          return;
        }
        res.setHeader('Content-Disposition', `attachment; filename="${job.filename}"`);
        streamFileWithRanges(req, res, job.outputPath, job.contentType);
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
