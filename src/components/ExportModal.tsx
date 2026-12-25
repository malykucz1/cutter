import { useEffect, useRef, useState } from 'react';
import { X, Download, Check, AlertCircle, FolderOpen, ExternalLink } from 'lucide-react';
import type { EditState, ExportFormat, ExportQuality, VideoMeta } from '../types';
import { getOutputSize } from '../utils/geometry';
import { getKeptDuration, getKeptSegments } from '../utils/ranges';
import { formatBytes, formatTimecode } from '../utils/timecode';

interface ExportModalProps {
  open: boolean;
  meta: VideoMeta;
  edit: EditState;
  desktopFileId?: string;
  onClose: () => void;
  ensureUploaded: () => Promise<string>;
}

type JobPhase = 'idle' | 'uploading' | 'rendering' | 'done' | 'error';

interface ExportResult {
  filename: string;
  outputSize: number;
  jobId?: string;
  outputPath?: string;
}

export function ExportModal({
  open,
  meta,
  edit,
  desktopFileId,
  onClose,
  ensureUploaded,
}: ExportModalProps) {
  const isDesktop = Boolean(window.cutterDesktop?.isDesktop && desktopFileId);
  const [format, setFormat] = useState<ExportFormat>('mp4');
  const [quality, setQuality] = useState<ExportQuality>('balanced');
  const [phase, setPhase] = useState<JobPhase>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const canceledRef = useRef(false);
  const webJobRef = useRef<string | null>(null);
  const isBusy = phase === 'uploading' || phase === 'rendering';

  useEffect(() => {
    if (open) {
      setPhase('idle');
      setProgress(0);
      setError(null);
      setResult(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || isBusy) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isBusy, onClose]);

  if (!open) return null;

  const outputSize = getOutputSize(meta.width, meta.height, edit);
  const outDuration = getKeptDuration(edit) / edit.speed;
  const audioLabel =
    format === 'gif'
      ? 'None (GIF)'
      : !meta.hasAudio
        ? 'None'
        : edit.muted
          ? 'Muted'
          : `AAC ${Math.round(edit.volume * 100)}%`;

  const triggerBrowserDownload = (jobId: string, filename: string) => {
    const a = document.createElement('a');
    a.href = `/api/export/${jobId}/download`;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const cancelExport = () => {
    canceledRef.current = true;
    if (isDesktop) window.cutterDesktop?.cancelExport();
    else if (webJobRef.current) fetch(`/api/export/${webJobRef.current}`, { method: 'DELETE' });
  };

  const handleExport = async () => {
    canceledRef.current = false;
    webJobRef.current = null;
    setError(null);
    setResult(null);
    setProgress(0);

    try {
      // Native desktop flow: Save As dialog + direct local FFmpeg export
      if (isDesktop && window.cutterDesktop && desktopFileId) {
        const outputPath = await window.cutterDesktop.chooseSavePath({
          fileId: desktopFileId,
          suggestedName: meta.name,
          format,
        });
        if (!outputPath) {
          return; // User canceled Save As
        }

        setPhase('rendering');
        const unsubscribe = window.cutterDesktop.onExportProgress(({ progress: pct }) => {
          setProgress(pct);
        });
        try {
          const exported = await window.cutterDesktop.runExport({
            fileId: desktopFileId,
            outputPath,
            sourceWidth: meta.width,
            sourceHeight: meta.height,
            segments: getKeptSegments(edit),
            mutes: edit.mutes,
            crop: edit.crop,
            zoom: edit.zoom,
            panX: edit.panX,
            panY: edit.panY,
            rotate: edit.rotate,
            flipH: edit.flipH,
            flipV: edit.flipV,
            speed: edit.speed,
            muted: edit.muted,
            volume: edit.volume,
            format,
            quality,
          });
          setProgress(1);
          setPhase('done');
          setResult({
            filename: exported.filename,
            outputSize: exported.outputSize,
            outputPath: exported.outputPath,
          });
        } finally {
          unsubscribe();
        }
        return;
      }

      // Web fallback flow: upload + poll + download
      setPhase('uploading');
      const fileId = await ensureUploaded();
      if (canceledRef.current) {
        setPhase('idle');
        return;
      }

      setPhase('rendering');
      const startRes = await fetch('/api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileId,
          sourceWidth: meta.width,
          sourceHeight: meta.height,
          segments: getKeptSegments(edit),
          mutes: edit.mutes,
          crop: edit.crop,
          zoom: edit.zoom,
          panX: edit.panX,
          panY: edit.panY,
          rotate: edit.rotate,
          flipH: edit.flipH,
          flipV: edit.flipV,
          speed: edit.speed,
          muted: edit.muted,
          volume: edit.volume,
          format,
          quality,
        }),
      });
      const startJson = (await startRes.json()) as { jobId?: string; error?: string };
      if (!startRes.ok || !startJson.jobId) {
        throw new Error(startJson.error || 'Could not start export');
      }

      const jobId = startJson.jobId;
      webJobRef.current = jobId;
      if (canceledRef.current) cancelExport();
      while (true) {
        await new Promise((r) => setTimeout(r, 200));
        const statusRes = await fetch(`/api/export/${jobId}/status`);
        const statusJson = (await statusRes.json()) as {
          status: 'running' | 'done' | 'error';
          progress: number;
          outputSize: number;
          filename: string;
          error?: string;
        };
        if (!statusRes.ok) {
          throw new Error(statusJson.error || 'Lost track of export job');
        }
        setProgress(statusJson.progress || 0);
        if (statusJson.status === 'done') {
          setPhase('done');
          setProgress(1);
          setResult({
            jobId,
            filename: statusJson.filename,
            outputSize: statusJson.outputSize,
          });
          triggerBrowserDownload(jobId, statusJson.filename);
          return;
        }
        if (statusJson.status === 'error') {
          throw new Error(statusJson.error || 'FFmpeg export failed');
        }
      }
    } catch (err) {
      if (canceledRef.current) {
        setPhase('idle');
        return;
      }
      setPhase('error');
      setError(err instanceof Error ? err.message : 'Export failed');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
        className="w-full max-w-[420px] rounded-[14px] border border-white/[0.1] bg-[#19191b] p-5 flex flex-col gap-5 animate-modal select-none"
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <h2 id="export-title" className="text-[16px] font-medium text-[#ededed]">
            Export clip
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close"
            className="h-7 w-7 rounded-[6px] flex items-center justify-center text-[#85858b] hover:text-[#ededed] hover:bg-[#232325] disabled:opacity-35 transition-[color,background-color] duration-140 ease-cutter"
          >
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        {/* Summary rows */}
        <div className="rounded-[10px] border border-white/[0.08] bg-[#141415] px-3.5 py-2.5 divide-y divide-white/[0.06] text-[13px]">
          <div className="py-1.5 flex items-center justify-between">
            <span className="text-[#85858b]">Resolution</span>
            <span className="font-mono text-[#ededed] tabular-nums">
              {format === 'gif' ? `${Math.min(720, outputSize.w)}px wide` : `${outputSize.w} × ${outputSize.h}`}
            </span>
          </div>
          <div className="py-1.5 flex items-center justify-between">
            <span className="text-[#85858b]">Duration</span>
            <span className="font-mono text-[#ededed] tabular-nums">
              {formatTimecode(outDuration)}
            </span>
          </div>
          <div className="py-1.5 flex items-center justify-between">
            <span className="text-[#85858b]">Speed</span>
            <span className="font-mono text-[#ededed] tabular-nums">{edit.speed}×</span>
          </div>
          <div className="py-1.5 flex items-center justify-between">
            <span className="text-[#85858b]">Audio</span>
            <span className="font-mono text-[#ededed] tabular-nums">{audioLabel}</span>
          </div>
        </div>

        {/* Format & Quality */}
        {phase !== 'done' && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] text-[#85858b]">Format</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setFormat('mp4')}
                  className={`h-9 rounded-[8px] border text-[13px] font-medium transition-[color,background-color,border-color] duration-140 ease-cutter ${
                    format === 'mp4'
                      ? 'border-white/[0.2] bg-[#2a2a2d] text-[#ededed]'
                      : 'border-white/[0.06] bg-[#141415] text-[#a1a1a6] hover:text-[#ededed]'
                  }`}
                >
                  MP4 (H.264)
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setFormat('gif')}
                  className={`h-9 rounded-[8px] border text-[13px] font-medium transition-[color,background-color,border-color] duration-140 ease-cutter ${
                    format === 'gif'
                      ? 'border-white/[0.2] bg-[#2a2a2d] text-[#ededed]'
                      : 'border-white/[0.06] bg-[#141415] text-[#a1a1a6] hover:text-[#ededed]'
                  }`}
                >
                  GIF
                </button>
              </div>
            </div>

            {format === 'mp4' && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] text-[#85858b]">Quality</span>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'high', label: 'High' },
                      { id: 'balanced', label: 'Balanced' },
                      { id: 'small', label: 'Small' },
                    ] as const
                  ).map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      disabled={isBusy}
                      onClick={() => setQuality(q.id)}
                      className={`h-8 rounded-[8px] border text-[12px] font-medium transition-[color,background-color,border-color] duration-140 ease-cutter ${
                        quality === q.id
                          ? 'border-white/[0.2] bg-[#2a2a2d] text-[#ededed]'
                          : 'border-white/[0.06] bg-[#141415] text-[#a1a1a6] hover:text-[#ededed]'
                      }`}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Progress state */}
        {isBusy && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-[#a1a1a6]">
                {phase === 'uploading' ? 'Preparing clip' : 'Rendering with FFmpeg'}
              </span>
              <span className="font-mono text-[#ededed] tabular-nums">
                {phase === 'uploading' ? '0%' : `${Math.round(progress * 100)}%`}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                style={{ width: `${Math.max(4, Math.round(progress * 100))}%` }}
                className="h-full bg-[#e85d3f] transition-[width] duration-150 ease-cutter"
              />
            </div>
          </div>
        )}

        {/* Done state */}
        {phase === 'done' && result && (
          <div className="rounded-[10px] border border-[#4cc38a]/30 bg-[#4cc38a]/10 p-3 flex items-center gap-3">
            <div className="h-8 w-8 rounded-[8px] bg-[#4cc38a]/20 text-[#4cc38a] flex items-center justify-center shrink-0">
              <Check size={16} strokeWidth={1.75} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium text-[#ededed]">Export ready</div>
              <div className="font-mono text-[12px] text-[#a1a1a6] truncate tabular-nums">
                {result.filename} · {formatBytes(result.outputSize)}
              </div>
            </div>
          </div>
        )}

        {/* Error state */}
        {phase === 'error' && error && (
          <div className="rounded-[10px] border border-[#e5484d]/30 bg-[#e5484d]/10 p-3 flex items-start gap-2.5 text-[12px] text-[#ededed]">
            <AlertCircle size={16} strokeWidth={1.5} className="text-[#e5484d] shrink-0 mt-0.5" />
            <span className="leading-[18px] break-words">{error}</span>
          </div>
        )}

        {/* Actions */}
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={isBusy ? cancelExport : onClose}
            className="h-9 px-3.5 rounded-[8px] border border-white/[0.1] bg-[#232325] hover:bg-[#2b2b2e] disabled:opacity-35 text-[13px] font-medium text-[#ededed] transition-[background-color,opacity] duration-140 ease-cutter"
          >
            {phase === 'done' ? 'Close' : isBusy ? 'Cancel export' : 'Cancel'}
          </button>

          {phase === 'done' && result?.outputPath && window.cutterDesktop ? (
            <>
              <button
                type="button"
                onClick={() => window.cutterDesktop?.showInFolder(result.outputPath!)}
                className="h-9 px-3.5 rounded-[8px] border border-white/[0.1] bg-[#232325] hover:bg-[#2b2b2e] text-[13px] font-medium text-[#ededed] flex items-center gap-2 transition-[background-color,transform] duration-140 ease-cutter active:scale-[0.98]"
              >
                <FolderOpen size={15} strokeWidth={1.5} />
                <span>Show in Explorer</span>
              </button>
              <button
                type="button"
                onClick={() => window.cutterDesktop?.openFile(result.outputPath!)}
                className="h-9 px-4 rounded-[8px] bg-[#ededed] text-[#0f0f10] hover:bg-white text-[13px] font-medium flex items-center gap-2 transition-[background-color,transform] duration-140 ease-cutter active:scale-[0.98]"
              >
                <ExternalLink size={15} strokeWidth={1.5} />
                <span>Open file</span>
              </button>
            </>
          ) : phase === 'done' && result?.jobId ? (
            <button
              type="button"
              onClick={() => triggerBrowserDownload(result.jobId!, result.filename)}
              className="h-9 px-4 rounded-[8px] bg-[#ededed] text-[#0f0f10] hover:bg-white text-[13px] font-medium flex items-center gap-2 transition-[background-color,transform] duration-140 ease-cutter active:scale-[0.98]"
            >
              <Download size={15} strokeWidth={1.5} />
              <span>Download again</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleExport}
              disabled={isBusy || outDuration === 0}
              className="h-9 px-4 rounded-[8px] bg-[#ededed] text-[#0f0f10] hover:bg-white disabled:opacity-40 text-[13px] font-medium flex items-center gap-2 transition-[background-color,opacity,transform] duration-140 ease-cutter active:scale-[0.98]"
            >
              <Download size={15} strokeWidth={1.5} />
              <span>{isBusy ? 'Exporting' : format === 'gif' ? 'Export GIF' : 'Export MP4'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
