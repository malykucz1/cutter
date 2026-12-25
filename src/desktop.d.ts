import type { TimeRange, VideoMeta, CropRect, Rotation, ExportFormat, ExportQuality } from './types';

export interface DesktopLoadedFile {
  fileId: string;
  mediaUrl: string;
  meta: VideoMeta;
}

export interface DesktopExportPayload {
  fileId: string;
  outputPath: string;
  sourceWidth: number;
  sourceHeight: number;
  segments: TimeRange[];
  mutes: TimeRange[];
  crop: CropRect;
  zoom: number;
  panX: number;
  panY: number;
  rotate: Rotation;
  flipH: boolean;
  flipV: boolean;
  speed: number;
  muted: boolean;
  volume: number;
  format: ExportFormat;
  quality: ExportQuality;
}

export interface CutterDesktopAPI {
  isDesktop: true;
  getPathForFile: (file: File) => string;
  checkHealth: () => Promise<{ ok: boolean; ffmpeg: boolean; version: string }>;
  openFileDialog: () => Promise<DesktopLoadedFile | null>;
  registerFilePath: (filePath: string) => Promise<DesktopLoadedFile>;
  loadSampleClip: () => Promise<DesktopLoadedFile>;
  getInitialFile: () => Promise<DesktopLoadedFile | null>;
  chooseSavePath: (payload: {
    fileId?: string;
    suggestedName: string;
    format: ExportFormat;
  }) => Promise<string | null>;
  runExport: (
    payload: DesktopExportPayload,
  ) => Promise<{ outputPath: string; outputSize: number; filename: string }>;
  cancelExport: () => Promise<void>;
  onExportProgress: (callback: (data: { jobId: string; progress: number }) => void) => () => void;
  onOpenFileEvent: (callback: (data: DesktopLoadedFile) => void) => () => void;
  showInFolder: (filePath: string) => Promise<void>;
  openFile: (filePath: string) => Promise<string>;
}

declare global {
  interface Window {
    cutterDesktop?: CutterDesktopAPI;
  }
}

export {};
