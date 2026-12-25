import type { AspectPreset, CropRect, EditState, Rotation } from '../types';

export const MIN_CROP_SIZE = 0.08;

export const ASPECT_RATIOS: Record<AspectPreset, number | null> = {
  free: null,
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '1:1': 1,
  '4:5': 4 / 5,
  '4:3': 4 / 3,
};

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function getOrientedSize(width: number, height: number, rotate: Rotation): { w: number; h: number } {
  const safeW = Math.max(2, width || 1280);
  const safeH = Math.max(2, height || 720);
  return rotate === 90 || rotate === 270 ? { w: safeH, h: safeW } : { w: safeW, h: safeH };
}

export function getOutputSize(
  sourceW: number,
  sourceH: number,
  edit: Pick<EditState, 'crop' | 'rotate'>,
): { w: number; h: number } {
  const oriented = getOrientedSize(sourceW, sourceH, edit.rotate);
  const w = Math.max(2, Math.round((edit.crop.w * oriented.w) / 2) * 2);
  const h = Math.max(2, Math.round((edit.crop.h * oriented.h) / 2) * 2);
  return { w, h };
}

export function isCropModified(crop: CropRect): boolean {
  return crop.x > 0.001 || crop.y > 0.001 || crop.w < 0.999 || crop.h < 0.999;
}

export function isTrimModified(trimStart: number, trimEnd: number, duration: number): boolean {
  if (duration <= 0) return false;
  return trimStart > 0.02 || Math.abs(duration - trimEnd) > 0.05;
}

export function isEditModified(edit: EditState, duration: number): boolean {
  return (
    isTrimModified(edit.trimStart, edit.trimEnd, duration) ||
    edit.cuts.length > 0 ||
    edit.mutes.length > 0 ||
    isCropModified(edit.crop) ||
    edit.zoom > 1.005 ||
    Math.abs(edit.panX) > 0.005 ||
    Math.abs(edit.panY) > 0.005 ||
    edit.rotate !== 0 ||
    edit.flipH ||
    edit.flipV ||
    Math.abs(edit.speed - 1) > 0.005 ||
    edit.muted ||
    Math.abs(edit.volume - 1) > 0.005
  );
}

/**
 * Fits a centered crop rectangle of the requested display aspect ratio
 * inside the oriented frame dimensions (ow x oh).
 */
export function fitCropToAspect(preset: AspectPreset, ow: number, oh: number): CropRect {
  const targetRatio = ASPECT_RATIOS[preset];
  if (!targetRatio) return { x: 0, y: 0, w: 1, h: 1 };

  const frameRatio = ow / oh;
  let w = 1;
  let h = 1;
  if (targetRatio > frameRatio) {
    // Wider than frame: full width, trim top/bottom
    w = 1;
    h = frameRatio / targetRatio;
  } else {
    // Taller than frame: full height, trim left/right
    h = 1;
    w = targetRatio / frameRatio;
  }
  w = clamp(w, MIN_CROP_SIZE, 1);
  h = clamp(h, MIN_CROP_SIZE, 1);
  return {
    x: (1 - w) / 2,
    y: (1 - h) / 2,
    w,
    h,
  };
}

export function moveCropRect(rect: CropRect, dx: number, dy: number): CropRect {
  const x = clamp(rect.x + dx, 0, 1 - rect.w);
  const y = clamp(rect.y + dy, 0, 1 - rect.h);
  return { x, y, w: rect.w, h: rect.h };
}

export type CropHandle = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

