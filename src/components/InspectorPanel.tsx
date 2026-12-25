import {
  Crop,
  RotateCcw,
  RotateCw,
  FlipHorizontal2,
  FlipVertical2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AspectPreset, EditState, VideoMeta } from '../types';
import { formatTimecode } from '../utils/timecode';
import { getKeptDuration } from '../utils/ranges';
import {
  clamp,
  getOutputSize,
  isCropModified,
  isEditModified,
  isTrimModified,
} from '../utils/geometry';

interface InspectorPanelProps {
  meta: VideoMeta;
  edit: EditState;
  cropMode: boolean;
  onToggleCropMode: (active: boolean) => void;
  onSelectAspect: (preset: AspectPreset) => void;
  onResetCrop: () => void;
  onResetTrim: () => void;
  onResetZoom: () => void;
  onRotate: (delta: -90 | 90) => void;
  onFlipH: () => void;
  onFlipV: () => void;
  onSetSpeed: (speed: number) => void;
  onToggleMute: () => void;
  onNudgeTrim: (edge: 'in' | 'out', delta: number) => void;
  onCommitEdit: (updater: (prev: EditState) => EditState) => void;
  onBeginPreview: () => void;
  onPreviewEdit: (updater: (prev: EditState) => EditState) => void;
  onEndPreview: () => void;
  onResetAll: () => void;
}

const ASPECT_OPTIONS: Array<{ id: AspectPreset; label: string }> = [
  { id: 'free', label: 'Free' },
  { id: '16:9', label: '16:9' },
  { id: '9:16', label: '9:16' },
  { id: '1:1', label: '1:1' },
  { id: '4:5', label: '4:5' },
  { id: '4:3', label: '4:3' },
];

