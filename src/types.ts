export interface CropRect {
  /** Normalized 0..1 coordinates on the oriented frame (after rotate/flip) */
  x: number;
  y: number;
  w: number;
  h: number;
}

export type AspectPreset = 'free' | '16:9' | '9:16' | '1:1' | '4:5' | '4:3';

export type Rotation = 0 | 90 | 180 | 270;

/** Seconds on the source video timeline */
export interface TimeRange {
  start: number;
  end: number;
}

export interface EditState {
  trimStart: number;
  trimEnd: number;
  cuts: TimeRange[];
  mutes: TimeRange[];
  crop: CropRect;
  aspectPreset: AspectPreset;
  zoom: number;
  panX: number; // -1..1
  panY: number; // -1..1
  rotate: Rotation;
  flipH: boolean;
  flipV: boolean;
  speed: number;
  muted: boolean;
  volume: number; // 0..2
}

export interface VideoMeta {
  name: string;
  size: number;
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
}

export type ExportFormat = 'mp4' | 'gif';
export type ExportQuality = 'high' | 'balanced' | 'small';

export interface ExportOptions {
  format: ExportFormat;
  quality: ExportQuality;
}

export interface HealthState {
  checked: boolean;
  ffmpeg: boolean;
  version: string;
}

export const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };

export function createInitialEdit(duration: number): EditState {
  return {
    trimStart: 0,
    trimEnd: Math.max(0.1, duration),
    cuts: [],
    mutes: [],
    crop: { ...FULL_CROP },
    aspectPreset: 'free',
    zoom: 1,
    panX: 0,
    panY: 0,
    rotate: 0,
    flipH: false,
    flipV: false,
    speed: 1,
    muted: false,
    volume: 1,
  };
}
