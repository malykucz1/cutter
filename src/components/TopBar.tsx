import { Undo2, Redo2, Eye, FolderOpen, Download } from 'lucide-react';
import type { HealthState, VideoMeta } from '../types';
import { formatTimecode } from '../utils/timecode';

interface TopBarProps {
  meta: VideoMeta | null;
  health: HealthState;
  canUndo: boolean;
  canRedo: boolean;
  showingOriginal: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onToggleOriginal: (active: boolean) => void;
  onOpenClip: () => void;
  onExportClick: () => void;
  onLogoClick: () => void;
}

export function TopBar({
  meta,
  health,
  canUndo,
  canRedo,
  showingOriginal,
  onUndo,
  onRedo,
  onToggleOriginal,
  onOpenClip,
  onExportClick,
  onLogoClick,
}: TopBarProps) {
  const isDesktop = Boolean(window.cutterDesktop?.isDesktop);

  return (
    <header
      className={`h-14 shrink-0 border-b border-white/[0.08] bg-[#19191b] pl-4 flex items-center justify-between gap-4 select-none ${
        isDesktop ? 'app-drag pr-[152px]' : 'pr-4'
      }`}
    >
      {/* Left: Brand mark + active clip meta */}
      <div className="flex items-center gap-4 min-w-0">
        <button
          type="button"
          onClick={onLogoClick}
          className="app-no-drag flex items-center gap-2.5 text-[#ededed] hover:opacity-90 transition-opacity duration-150 ease-cutter focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d3f]/70 rounded-[6px] px-1 -ml-1"
          title="Cutter"
        >
          {/* Flat geometric razor-cut viewfinder mark */}
          <svg
            width="20"
            height="20"
            viewBox="0 0 20 20"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <path
              d="M3 7V4.5C3 3.67157 3.67157 3 4.5 3H7"
              stroke="#ededed"
              strokeWidth="1.6"
              strokeLinecap="square"
            />
            <path
              d="M17 13V15.5C17 16.3284 16.3284 17 15.5 17H13"
              stroke="#ededed"
              strokeWidth="1.6"
              strokeLinecap="square"
            />
            <line
              x1="4.5"
              y1="15.5"
              x2="15.5"
              y2="4.5"
              stroke="#e85d3f"
              strokeWidth="1.7"
              strokeLinecap="square"
            />
          </svg>
          <span className="text-[16px] leading-none font-semibold tracking-normal">Cutter</span>
        </button>

        {meta && (
          <>
            <span className="h-4 w-px bg-white/[0.1]" aria-hidden="true" />
            <div className="flex items-center gap-3 min-w-0">
              <span className="text-[13px] font-medium text-[#ededed] truncate max-w-[260px]">
                {meta.name}
              </span>
              <span className="hidden sm:inline font-mono text-[12px] text-[#85858b] tabular-nums whitespace-nowrap">
                {meta.width} × {meta.height}
              </span>
              <span className="hidden md:inline font-mono text-[12px] text-[#85858b] tabular-nums whitespace-nowrap">
                {formatTimecode(meta.duration)}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Center: Undo / Redo / Compare original */}
      {meta && (
        <div className="app-no-drag flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="h-8 w-8 rounded-[8px] flex items-center justify-center text-[#a1a1a6] hover:text-[#ededed] hover:bg-[#232325] disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-[#a1a1a6] transition-[color,background-color,transform] duration-140 ease-cutter active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d3f]/70"
          >
            <Undo2 size={16} strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Shift+Z)"
            aria-label="Redo"
            className="h-8 w-8 rounded-[8px] flex items-center justify-center text-[#a1a1a6] hover:text-[#ededed] hover:bg-[#232325] disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-[#a1a1a6] transition-[color,background-color,transform] duration-140 ease-cutter active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d3f]/70"
          >
            <Redo2 size={16} strokeWidth={1.5} />
          </button>

          <span className="mx-1 h-4 w-px bg-white/[0.08]" aria-hidden="true" />

          <button
            type="button"
            onPointerDown={() => onToggleOriginal(true)}
            onPointerUp={() => onToggleOriginal(false)}
            onPointerLeave={() => onToggleOriginal(false)}
            onPointerCancel={() => onToggleOriginal(false)}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault();
                onToggleOriginal(!showingOriginal);
              }
            }}
            title="Hold to compare with original frame"
            className={`h-8 px-2.5 rounded-[8px] flex items-center gap-1.5 text-[13px] font-medium transition-[color,background-color,border-color,transform] duration-140 ease-cutter active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d3f]/70 border ${
              showingOriginal
                ? 'bg-[#232325] border-white/[0.18] text-[#ededed]'
                : 'border-transparent text-[#a1a1a6] hover:text-[#ededed] hover:bg-[#232325]'
            }`}
          >
            <Eye size={16} strokeWidth={1.5} />
            <span>Original</span>
          </button>
        </div>
      )}

      {/* Right: FFmpeg status, Open clip, Export */}
      <div className="app-no-drag flex items-center gap-2 shrink-0">
        <div
          className="hidden lg:flex items-center gap-2 px-2 text-[12px] text-[#85858b]"
          title={health.ffmpeg ? `FFmpeg ${health.version}` : 'Checking local FFmpeg'}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              !health.checked
                ? 'bg-[#85858b]'
                : health.ffmpeg
                  ? 'bg-[#4cc38a]'
                  : 'bg-[#e5484d]'
            }`}
          />
          <span className="whitespace-nowrap">
            {!health.checked
              ? 'Checking FFmpeg'
              : health.ffmpeg
                ? 'FFmpeg ready'
                : 'FFmpeg unavailable'}
          </span>
        </div>

        {meta && (
          <button
            type="button"
            onClick={onOpenClip}
            className="h-8 px-3 rounded-[8px] border border-white/[0.1] bg-[#232325] hover:bg-[#2b2b2e] text-[13px] font-medium text-[#ededed] flex items-center gap-2 transition-[color,background-color,border-color,transform] duration-140 ease-cutter active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d3f]/70"
          >
            <FolderOpen size={16} strokeWidth={1.5} className="text-[#a1a1a6]" />
            <span>Open clip</span>
          </button>
        )}

        <button
          type="button"
          onClick={onExportClick}
          disabled={!meta}
          className="h-8 px-3.5 rounded-[8px] bg-[#ededed] text-[#0f0f10] hover:bg-white disabled:opacity-35 disabled:hover:bg-[#ededed] text-[13px] font-medium flex items-center gap-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.3)] transition-[background-color,opacity,transform] duration-140 ease-cutter active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d3f]"
        >
          <Download size={16} strokeWidth={1.5} />
          <span>Export MP4</span>
        </button>
      </div>
    </header>
  );
}
