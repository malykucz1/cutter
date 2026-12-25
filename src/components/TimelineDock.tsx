import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  ChevronLeft,
  ChevronRight,
  Repeat,
  Volume2,
  VolumeX,
  RotateCcw,
  Scissors,
  Undo2,
  X,
} from 'lucide-react';
import type { EditState, TimeRange } from '../types';
import { formatShortTick, formatTimecode } from '../utils/timecode';
import { clamp, isTrimModified } from '../utils/geometry';
import { findRange, getKeptDuration } from '../utils/ranges';

interface TimelineDockProps {
  src: string;
  duration: number;
  currentTime: number;
  edit: EditState;
  isPlaying: boolean;
  loop: boolean;
  hasAudio: boolean;
  onTogglePlay: () => void;
  onStepFrame: (dir: -1 | 1) => void;
  onToggleLoop: () => void;
  onToggleMute: () => void;
  onSeek: (time: number) => void;
  selection: TimeRange | null;
  selectionIsCut: boolean;
  selectionIsMuted: boolean;
  canCut: boolean;
  onSelect: (range: TimeRange | null) => void;
  onToggleCut: () => void;
  onToggleSelectionMute: () => void;
  onSetIn: () => void;
  onSetOut: () => void;
  onResetTrim: () => void;
  onBeginPreview: () => void;
  onPreviewEdit: (updater: (prev: EditState) => EditState) => void;
  onEndPreview: () => void;
}

const THUMB_COUNT = 16;

