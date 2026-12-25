import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Crop, Check, RotateCcw } from 'lucide-react';
import type { CropRect, EditState, VideoMeta } from '../types';
import {
  clamp,
  computeOrientedVideoPlacement,
  getOrientedSize,
  getOutputSize,
  moveCropRect,
  resizeCropRect,
  type CropHandle,
} from '../utils/geometry';

interface VideoStageProps {
  videoRef: React.RefObject<HTMLVideoElement>;
  src: string;
  meta: VideoMeta;
  edit: EditState;
  cropMode: boolean;
  showingOriginal: boolean;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onToggleCropMode: (active: boolean) => void;
  onBeginPreview: () => void;
  onPreviewEdit: (updater: (prev: EditState) => EditState) => void;
  onEndPreview: () => void;
  onResetZoom: () => void;
  onVideoLoaded: (metaPatch: Partial<VideoMeta>) => void;
}

const HANDLE_CURSORS: Record<CropHandle, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
};

export function VideoStage({
  videoRef,
  src,
  meta,
  edit,
  cropMode,
  showingOriginal,
  isPlaying,
  onTogglePlay,
  onToggleCropMode,
  onBeginPreview,
  onPreviewEdit,
  onEndPreview,
  onResetZoom,
  onVideoLoaded,
}: VideoStageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ w: 960, h: 540 });
  const [isDraggingCrop, setIsDraggingCrop] = useState(false);
  const [isPanning, setIsPanning] = useState(false);

  const dragRef = useRef<{
    kind: 'move' | 'resize' | 'pan';
    handle?: CropHandle;
    startX: number;
    startY: number;
    startCrop: CropRect;
    startPanX: number;
    startPanY: number;
    moved: boolean;
  } | null>(null);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setStageSize({
        w: Math.max(120, rect.width - 48),
        h: Math.max(120, rect.height - 80),
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const effectiveRotate = showingOriginal ? 0 : edit.rotate;
  const effectiveFlipH = showingOriginal ? false : edit.flipH;
  const effectiveFlipV = showingOriginal ? false : edit.flipV;
  const effectiveCrop: CropRect =
    showingOriginal || cropMode ? { x: 0, y: 0, w: 1, h: 1 } : edit.crop;
  const effectiveZoom = showingOriginal || cropMode ? 1 : edit.zoom;
  const effectivePanX = showingOriginal || cropMode ? 0 : edit.panX;
  const effectivePanY = showingOriginal || cropMode ? 0 : edit.panY;

  const oriented = getOrientedSize(meta.width, meta.height, effectiveRotate);
  const outputSize = getOutputSize(meta.width, meta.height, edit);

  // Target viewport aspect ratio matches the visible frame
  const targetW = oriented.w * effectiveCrop.w;
  const targetH = oriented.h * effectiveCrop.h;
  const targetAspect = targetW / targetH;
  const stageAspect = stageSize.w / stageSize.h;

  let viewW = stageSize.w;
  let viewH = stageSize.h;
  if (targetAspect > stageAspect) {
    viewH = viewW / targetAspect;
  } else {
    viewW = viewH * targetAspect;
  }
  viewW = Math.max(80, Math.round(viewW));
  viewH = Math.max(80, Math.round(viewH));

  const placement = computeOrientedVideoPlacement(
    viewW,
    viewH,
    meta.width,
    meta.height,
    effectiveCrop,
    effectiveZoom,
    effectivePanX,
    effectivePanY,
  );

  // Inside the oriented placement box, position & transform the raw unrotated video
  const isQuarterTurn = effectiveRotate === 90 || effectiveRotate === 270;
  const rawBoxW = isQuarterTurn ? placement.height : placement.width;
  const rawBoxH = isQuarterTurn ? placement.width : placement.height;

  const transformParts: string[] = [];
  if (effectiveFlipH) transformParts.push('scaleX(-1)');
  if (effectiveFlipV) transformParts.push('scaleY(-1)');
  if (effectiveRotate !== 0) transformParts.push(`rotate(${effectiveRotate}deg)`);
  const videoTransform = transformParts.length > 0 ? transformParts.join(' ') : undefined;

  // Handle wheel zoom directly on viewport in Preview mode
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (cropMode || showingOriginal) return;
      e.preventDefault();
      const delta = -e.deltaY * 0.0018;
      onBeginPreview();
      onPreviewEdit((prev) => {
        const nextZoom = clamp(Math.round((prev.zoom + delta) * 100) / 100, 1, 4);
        if (nextZoom <= 1.005) {
          return { ...prev, zoom: 1, panX: 0, panY: 0 };
        }
        return { ...prev, zoom: nextZoom };
      });
      // Debounced end preview handled softly below via window timer
      window.clearTimeout((onWheel as unknown as { t?: number }).t);
      (onWheel as unknown as { t?: number }).t = window.setTimeout(() => {
        onEndPreview();
      }, 220);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [cropMode, showingOriginal, onBeginPreview, onPreviewEdit, onEndPreview]);

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (cropMode || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const canPan = !showingOriginal && edit.zoom > 1.005;
    dragRef.current = {
      kind: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      startCrop: edit.crop,
      startPanX: edit.panX,
      startPanY: edit.panY,
      moved: false,
    };
    if (canPan) {
      setIsPanning(true);
      onBeginPreview();
    }
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      drag.moved = true;
    }

    if (drag.kind === 'pan' && !showingOriginal && edit.zoom > 1.005 && drag.moved) {
      const maxShiftX = (viewW * (edit.zoom - 1)) / 2;
      const maxShiftY = (viewH * (edit.zoom - 1)) / 2;
      const nextPanX = maxShiftX > 1 ? clamp(drag.startPanX + dx / maxShiftX, -1, 1) : 0;
      const nextPanY = maxShiftY > 1 ? clamp(drag.startPanY + dy / maxShiftY, -1, 1) : 0;
      onPreviewEdit((prev) => ({
        ...prev,
        panX: Math.round(nextPanX * 1000) / 1000,
        panY: Math.round(nextPanY * 1000) / 1000,
      }));
      return;
    }

    if (drag.kind === 'move') {
      const ndx = dx / viewW;
      const ndy = dy / viewH;
      const nextCrop = moveCropRect(drag.startCrop, ndx, ndy);
      onPreviewEdit((prev) => ({ ...prev, crop: nextCrop }));
      return;
    }

    if (drag.kind === 'resize' && drag.handle) {
      const ndx = dx / viewW;
      const ndy = dy / viewH;
      const nextCrop = resizeCropRect(
        drag.startCrop,
        drag.handle,
        ndx,
        ndy,
        edit.aspectPreset,
        oriented.w,
        oriented.h,
      );
      onPreviewEdit((prev) => ({ ...prev, crop: nextCrop }));
    }
  };

  const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (drag.kind === 'pan') {
      setIsPanning(false);
      if (drag.moved && edit.zoom > 1.005) {
        onEndPreview();
      } else if (!drag.moved && !cropMode) {
        onTogglePlay();
      }
    } else {
      setIsDraggingCrop(false);
      onEndPreview();
    }
  };

  const startCropDrag = (kind: 'move' | 'resize', handle?: CropHandle) => (e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const viewport = e.currentTarget.closest('[data-viewport="true"]') as HTMLDivElement | null;
    if (viewport) viewport.setPointerCapture(e.pointerId);
    dragRef.current = {
      kind,
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: edit.crop,
      startPanX: edit.panX,
      startPanY: edit.panY,
      moved: false,
    };
    setIsDraggingCrop(true);
    onBeginPreview();
  };

  const cropBoxStyle: React.CSSProperties = {
    left: `${edit.crop.x * 100}%`,
    top: `${edit.crop.y * 100}%`,
    width: `${edit.crop.w * 100}%`,
    height: `${edit.crop.h * 100}%`,
  };

  const handles: Array<{ id: CropHandle; className: string }> = [
    { id: 'nw', className: '-top-1.5 -left-1.5 w-3.5 h-3.5' },
    { id: 'ne', className: '-top-1.5 -right-1.5 w-3.5 h-3.5' },
    { id: 'sw', className: '-bottom-1.5 -left-1.5 w-3.5 h-3.5' },
    { id: 'se', className: '-bottom-1.5 -right-1.5 w-3.5 h-3.5' },
    { id: 'n', className: '-top-1.5 left-1/2 -translate-x-1/2 w-8 h-3' },
    { id: 's', className: '-bottom-1.5 left-1/2 -translate-x-1/2 w-8 h-3' },
    { id: 'w', className: 'top-1/2 -left-1.5 -translate-y-1/2 w-3 h-8' },
    { id: 'e', className: 'top-1/2 -right-1.5 -translate-y-1/2 w-3 h-8' },
  ];

  const isZoomed = !showingOriginal && edit.zoom > 1.005;

  return (
    <section
      ref={containerRef}
      className="relative flex-1 min-w-0 min-h-0 bg-[#0f0f10] flex items-center justify-center pb-10 pt-4 px-6 overflow-hidden select-none"
    >
      {/* Active video viewport */}
      <div
        data-viewport="true"
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerUp}
        style={{ width: viewW, height: viewH }}
        className={`relative overflow-hidden bg-black rounded-[4px] border border-white/[0.08] ${
          cropMode
            ? 'cursor-default'
            : isZoomed
              ? isPanning
                ? 'cursor-grabbing'
                : 'cursor-grab'
              : 'cursor-pointer'
        }`}
      >
        {/* Oriented frame wrapper */}
        <div
          style={{
            position: 'absolute',
            left: placement.left,
            top: placement.top,
            width: placement.width,
            height: placement.height,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <video
            ref={videoRef}
            src={src}
            playsInline
            preload="auto"
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              onVideoLoaded({
                duration: v.duration || meta.duration,
                width: v.videoWidth || meta.width,
                height: v.videoHeight || meta.height,
              });
            }}
            style={{
              width: rawBoxW,
              height: rawBoxH,
              maxWidth: 'none',
              maxHeight: 'none',
              transform: videoTransform,
              transformOrigin: 'center center',
              pointerEvents: 'none',
              display: 'block',
            }}
          />
        </div>

        {/* Crop Mode Overlay */}
        {cropMode && !showingOriginal && (
          <div className="absolute inset-0">
            {/* Dimmed outer mask via box-shadow on the crop rect */}
            <div
              style={{
                ...cropBoxStyle,
                boxShadow: '0 0 0 9999px rgba(15, 15, 16, 0.68)',
              }}
              onPointerDown={startCropDrag('move')}
              className="absolute border border-[#e85d3f] cursor-move"
            >
              {/* Rule-of-thirds hairlines */}
              <div
                className={`pointer-events-none absolute inset-0 transition-opacity duration-150 ease-cutter ${
                  isDraggingCrop ? 'opacity-100' : 'opacity-40'
                }`}
              >
                <span className="absolute left-1/3 top-0 bottom-0 w-px bg-white/35" />
                <span className="absolute left-2/3 top-0 bottom-0 w-px bg-white/35" />
                <span className="absolute top-1/3 left-0 right-0 h-px bg-white/35" />
                <span className="absolute top-2/3 left-0 right-0 h-px bg-white/35" />
              </div>

              {/* Optical corner L-brackets */}
              <span className="pointer-events-none absolute -top-px -left-px h-4 w-4 border-t-2 border-l-2 border-[#ededed]" />
              <span className="pointer-events-none absolute -top-px -right-px h-4 w-4 border-t-2 border-r-2 border-[#ededed]" />
              <span className="pointer-events-none absolute -bottom-px -left-px h-4 w-4 border-b-2 border-l-2 border-[#ededed]" />
              <span className="pointer-events-none absolute -bottom-px -right-px h-4 w-4 border-b-2 border-r-2 border-[#ededed]" />

              {/* 8 Resize handles */}
              {handles.map((h) => (
                <div
                  key={h.id}
                  onPointerDown={startCropDrag('resize', h.id)}
                  style={{ cursor: HANDLE_CURSORS[h.id] }}
                  className={`absolute ${h.className} flex items-center justify-center`}
                >
                  {(h.id === 'n' || h.id === 's') && (
                    <span className="h-[3px] w-5 rounded-full bg-[#ededed]" />
                  )}
                  {(h.id === 'e' || h.id === 'w') && (
                    <span className="w-[3px] h-5 rounded-full bg-[#ededed]" />
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Quiet status chip when paused with original compare */}
        {showingOriginal && (
          <div className="pointer-events-none absolute top-3 left-3 px-2 py-1 rounded-[6px] bg-[#0f0f10]/85 border border-white/[0.12] font-mono text-[11px] text-[#ededed]">
            Original frame
          </div>
        )}
      </div>

      {/* Bottom-left stage HUD */}
      <div className="absolute bottom-3 left-4 flex items-center gap-2">
        <div className="h-8 rounded-[8px] border border-white/[0.08] bg-[#19191b] p-0.5 flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => onToggleCropMode(false)}
            className={`h-[26px] px-2.5 rounded-[6px] text-[12px] font-medium transition-[color,background-color] duration-140 ease-cutter ${
              !cropMode
                ? 'bg-[#232325] text-[#ededed]'
                : 'text-[#85858b] hover:text-[#ededed]'
            }`}
          >
            Preview
          </button>
          <button
            type="button"
            onClick={() => onToggleCropMode(!cropMode)}
            className={`h-[26px] px-2.5 rounded-[6px] text-[12px] font-medium flex items-center gap-1.5 transition-[color,background-color] duration-140 ease-cutter ${
              cropMode
                ? 'bg-[#e85d3f] text-[#0f0f10]'
                : 'text-[#85858b] hover:text-[#ededed]'
            }`}
          >
            {cropMode ? (
              <Check size={14} strokeWidth={1.75} />
            ) : (
              <Crop size={14} strokeWidth={1.5} />
            )}
            <span>{cropMode ? 'Done cropping' : 'Crop frame'}</span>
          </button>
        </div>

        <div className="h-8 px-2.5 rounded-[8px] border border-white/[0.08] bg-[#19191b] flex items-center gap-2 font-mono text-[12px] text-[#a1a1a6] tabular-nums">
          <span>
            {outputSize.w} × {outputSize.h}
          </span>
          {edit.zoom > 1.005 && !cropMode && !showingOriginal && (
            <>
              <span className="h-3 w-px bg-white/[0.1]" aria-hidden="true" />
              <button
                type="button"
                onClick={onResetZoom}
                title="Reset zoom"
                className="flex items-center gap-1 text-[#ededed] hover:text-[#e85d3f] transition-colors duration-140 ease-cutter"
              >
                <span>{edit.zoom.toFixed(2)}×</span>
                <RotateCcw size={12} strokeWidth={1.5} />
              </button>
            </>
          )}
        </div>

        {!isPlaying && !cropMode && isZoomed && (
          <span className="hidden md:inline text-[12px] text-[#85858b] pl-1">
            Drag to pan
          </span>
        )}
      </div>
    </section>
  );
}