const ZOOM_PRESETS = [1, 1.5, 2, 3];
const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export function InspectorPanel({
  meta,
  edit,
  cropMode,
  onToggleCropMode,
  onSelectAspect,
  onResetCrop,
  onResetTrim,
  onResetZoom,
  onRotate,
  onFlipH,
  onFlipV,
  onSetSpeed,
  onToggleMute,
  onNudgeTrim,
  onCommitEdit,
  onBeginPreview,
  onPreviewEdit,
  onEndPreview,
  onResetAll,
}: InspectorPanelProps) {
  const output = getOutputSize(meta.width, meta.height, edit);
  const trimChanged = isTrimModified(edit.trimStart, edit.trimEnd, meta.duration);
  const cropChanged = isCropModified(edit.crop) || edit.aspectPreset !== 'free';
  const zoomChanged = edit.zoom > 1.005 || Math.abs(edit.panX) > 0.005 || Math.abs(edit.panY) > 0.005;
  const anyModified = isEditModified(edit, meta.duration);
  const cutDuration = getKeptDuration(edit);

  return (
    <aside className="w-[280px] shrink-0 border-l border-white/[0.08] bg-[#19191b] flex flex-col min-h-0 select-none">
      <div className="flex-1 overflow-y-auto cutter-scroll divide-y divide-white/[0.08]">
        {/* Trim section */}
        <section className="px-4 py-3 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] leading-5 font-medium text-[#ededed]">Trim</h2>
            {trimChanged && (
              <button
                type="button"
                onClick={onResetTrim}
                className="text-[12px] text-[#85858b] hover:text-[#ededed] transition-colors duration-140 ease-cutter"
              >
                Reset
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            {/* In */}
            <div className="flex flex-col gap-1">
              <span className="text-[12px] text-[#85858b]">Start</span>
              <div className="h-7 rounded-[8px] border border-white/[0.08] bg-[#232325] px-1 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => onNudgeTrim('in', -0.1)}
                  title="Nudge start -0.1s"
                  className="h-5 w-5 rounded-[4px] text-[#85858b] hover:text-[#ededed] hover:bg-white/[0.06] text-[12px] leading-none"
                >
                  -
                </button>
                <span className="font-mono text-[12px] text-[#ededed] tabular-nums">
                  {formatTimecode(edit.trimStart)}
                </span>
                <button
                  type="button"
                  onClick={() => onNudgeTrim('in', 0.1)}
                  title="Nudge start +0.1s"
                  className="h-5 w-5 rounded-[4px] text-[#85858b] hover:text-[#ededed] hover:bg-white/[0.06] text-[12px] leading-none"
                >
                  +
                </button>
              </div>
            </div>

            {/* Out */}
            <div className="flex flex-col gap-1">
              <span className="text-[12px] text-[#85858b]">End</span>
              <div className="h-7 rounded-[8px] border border-white/[0.08] bg-[#232325] px-1 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => onNudgeTrim('out', -0.1)}
                  title="Nudge end -0.1s"
                  className="h-5 w-5 rounded-[4px] text-[#85858b] hover:text-[#ededed] hover:bg-white/[0.06] text-[12px] leading-none"
                >
                  -
                </button>
                <span className="font-mono text-[12px] text-[#ededed] tabular-nums">
                  {formatTimecode(edit.trimEnd)}
                </span>
                <button
                  type="button"
                  onClick={() => onNudgeTrim('out', 0.1)}
                  title="Nudge end +0.1s"
                  className="h-5 w-5 rounded-[4px] text-[#85858b] hover:text-[#ededed] hover:bg-white/[0.06] text-[12px] leading-none"
                >
                  +
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between text-[12px]">
            <span className="text-[#85858b]">Clip length</span>
            <span className="font-mono text-[#ededed] tabular-nums">
              {formatTimecode(cutDuration / edit.speed)}
            </span>
          </div>
        </section>

        {/* Crop section */}
        <section className="px-4 py-3 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] leading-5 font-medium text-[#ededed]">Crop</h2>
            {cropChanged && (
              <button
                type="button"
                onClick={onResetCrop}
                className="text-[12px] text-[#85858b] hover:text-[#ededed] transition-colors duration-140 ease-cutter"
              >
                Reset
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => onToggleCropMode(!cropMode)}
            className={`h-8 w-full rounded-[8px] border text-[13px] font-medium flex items-center justify-center gap-2 transition-[color,background-color,border-color,transform] duration-140 ease-cutter active:scale-[0.98] ${
              cropMode
                ? 'border-[#e85d3f] bg-[#e85d3f]/15 text-[#ededed]'
                : 'border-white/[0.08] bg-[#232325] hover:bg-[#2b2b2e] text-[#ededed]'
            }`}
          >
            <Crop size={15} strokeWidth={1.5} className={cropMode ? 'text-[#e85d3f]' : 'text-[#a1a1a6]'} />
            <span>{cropMode ? 'Done cropping' : 'Edit crop frame'}</span>
          </button>

          <div className="grid grid-cols-3 gap-1.5">
            {ASPECT_OPTIONS.map((opt) => {
              const active = edit.aspectPreset === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSelectAspect(opt.id)}
                  className={`h-7 rounded-[6px] border text-[12px] font-mono tabular-nums transition-[color,background-color,border-color] duration-140 ease-cutter ${
                    active
                      ? 'border-white/[0.2] bg-[#2a2a2d] text-[#ededed] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'border-white/[0.06] bg-[#1f1f22] text-[#a1a1a6] hover:text-[#ededed] hover:bg-[#232325]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between text-[12px]">
            <span className="text-[#85858b]">Output size</span>
            <span className="font-mono text-[#ededed] tabular-nums">
              {output.w} × {output.h}
            </span>
          </div>
        </section>

        {/* Zoom and pan section */}
        <section className="px-4 py-3 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] leading-5 font-medium text-[#ededed]">Zoom and pan</h2>
            {zoomChanged ? (
              <button
                type="button"
                onClick={onResetZoom}
                className="text-[12px] text-[#85858b] hover:text-[#ededed] transition-colors duration-140 ease-cutter"
              >
                Center
              </button>
            ) : (
              <span className="font-mono text-[12px] text-[#a1a1a6] tabular-nums">
                {edit.zoom.toFixed(2)}×
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <input
              type="range"
              min={1}
              max={4}
              step={0.05}
              value={edit.zoom}
              aria-label="Zoom level"
              onPointerDown={onBeginPreview}
              onPointerUp={onEndPreview}
              onChange={(e) => {
                const nextZoom = parseFloat(e.target.value);
                onPreviewEdit((prev) =>
                  nextZoom <= 1.005
                    ? { ...prev, zoom: 1, panX: 0, panY: 0 }
                    : { ...prev, zoom: nextZoom },
                );
              }}
              className="cutter-slider flex-1"
            />
            {zoomChanged && (
              <span className="font-mono text-[12px] text-[#ededed] tabular-nums w-11 text-right">
                {edit.zoom.toFixed(2)}×
              </span>
            )}
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            {ZOOM_PRESETS.map((z) => {
              const active = Math.abs(edit.zoom - z) < 0.02;
              return (
                <button
                  key={z}
                  type="button"
                  onClick={() =>
                    onCommitEdit((prev) =>
                      z === 1
                        ? { ...prev, zoom: 1, panX: 0, panY: 0 }
                        : { ...prev, zoom: z },
                    )
                  }
                  className={`h-7 rounded-[6px] border font-mono text-[12px] tabular-nums transition-[color,background-color,border-color] duration-140 ease-cutter ${
                    active
                      ? 'border-white/[0.2] bg-[#2a2a2d] text-[#ededed]'
                      : 'border-white/[0.06] bg-[#1f1f22] text-[#a1a1a6] hover:text-[#ededed] hover:bg-[#232325]'
                  }`}
                >
                  {z}×
                </button>
              );
            })}
          </div>

          {edit.zoom > 1.005 ? (
            <div className="flex items-center justify-between font-mono text-[12px] text-[#85858b] tabular-nums">
              <span>X {edit.panX.toFixed(2)}</span>
              <span>Y {edit.panY.toFixed(2)}</span>
            </div>
          ) : (
            <p className="text-[12px] text-[#85858b]">
              Scroll on the video or slide to zoom in
            </p>
          )}
        </section>

        {/* Transform section */}
        <section className="px-4 py-3 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] leading-5 font-medium text-[#ededed]">Transform</h2>
            {edit.rotate !== 0 && (
              <span className="font-mono text-[12px] text-[#85858b] tabular-nums">
                {edit.rotate}°
              </span>
            )}
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              onClick={() => onRotate(-90)}
              title="Rotate left 90°"
              aria-label="Rotate left"
              className="h-8 rounded-[8px] border border-white/[0.08] bg-[#232325] hover:bg-[#2b2b2e] flex items-center justify-center text-[#a1a1a6] hover:text-[#ededed] transition-[color,background-color,transform] duration-140 ease-cutter active:scale-[0.96]"
            >
              <RotateCcw size={16} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={() => onRotate(90)}
              title="Rotate right 90°"
              aria-label="Rotate right"
              className="h-8 rounded-[8px] border border-white/[0.08] bg-[#232325] hover:bg-[#2b2b2e] flex items-center justify-center text-[#a1a1a6] hover:text-[#ededed] transition-[color,background-color,transform] duration-140 ease-cutter active:scale-[0.96]"
            >
              <RotateCw size={16} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={onFlipH}
              title="Flip horizontal"
              aria-label="Flip horizontal"
              className={`h-8 rounded-[8px] border flex items-center justify-center transition-[color,background-color,border-color,transform] duration-140 ease-cutter active:scale-[0.96] ${
                edit.flipH
                  ? 'border-white/[0.2] bg-[#2a2a2d] text-[#ededed]'
                  : 'border-white/[0.08] bg-[#232325] hover:bg-[#2b2b2e] text-[#a1a1a6] hover:text-[#ededed]'
              }`}
            >
              <FlipHorizontal2 size={16} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={onFlipV}
              title="Flip vertical"
              aria-label="Flip vertical"
              className={`h-8 rounded-[8px] border flex items-center justify-center transition-[color,background-color,border-color,transform] duration-140 ease-cutter active:scale-[0.96] ${
                edit.flipV
                  ? 'border-white/[0.2] bg-[#2a2a2d] text-[#ededed]'
                  : 'border-white/[0.08] bg-[#232325] hover:bg-[#2b2b2e] text-[#a1a1a6] hover:text-[#ededed]'
              }`}
            >
              <FlipVertical2 size={16} strokeWidth={1.5} />
            </button>
          </div>
        </section>

        {/* Playback section */}
        <section className="px-4 py-3 flex flex-col gap-2">
          <h2 className="text-[13px] leading-5 font-medium text-[#ededed]">Playback</h2>

          <div className="flex flex-col gap-1">
            <span className="text-[12px] text-[#85858b]">Speed</span>
            <div className="grid grid-cols-3 gap-1.5">
              {SPEED_OPTIONS.map((spd) => {
                const active = Math.abs(edit.speed - spd) < 0.01;
                return (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => onSetSpeed(spd)}
                    className={`h-7 rounded-[6px] border font-mono text-[12px] tabular-nums transition-[color,background-color,border-color] duration-140 ease-cutter ${
                      active
                        ? 'border-white/[0.2] bg-[#2a2a2d] text-[#ededed]'
                        : 'border-white/[0.06] bg-[#1f1f22] text-[#a1a1a6] hover:text-[#ededed] hover:bg-[#232325]'
                    }`}
                  >
                    {spd}×
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-1 pt-0.5">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-[#85858b]">Volume</span>
              <span className="font-mono text-[#a1a1a6] tabular-nums">
                {!meta.hasAudio ? 'No audio' : edit.muted ? 'Muted' : `${Math.round(edit.volume * 100)}%`}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onToggleMute}
                disabled={!meta.hasAudio}
                aria-label={edit.muted ? 'Unmute' : 'Mute'}
                className="h-7 w-7 rounded-[6px] hover:bg-[#232325] flex items-center justify-center text-[#a1a1a6] hover:text-[#ededed] disabled:opacity-30"
              >
                {edit.muted || !meta.hasAudio ? (
                  <VolumeX size={15} strokeWidth={1.5} />
                ) : (
                  <Volume2 size={15} strokeWidth={1.5} />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                disabled={!meta.hasAudio}
                value={edit.muted ? 0 : edit.volume}
                aria-label="Volume"
                onPointerDown={onBeginPreview}
                onPointerUp={onEndPreview}
                onChange={(e) => {
                  const val = clamp(parseFloat(e.target.value), 0, 2);
                  onPreviewEdit((prev) => ({
                    ...prev,
                    volume: val,
                    muted: val === 0,
                  }));
                }}
                className="cutter-slider flex-1 disabled:opacity-30"
              />
            </div>
          </div>
        </section>
      </div>

      {/* Footer: Reset all */}
      <div className="px-4 py-3 border-t border-white/[0.08]">
        <button
          type="button"
          onClick={onResetAll}
          disabled={!anyModified}
          className="h-8 w-full rounded-[8px] border border-white/[0.08] bg-[#232325] hover:bg-[#2b2b2e] disabled:opacity-35 disabled:hover:bg-[#232325] text-[13px] font-medium text-[#ededed] transition-[background-color,opacity,transform] duration-140 ease-cutter active:scale-[0.98]"
        >
          Reset all edits
        </button>
      </div>
    </aside>
  );
}