export function TimelineDock({
  src,
  duration,
  currentTime,
  edit,
  isPlaying,
  loop,
  hasAudio,
  onTogglePlay,
  onStepFrame,
  onToggleLoop,
  onToggleMute,
  onSeek,
  selection,
  selectionIsCut,
  selectionIsMuted,
  canCut,
  onSelect,
  onToggleCut,
  onToggleSelectionMute,
  onSetIn,
  onSetOut,
  onResetTrim,
  onBeginPreview,
  onPreviewEdit,
  onEndPreview,
}: TimelineDockProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [thumbnails, setThumbnails] = useState<string[]>([]);
  const dragModeRef = useRef<'playhead' | 'in' | 'out' | 'select' | null>(null);
  // Fixed end of the selection being dragged; pressX is null once it counts as a drag
  const selectRef = useRef<{ anchor: number; pressX: number | null }>({ anchor: 0, pressX: null });

  // Extract real filmstrip thumbnails asynchronously via a detached video element
  useEffect(() => {
    if (!src || !duration || duration <= 0) {
      setThumbnails([]);
      return;
    }

    let cancelled = false;
    const video = document.createElement('video');
    video.src = src;
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    const run = async () => {
      try {
        await new Promise<void>((resolve, reject) => {
          const onLoaded = () => {
            cleanup();
            resolve();
          };
          const onError = () => {
            cleanup();
            reject(new Error('Thumbnail video load failed'));
          };
          const cleanup = () => {
            video.removeEventListener('loadedmetadata', onLoaded);
            video.removeEventListener('error', onError);
          };
          video.addEventListener('loadedmetadata', onLoaded);
          video.addEventListener('error', onError);
        });

        if (cancelled || !ctx) return;

        const aspect = video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 16 / 9;
        const thumbH = 56;
        const thumbW = Math.max(40, Math.min(128, Math.round(thumbH * aspect)));
        canvas.width = thumbW;
        canvas.height = thumbH;

        const results: string[] = [];
        const total = Math.max(1, video.duration || duration);

        for (let i = 0; i < THUMB_COUNT; i++) {
          if (cancelled) return;
          const t = clamp(((i + 0.5) / THUMB_COUNT) * total, 0, Math.max(0, total - 0.05));
          await new Promise<void>((resolve) => {
            const done = () => {
              video.removeEventListener('seeked', done);
              resolve();
            };
            video.addEventListener('seeked', done);
            video.currentTime = t;
          });
          if (cancelled) return;
          ctx.drawImage(video, 0, 0, thumbW, thumbH);
          results.push(canvas.toDataURL('image/jpeg', 0.65));
          // Update progressively so the filmstrip populates smoothly
          if (i === 3 || i === 7 || i === 11 || i === THUMB_COUNT - 1) {
            setThumbnails([...results]);
          }
        }
      } catch {
        // Filmstrip silently falls back to clean neutral rail
      } finally {
        video.src = '';
        video.load();
      }
    };

    run();
    return () => {
      cancelled = true;
      video.src = '';
      video.load();
    };
  }, [src, duration]);

  const safeDuration = Math.max(0.1, duration);
  const inPct = clamp((edit.trimStart / safeDuration) * 100, 0, 100);
  const outPct = clamp((edit.trimEnd / safeDuration) * 100, 0, 100);
  const headPct = clamp((currentTime / safeDuration) * 100, 0, 100);
  const cutDuration = getKeptDuration(edit);
  const trimmed = isTrimModified(edit.trimStart, edit.trimEnd, safeDuration);

  const ticks = useMemo(() => {
    const count = safeDuration <= 6 ? 6 : safeDuration <= 20 ? 8 : 10;
    const step = safeDuration / count;
    return Array.from({ length: count + 1 }, (_, i) => ({
      time: i * step,
      pct: (i / count) * 100,
    }));
  }, [safeDuration]);

  const timeFromClientX = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    return ratio * safeDuration;
  };

  const pct = (time: number) => clamp((time / safeDuration) * 100, 0, 100);

  const applyDrag = (clientX: number) => {
    const t = timeFromClientX(clientX);
    const mode = dragModeRef.current;
    if (mode === 'playhead') {
      onSeek(t);
    } else if (mode === 'in') {
      const clamped = clamp(t, 0, Math.max(0, edit.trimEnd - 0.1));
      onPreviewEdit((prev) => ({ ...prev, trimStart: clamped }));
      onSeek(clamped);
    } else if (mode === 'out') {
      const clamped = clamp(t, Math.min(safeDuration, edit.trimStart + 0.1), safeDuration);
      onPreviewEdit((prev) => ({ ...prev, trimEnd: clamped }));
      onSeek(clamped);
    } else if (mode === 'select') {
      const { anchor, pressX } = selectRef.current;
      if (pressX !== null && Math.abs(clientX - pressX) < 4) return;
      selectRef.current.pressX = null;
      const a = clamp(anchor, edit.trimStart, edit.trimEnd);
      const b = clamp(t, edit.trimStart, edit.trimEnd);
      onSelect(Math.abs(a - b) < 0.05 ? null : { start: Math.min(a, b), end: Math.max(a, b) });
      onSeek(b);
    }
  };

  /** Drag on the filmstrip to select a part, or pass the opposite edge to resize the selection */
  const startSelect = (e: React.PointerEvent, anchor?: number) => {
    selectRef.current = {
      anchor: anchor ?? timeFromClientX(e.clientX),
      pressX: anchor === undefined ? e.clientX : null,
    };
    startDrag('select')(e);
  };

  const startDrag = (mode: 'playhead' | 'in' | 'out' | 'select') => (e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    dragModeRef.current = mode;
    const track = trackRef.current;
    if (track) track.setPointerCapture(e.pointerId);
    if (mode === 'in' || mode === 'out') {
      onBeginPreview();
    }
    applyDrag(e.clientX);
  };

  const handleTrackMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragModeRef.current) return;
    applyDrag(e.clientX);
  };

  const handleTrackUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const mode = dragModeRef.current;
    if (!mode) return;
    dragModeRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (mode === 'in' || mode === 'out') {
      onEndPreview();
    }
    // A plain click seeks, and picks up the cut or muted part under it
    if (mode === 'select' && selectRef.current.pressX !== null) {
      const t = timeFromClientX(e.clientX);
      onSelect(findRange(edit.cuts, t) ?? findRange(edit.mutes, t) ?? null);
      onSeek(t);
    }
  };

  return (
    <footer className="h-[164px] shrink-0 border-t border-white/[0.08] bg-[#19191b] px-4 pt-2 pb-3 flex flex-col gap-2 select-none">
      {/* Transport row */}
      <div className="h-9 flex items-center justify-between gap-4">
        {/* Left: Playback controls */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onTogglePlay}
            title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="h-8 w-8 rounded-[8px] bg-[#232325] hover:bg-[#2c2c2f] border border-white/[0.08] flex items-center justify-center text-[#ededed] transition-[background-color,transform] duration-140 ease-cutter active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d3f]/70"
          >
            {isPlaying ? (
              <Pause size={15} strokeWidth={1.75} fill="#ededed" />
            ) : (
              <Play size={15} strokeWidth={1.75} fill="#ededed" className="translate-x-[1px]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onStepFrame(-1)}
            title="Previous frame (,)"
            aria-label="Previous frame"
            className="h-8 w-8 rounded-[8px] hover:bg-[#232325] flex items-center justify-center text-[#a1a1a6] hover:text-[#ededed] transition-[color,background-color] duration-140 ease-cutter focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d3f]/70"
          >
            <ChevronLeft size={16} strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={() => onStepFrame(1)}
            title="Next frame (.)"
            aria-label="Next frame"
            className="h-8 w-8 rounded-[8px] hover:bg-[#232325] flex items-center justify-center text-[#a1a1a6] hover:text-[#ededed] transition-[color,background-color] duration-140 ease-cutter focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d3f]/70"
          >
            <ChevronRight size={16} strokeWidth={1.5} />
          </button>

          <span className="mx-1 h-4 w-px bg-white/[0.08]" aria-hidden="true" />

          <button
            type="button"
            onClick={onToggleLoop}
            title="Loop trimmed clip (L)"
            aria-label="Loop"
            className={`h-8 px-2 rounded-[8px] flex items-center gap-1.5 text-[12px] font-medium border transition-[color,background-color,border-color] duration-140 ease-cutter focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d3f]/70 ${
              loop
                ? 'bg-[#232325] border-white/[0.12] text-[#ededed]'
                : 'border-transparent text-[#85858b] hover:text-[#ededed] hover:bg-[#232325]'
            }`}
          >
            <Repeat size={15} strokeWidth={1.5} className={loop ? 'text-[#e85d3f]' : ''} />
            <span className="hidden sm:inline">Loop</span>
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            disabled={!hasAudio}
            title={hasAudio ? (edit.muted ? 'Unmute (M)' : 'Mute (M)') : 'No audio track'}
            aria-label={edit.muted ? 'Unmute' : 'Mute'}
            className={`h-8 w-8 rounded-[8px] flex items-center justify-center transition-[color,background-color] duration-140 ease-cutter disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d3f]/70 ${
              edit.muted
                ? 'text-[#e5484d] bg-[#232325]'
                : 'text-[#a1a1a6] hover:text-[#ededed] hover:bg-[#232325]'
            }`}
          >
            {edit.muted || !hasAudio ? (
              <VolumeX size={16} strokeWidth={1.5} />
            ) : (
              <Volume2 size={16} strokeWidth={1.5} />
            )}
          </button>
        </div>

        {/* Center: Monospaced timecodes */}
        <div className="flex items-center gap-3 font-mono text-[13px] tabular-nums">
          <div>
            <span className="text-[#ededed] font-medium">{formatTimecode(currentTime)}</span>
            <span className="text-[#85858b] mx-1.5">/</span>
            <span className="text-[#85858b]">{formatTimecode(safeDuration)}</span>
          </div>
          <span className="h-3.5 w-px bg-white/[0.1]" aria-hidden="true" />
          <div className="text-[12px] text-[#a1a1a6]">
            <span>{selection ? 'Selected ' : 'Length '}</span>
            <span className="text-[#ededed]">{formatTimecode(selection ? selection.end - selection.start : cutDuration)}</span>
          </div>
        </div>

        {/* Right: actions for the selected part, otherwise quick trim */}
        {selection ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleCut}
              disabled={!canCut}
              title={
                !canCut
                  ? 'This would remove the whole clip'
                  : selectionIsCut
                    ? 'Put the selected part back (Delete)'
                    : 'Remove the selected part (Delete)'
              }
              className="h-7 px-2.5 rounded-[6px] bg-[#ededed] text-[#0f0f10] hover:bg-white disabled:opacity-35 text-[12px] font-medium flex items-center gap-1.5 transition-[background-color,transform] duration-140 ease-cutter active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d3f]"
            >
              {selectionIsCut ? <Undo2 size={14} strokeWidth={1.5} /> : <Scissors size={14} strokeWidth={1.5} />}
              <span>{selectionIsCut ? 'Put back' : 'Cut out'}</span>
              <kbd className="font-mono text-[10px] text-[#5c5c62]">Del</kbd>
            </button>
            <button
              type="button"
              onClick={onToggleSelectionMute}
              disabled={!hasAudio}
              title={hasAudio ? `${selectionIsMuted ? 'Unmute' : 'Mute'} the selected part (M)` : 'No audio track'}
              className="h-7 px-2.5 rounded-[6px] border border-white/[0.08] bg-[#232325] hover:bg-[#2c2c2f] disabled:opacity-35 text-[12px] font-medium text-[#ededed] flex items-center gap-1.5 transition-[background-color,transform] duration-140 ease-cutter active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d3f]/70"
            >
              {selectionIsMuted ? <Volume2 size={14} strokeWidth={1.5} /> : <VolumeX size={14} strokeWidth={1.5} />}
              <span>{selectionIsMuted ? 'Unmute part' : 'Mute part'}</span>
              <kbd className="font-mono text-[10px] text-[#85858b]">M</kbd>
            </button>
            <button
              type="button"
              onClick={() => onSelect(null)}
              title="Clear selection (Esc)"
              aria-label="Clear selection"
              className="h-7 w-7 rounded-[6px] hover:bg-[#232325] flex items-center justify-center text-[#85858b] hover:text-[#ededed] transition-[color,background-color] duration-140 ease-cutter focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d3f]/70"
            >
              <X size={14} strokeWidth={1.5} />
            </button>
          </div>
        ) : (
        <div className="flex items-center gap-1.5">
          <span className="mr-2 text-[12px] text-[#85858b] whitespace-nowrap">
            Drag on the filmstrip to cut or mute a part
          </span>
          <button
            type="button"
            onClick={onSetIn}
            title="Set trim start to playhead (I)"
            className="h-7 px-2.5 rounded-[6px] border border-white/[0.08] bg-[#232325] hover:bg-[#2c2c2f] text-[12px] font-medium text-[#ededed] flex items-center gap-1.5 transition-[background-color,transform] duration-140 ease-cutter active:scale-[0.98]"
          >
            <span>Set in</span>
            <kbd className="font-mono text-[10px] text-[#85858b]">I</kbd>
          </button>
          <button
            type="button"
            onClick={onSetOut}
            title="Set trim end to playhead (O)"
            className="h-7 px-2.5 rounded-[6px] border border-white/[0.08] bg-[#232325] hover:bg-[#2c2c2f] text-[12px] font-medium text-[#ededed] flex items-center gap-1.5 transition-[background-color,transform] duration-140 ease-cutter active:scale-[0.98]"
          >
            <span>Set out</span>
            <kbd className="font-mono text-[10px] text-[#85858b]">O</kbd>
          </button>
          {trimmed && (
            <button
              type="button"
              onClick={onResetTrim}
              title="Reset trim"
              aria-label="Reset trim"
              className="h-7 w-7 rounded-[6px] hover:bg-[#232325] flex items-center justify-center text-[#85858b] hover:text-[#ededed] transition-[color,background-color] duration-140 ease-cutter"
            >
              <RotateCcw size={14} strokeWidth={1.5} />
            </button>
          )}
        </div>
        )}
      </div>

      {/* Ruler + Filmstrip track */}
      <div className="flex-1 min-h-0 flex flex-col justify-end">
        <div
          ref={trackRef}
          onPointerDown={startDrag('playhead')}
          onPointerMove={handleTrackMove}
          onPointerUp={handleTrackUp}
          onPointerCancel={handleTrackUp}
          className="relative flex flex-col cursor-pointer"
        >
          {/* Ruler ticks */}
          <div className="relative h-5 mb-1">
            {ticks.map((tick, idx) => (
              <div
                key={idx}
                style={{
                  left: `${tick.pct}%`,
                  transform:
                    idx === 0
                      ? 'translateX(0%)'
                      : idx === ticks.length - 1
                        ? 'translateX(-100%)'
                        : 'translateX(-50%)',
                }}
                className="absolute bottom-0 flex flex-col items-center gap-0.5 pointer-events-none"
              >
                <span className="font-mono text-[11px] leading-none text-[#85858b] tabular-nums whitespace-nowrap">
                  {formatShortTick(tick.time)}
                </span>
                <span className="w-px h-1.5 bg-white/[0.14]" />
              </div>
            ))}
          </div>

          {/* Filmstrip rail */}
          <div
            onPointerDown={(e) => startSelect(e)}
            className="relative h-[68px] cursor-crosshair rounded-[8px] bg-[#0f0f10] border border-white/[0.08] overflow-hidden"
          >
            {/* Thumbnails */}
            <div className="absolute inset-0 flex">
              {thumbnails.length > 0 ? (
                thumbnails.map((dataUrl, i) => (
                  <img
                    key={i}
                    src={dataUrl}
                    alt=""
                    draggable={false}
                    className="h-full flex-1 min-w-0 object-cover pointer-events-none"
                  />
                ))
              ) : (
                <div className="w-full h-full bg-[#141415]" />
              )}
            </div>

            {/* Muted parts */}
            {edit.mutes.map((r) => (
              <div
                key={r.start}
                style={{ left: `${pct(r.start)}%`, width: `${pct(r.end) - pct(r.start)}%` }}
                className="pointer-events-none absolute bottom-0 h-5 bg-[#0f0f10]/80 border-x border-white/[0.3] flex items-center justify-center overflow-hidden"
              >
                <VolumeX size={13} strokeWidth={1.5} className="shrink-0 text-[#ededed]" />
              </div>
            ))}

            {/* Cut out parts */}
            {edit.cuts.map((r) => (
              <div
                key={r.start}
                style={{ left: `${pct(r.start)}%`, width: `${pct(r.end) - pct(r.start)}%` }}
                className="cutter-removed pointer-events-none absolute top-0 bottom-0 border-x border-white/[0.3] flex items-center justify-center overflow-hidden"
              >
                <Scissors size={15} strokeWidth={1.5} className="shrink-0 text-[#a1a1a6]" />
              </div>
            ))}

            {/* Trimmed-out scrims */}
            {inPct > 0 && (
              <div
                style={{ width: `${inPct}%` }}
                className="pointer-events-none absolute top-0 bottom-0 left-0 bg-[#0f0f10]/75"
              />
            )}
            {outPct < 100 && (
              <div
                style={{ left: `${outPct}%`, right: 0 }}
                className="pointer-events-none absolute top-0 bottom-0 bg-[#0f0f10]/75"
              />
            )}

            {/* Selected range vermilion rails */}
            <div
              style={{ left: `${inPct}%`, width: `${Math.max(0, outPct - inPct)}%` }}
              className="pointer-events-none absolute top-0 bottom-0 border-t-2 border-b-2 border-[#e85d3f]"
            />

            {/* Selected part, resizable from both edges */}
            {selection && (
              <div
                style={{ left: `${pct(selection.start)}%`, width: `${pct(selection.end) - pct(selection.start)}%` }}
                className="pointer-events-none absolute top-0 bottom-0 z-[15] border-2 border-[#ededed] bg-[#ededed]/20 rounded-[4px]"
              >
                <div
                  onPointerDown={(e) => startSelect(e, selection.end)}
                  className="pointer-events-auto absolute top-0 bottom-0 -left-[2px] w-1.5 bg-[#ededed] cursor-ew-resize"
                />
                <div
                  onPointerDown={(e) => startSelect(e, selection.start)}
                  className="pointer-events-auto absolute top-0 bottom-0 -right-[2px] w-1.5 bg-[#ededed] cursor-ew-resize"
                />
              </div>
            )}

            {/* Left trim handle */}
            <div
              onPointerDown={startDrag('in')}
              style={{ left: `${inPct}%` }}
              role="slider"
              aria-label="Trim start"
              aria-valuemin={0}
              aria-valuemax={safeDuration}
              aria-valuenow={edit.trimStart}
              className="absolute top-0 bottom-0 w-3 bg-[#e85d3f] cursor-ew-resize flex items-center justify-center rounded-l-[4px] z-10 hover:bg-[#ee6c50] transition-colors duration-140 ease-cutter"
            >
              <span className="h-5 w-[2px] rounded-full bg-[#0f0f10]/80" />
            </div>

            {/* Right trim handle */}
            <div
              onPointerDown={startDrag('out')}
              style={{ left: `${outPct}%`, transform: 'translateX(-100%)' }}
              role="slider"
              aria-label="Trim end"
              aria-valuemin={0}
              aria-valuemax={safeDuration}
              aria-valuenow={edit.trimEnd}
              className="absolute top-0 bottom-0 w-3 bg-[#e85d3f] cursor-ew-resize flex items-center justify-center rounded-r-[4px] z-10 hover:bg-[#ee6c50] transition-colors duration-140 ease-cutter"
            >
              <span className="h-5 w-[2px] rounded-full bg-[#0f0f10]/80" />
            </div>
          </div>

          {/* Full-height vermilion playhead needle */}
          <div
            style={{ left: `${headPct}%` }}
            className="pointer-events-none absolute top-3 bottom-0 z-20 -translate-x-1/2 flex flex-col items-center"
          >
            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#ededed] border border-[#0f0f10]" />
            <span className="w-[2px] flex-1 bg-[#ededed]" />
          </div>
        </div>
      </div>
    </footer>
  );
}