export function resizeCropRect(
  start: CropRect,
  handle: CropHandle,
  dx: number,
  dy: number,
  preset: AspectPreset,
  ow: number,
  oh: number,
): CropRect {
  const targetRatio = ASPECT_RATIOS[preset];

  let left = start.x;
  let top = start.y;
  let right = start.x + start.w;
  let bottom = start.y + start.h;

  if (handle.includes('w')) left = clamp(start.x + dx, 0, right - MIN_CROP_SIZE);
  if (handle.includes('e')) right = clamp(start.x + start.w + dx, left + MIN_CROP_SIZE, 1);
  if (handle.includes('n')) top = clamp(start.y + dy, 0, bottom - MIN_CROP_SIZE);
  if (handle.includes('s')) bottom = clamp(start.y + start.h + dy, top + MIN_CROP_SIZE, 1);

  if (!targetRatio) {
    return {
      x: left,
      y: top,
      w: right - left,
      h: bottom - top,
    };
  }

  // Convert normalized box to oriented pixel aspect space
  const k = targetRatio * (oh / ow); // normalized w / h required

  let w = right - left;
  let h = bottom - top;

  const isHorizontalEdge = handle === 'e' || handle === 'w';
  const isVerticalEdge = handle === 'n' || handle === 's';

  if (isHorizontalEdge) {
    h = w / k;
    const centerY = (top + bottom) / 2;
    if (h > 1) {
      h = 1;
      w = h * k;
    }
    if (h < MIN_CROP_SIZE) {
      h = MIN_CROP_SIZE;
      w = Math.min(1, h * k);
    }
    top = clamp(centerY - h / 2, 0, 1 - h);
    bottom = top + h;
    if (handle === 'w') {
      left = right - w;
      if (left < 0) {
        left = 0;
        w = right - left;
        h = w / k;
        top = clamp(centerY - h / 2, 0, 1 - h);
        bottom = top + h;
      }
    } else {
      right = left + w;
      if (right > 1) {
        right = 1;
        w = right - left;
        h = w / k;
        top = clamp(centerY - h / 2, 0, 1 - h);
        bottom = top + h;
      }
    }
  } else if (isVerticalEdge) {
    w = h * k;
    const centerX = (left + right) / 2;
    if (w > 1) {
      w = 1;
      h = w / k;
    }
    if (w < MIN_CROP_SIZE) {
      w = MIN_CROP_SIZE;
      h = Math.min(1, w / k);
    }
    left = clamp(centerX - w / 2, 0, 1 - w);
    right = left + w;
    if (handle === 'n') {
      top = bottom - h;
      if (top < 0) {
        top = 0;
        h = bottom - top;
        w = h * k;
        left = clamp(centerX - w / 2, 0, 1 - w);
        right = left + w;
      }
    } else {
      bottom = top + h;
      if (bottom > 1) {
        bottom = 1;
        h = bottom - top;
        w = h * k;
        left = clamp(centerX - w / 2, 0, 1 - w);
        right = left + w;
      }
    }
  } else {
    // Corner drag: anchor opposite corner
    const anchorX = handle.includes('w') ? start.x + start.w : start.x;
    const anchorY = handle.includes('n') ? start.y + start.h : start.y;

    const maxW = handle.includes('w') ? anchorX : 1 - anchorX;
    const maxH = handle.includes('n') ? anchorY : 1 - anchorY;

    // Fit desired box to target ratio inside available quadrant
    if (w / h > k) {
      h = w / k;
    } else {
      w = h * k;
    }

    if (w > maxW) {
      w = maxW;
      h = w / k;
    }
    if (h > maxH) {
      h = maxH;
      w = h * k;
    }
    if (w < MIN_CROP_SIZE) {
      w = Math.min(maxW, MIN_CROP_SIZE);
      h = w / k;
    }
    if (h < MIN_CROP_SIZE) {
      h = Math.min(maxH, MIN_CROP_SIZE);
      w = h * k;
    }

    left = handle.includes('w') ? anchorX - w : anchorX;
    top = handle.includes('n') ? anchorY - h : anchorY;
    right = left + w;
    bottom = top + h;
  }

  return {
    x: clamp(left, 0, 1 - 0.02),
    y: clamp(top, 0, 1 - 0.02),
    w: clamp(right - left, 0.02, 1),
    h: clamp(bottom - top, 0.02, 1),
  };
}

/**
 * Computes the CSS layout of the oriented <video> inside a display viewport
 * of width `viewW` and height `viewH` that renders the cropped+zoomed+panned region.
 * Matches server/ffmpegPlugin.ts math pixel-for-pixel.
 */
export function computeOrientedVideoPlacement(
  viewW: number,
  viewH: number,
  sourceW: number,
  sourceH: number,
  crop: CropRect,
  zoom: number,
  panX: number,
  panY: number,
): { left: number; top: number; width: number; height: number } {
  const safeZoom = Math.max(1, zoom);
  const fullW = viewW / crop.w;
  const fullH = viewH / crop.h;

  // Visible region inside the oriented frame (normalized)
  const visW = crop.w / safeZoom;
  const visH = crop.h / safeZoom;
  const maxDx = (crop.w - visW) / 2;
  const maxDy = (crop.h - visH) / 2;
  const visX = crop.x + maxDx - panX * maxDx;
  const visY = crop.y + maxDy - panY * maxDy;

  const orientedW = fullW * safeZoom;
  const orientedH = fullH * safeZoom;

  // Keep source proportions well-defined even if crop was rounded
  void sourceW;
  void sourceH;

  return {
    left: -visX * orientedW,
    top: -visY * orientedH,
    width: orientedW,
    height: orientedH,
  };
}
