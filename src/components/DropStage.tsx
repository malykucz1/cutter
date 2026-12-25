import { Upload, Film } from 'lucide-react';

interface DropStageProps {
  isDragOver: boolean;
  isLoadingSample: boolean;
  error: string | null;
  onChooseFile: () => void;
  onLoadSample: () => void;
}

export function DropStage({
  isDragOver,
  isLoadingSample,
  error,
  onChooseFile,
  onLoadSample,
}: DropStageProps) {
  return (
    <main className="flex-1 bg-[#0f0f10] flex flex-col items-center justify-center p-8 select-none">
      <div className="w-full max-w-[560px] animate-enter">
        {/* Optical viewfinder drop frame */}
        <div
          className={`relative rounded-[16px] border bg-[#141415] px-10 py-14 flex flex-col items-center text-center transition-[border-color,background-color] duration-150 ease-cutter ${
            isDragOver
              ? 'border-[#e85d3f] bg-[#19191b]'
              : 'border-white/[0.08]'
          }`}
        >
          {/* Corner registration brackets (signature detail) */}
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute top-4 left-4 h-4 w-4 border-t border-l transition-colors duration-150 ease-cutter ${
              isDragOver ? 'border-[#e85d3f]' : 'border-white/[0.24]'
            }`}
          />
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute top-4 right-4 h-4 w-4 border-t border-r transition-colors duration-150 ease-cutter ${
              isDragOver ? 'border-[#e85d3f]' : 'border-white/[0.24]'
            }`}
          />
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute bottom-4 left-4 h-4 w-4 border-b border-l transition-colors duration-150 ease-cutter ${
              isDragOver ? 'border-[#e85d3f]' : 'border-white/[0.24]'
            }`}
          />
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute bottom-4 right-4 h-4 w-4 border-b border-r transition-colors duration-150 ease-cutter ${
              isDragOver ? 'border-[#e85d3f]' : 'border-white/[0.24]'
            }`}
          />

          <div
            className={`h-12 w-12 rounded-[12px] border flex items-center justify-center mb-6 transition-[border-color,color,background-color] duration-150 ease-cutter ${
              isDragOver
                ? 'border-[#e85d3f]/40 bg-[#e85d3f]/10 text-[#e85d3f]'
                : 'border-white/[0.08] bg-[#19191b] text-[#a1a1a6]'
            }`}
          >
            <Upload size={18} strokeWidth={1.5} />
          </div>

          <h1 className="text-[28px] leading-[1.15] font-medium text-[#ededed] tracking-normal mb-2">
            {isDragOver ? 'Release to open clip' : 'Drop a video to start cutting'}
          </h1>

          <p className="text-[14px] leading-[22px] text-[#a1a1a6] max-w-[360px] mb-8">
            Trim, cut parts out, mute, crop, and export locally with FFmpeg. Files stay on this machine.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onChooseFile}
              className="h-10 px-5 rounded-[8px] bg-[#ededed] text-[#0f0f10] hover:bg-white text-[14px] font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.3)] transition-[background-color,transform] duration-140 ease-cutter active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d3f]"
            >
              Choose video
            </button>
            <button
              type="button"
              onClick={onLoadSample}
              disabled={isLoadingSample}
              className="h-10 px-4 rounded-[8px] border border-white/[0.1] bg-[#232325] hover:bg-[#2b2b2e] disabled:opacity-50 text-[14px] font-medium text-[#ededed] flex items-center gap-2 transition-[background-color,opacity,transform] duration-140 ease-cutter active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d3f]/70"
            >
              <Film size={16} strokeWidth={1.5} className="text-[#a1a1a6]" />
              <span>{isLoadingSample ? 'Generating sample' : 'Load sample clip'}</span>
            </button>
          </div>

          {error && (
            <p className="mt-6 text-[13px] text-[#e5484d]">{error}</p>
          )}

          <p className="mt-8 font-mono text-[12px] text-[#85858b]">
            MP4, MOV, WebM
          </p>
        </div>

        {/* Quiet shortcut keycaps */}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-6 text-[12px] text-[#85858b]">
          <span className="flex items-center gap-2">
            <kbd className="font-mono text-[11px] text-[#a1a1a6] bg-[#19191b] border border-white/[0.08] rounded-[4px] px-1.5 py-0.5 leading-none">
              Space
            </kbd>
            <span>Play</span>
          </span>
          <span className="flex items-center gap-2">
            <kbd className="font-mono text-[11px] text-[#a1a1a6] bg-[#19191b] border border-white/[0.08] rounded-[4px] px-1.5 py-0.5 leading-none">
              I
            </kbd>
            <kbd className="font-mono text-[11px] text-[#a1a1a6] bg-[#19191b] border border-white/[0.08] rounded-[4px] px-1.5 py-0.5 leading-none -ml-1">
              O
            </kbd>
            <span>Trim in and out</span>
          </span>
          <span className="flex items-center gap-2">
            <kbd className="font-mono text-[11px] text-[#a1a1a6] bg-[#19191b] border border-white/[0.08] rounded-[4px] px-1.5 py-0.5 leading-none">
              C
            </kbd>
            <span>Crop</span>
          </span>
          <span className="flex items-center gap-2">
            <kbd className="font-mono text-[11px] text-[#a1a1a6] bg-[#19191b] border border-white/[0.08] rounded-[4px] px-1.5 py-0.5 leading-none">
              L
            </kbd>
            <span>Loop</span>
          </span>
        </div>
      </div>
    </main>
  );
}
