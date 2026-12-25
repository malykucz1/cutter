const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {
  checkFfmpegHealth,
  probeMedia,
  ensureSampleClip,
  streamFileWithRanges,
  runExport,
  sanitizeBaseName,
  guessMimeType,
} = require('./ffmpegCore.cjs');

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.avi']);

const sessionToken = crypto.randomBytes(24).toString('hex');
const registeredFiles = new Map();
const activeChildren = new Set();

let mainWindow = null;
let mediaServer = null;
let mediaPort = 0;

function startMediaServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const parsed = new URL(req.url || '/', 'http://127.0.0.1');
        const match = parsed.pathname.match(/^\/media\/([a-f0-9]+)\/([a-f0-9]+)$/);
        if (!match || match[1] !== sessionToken) {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }
        const entry = registeredFiles.get(match[2]);
        if (!entry || !fs.existsSync(entry.filePath)) {
          res.statusCode = 404;
          res.end('Not found');
          return;
        }
        streamFileWithRanges(req, res, entry.filePath, guessMimeType(entry.filePath));
      } catch {
        res.statusCode = 500;
        res.end('Server error');
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      mediaServer = server;
      mediaPort = addr.port;
      resolve(mediaPort);
    });
  });
}

async function registerLocalFile(filePath, displayName) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('File not found on disk');
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    throw new Error('Path is not a file');
  }
  const probe = await probeMedia(filePath);
  const fileId = crypto.randomBytes(8).toString('hex');
  const originalName = displayName || path.basename(filePath);
  registeredFiles.set(fileId, {
    filePath,
    originalName,
    probe,
  });
  return {
    fileId,
    mediaUrl: `http://127.0.0.1:${mediaPort}/media/${sessionToken}/${fileId}`,
    meta: {
      name: originalName,
      size: probe.size || stat.size,
      duration: probe.duration,
      width: probe.width || 1280,
      height: probe.height || 720,
      fps: probe.fps || 30,
      hasAudio: probe.hasAudio,
    },
  };
}

function findInitialVideoArg() {
  const args = process.argv.slice(app.isPackaged ? 1 : 2);
  for (const arg of args) {
    if (!arg || arg.startsWith('-')) continue;
    const ext = path.extname(arg).toLowerCase();
    if (VIDEO_EXTS.has(ext) && fs.existsSync(arg)) {
      return path.resolve(arg);
    }
  }
  return null;
}

function createWindow() {
  const iconPath = path.join(__dirname, '../build/icon.png');
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#141415',
    show: false,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#19191b',
      symbolColor: '#a1a1a6',
      height: 55,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // Cuts and mutes are applied by a timer, keep it running while minimized
      backgroundThrottling: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Prevent accidental navigation when user drops a video outside the handler
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (url !== mainWindow?.webContents.getURL()) {
      e.preventDefault();
    }
  });

  const devUrl = process.env.CUTTER_DEV_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

function registerIpc() {
  ipcMain.handle('cutter:health', () => checkFfmpegHealth());

  ipcMain.handle('cutter:open-dialog', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Open video',
      properties: ['openFile'],
      filters: [
        { name: 'Video files', extensions: ['mp4', 'mov', 'webm', 'mkv', 'm4v', 'avi'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePaths?.[0]) return null;
    return registerLocalFile(result.filePaths[0]);
  });

  ipcMain.handle('cutter:register-path', async (_evt, filePath) => {
    if (typeof filePath !== 'string' || !filePath) {
      throw new Error('Invalid file path');
    }
    return registerLocalFile(filePath);
  });

  ipcMain.handle('cutter:load-sample', async () => {
    const samplePath = await ensureSampleClip();
    return registerLocalFile(samplePath, 'sample-clip.mp4');
  });

  ipcMain.handle('cutter:get-initial-file', async () => {
    const initialPath = findInitialVideoArg();
    if (!initialPath) return null;
    try {
      return await registerLocalFile(initialPath);
    } catch {
      return null;
    }
  });

  ipcMain.handle('cutter:save-dialog', async (_evt, { fileId, suggestedName, format }) => {
    const entry = fileId ? registeredFiles.get(fileId) : null;
    const ext = format === 'gif' ? 'gif' : 'mp4';
    const baseName = sanitizeBaseName(suggestedName || entry?.originalName || 'clip');
    const defaultDir = entry?.filePath ? path.dirname(entry.filePath) : app.getPath('videos');
    const defaultPath = path.join(defaultDir, `${baseName}-cut.${ext}`);

    const result = await dialog.showSaveDialog(mainWindow, {
      title: format === 'gif' ? 'Export GIF' : 'Export MP4',
      defaultPath,
      filters:
        format === 'gif'
          ? [{ name: 'Animated GIF', extensions: ['gif'] }]
          : [{ name: 'MP4 Video', extensions: ['mp4'] }],
    });
    if (result.canceled || !result.filePath) return null;
    return result.filePath;
  });

  ipcMain.handle('cutter:export', async (event, payload) => {
    const entry = registeredFiles.get(payload.fileId);
    if (!entry || !fs.existsSync(entry.filePath)) {
      throw new Error('Source video file is no longer available');
    }
    if (!payload.outputPath || typeof payload.outputPath !== 'string') {
      throw new Error('No output path specified');
    }

    const jobId = payload.jobId || crypto.randomBytes(6).toString('hex');
    const { child, promise } = runExport(
      entry.filePath,
      entry.probe,
      payload,
      payload.outputPath,
      (progress) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('cutter:export-progress', { jobId, progress });
        }
      },
    );

    activeChildren.add(child);
    try {
      return await promise;
    } finally {
      activeChildren.delete(child);
    }
  });

  ipcMain.handle('cutter:cancel-export', () => {
    for (const child of activeChildren) child.kill();
  });

  ipcMain.handle('cutter:show-in-folder', (_evt, filePath) => {
    if (typeof filePath === 'string' && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
    }
  });

  ipcMain.handle('cutter:open-file', (_evt, filePath) => {
    if (typeof filePath === 'string' && fs.existsSync(filePath)) {
      return shell.openPath(filePath);
    }
    return '';
  });
}

const singleLock = app.requestSingleInstanceLock();
if (!singleLock) {
  app.quit();
} else {
  app.on('second-instance', async (_evt, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      for (const arg of argv.slice(app.isPackaged ? 1 : 2)) {
        if (!arg || arg.startsWith('-')) continue;
        if (VIDEO_EXTS.has(path.extname(arg).toLowerCase()) && fs.existsSync(arg)) {
          try {
            const loaded = await registerLocalFile(path.resolve(arg));
            mainWindow.webContents.send('cutter:open-file-event', loaded);
          } catch {
            // ignore bad second-instance file
          }
          break;
        }
      }
    }
  });

  app.whenReady().then(async () => {
    await startMediaServer();
    registerIpc();
    createWindow();
  });

  app.on('before-quit', () => {
    for (const child of activeChildren) {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    if (mediaServer) {
      try {
        mediaServer.close();
      } catch {
        // ignore
      }
    }
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
