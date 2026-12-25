import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createInitialEdit,
  FULL_CROP,
  type AspectPreset,
  type HealthState,
  type Rotation,
  type TimeRange,
  type VideoMeta,
} from './types';
import { useEditHistory } from './hooks/useEditHistory';
import { clamp, fitCropToAspect, getOrientedSize } from './utils/geometry';
import {
  addRange,
  coversRange,
  findRange,
  getKeptDuration,
  getKeptSegments,
  subtractRange,
} from './utils/ranges';
import { TopBar } from './components/TopBar';
import { DropStage } from './components/DropStage';
import { VideoStage } from './components/VideoStage';
import { TimelineDock } from './components/TimelineDock';
import { InspectorPanel } from './components/InspectorPanel';
import { ExportModal } from './components/ExportModal';

interface LoadedClip {
  key: string;
  file?: File;
  desktopFileId?: string;
  url: string;
  meta: VideoMeta;
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const uploadedCacheRef = useRef<{ key: string; fileId: string } | null>(null);
  const dragDepthRef = useRef(0);

  const [health, setHealth] = useState<HealthState>({
    checked: false,
    ffmpeg: false,
    version: '',
  });
  const [clip, setClip] = useState<LoadedClip | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isLoadingSample, setIsLoadingSample] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [cropMode, setCropMode] = useState(false);
  const [showingOriginal, setShowingOriginal] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [selection, setSelection] = useState<TimeRange | null>(null);

  const {
    edit,
    canUndo,
    canRedo,
    commit,
    beginPreview,
    preview,
    endPreview,
    undo,
    redo,
    resetHistory,
  } = useEditHistory(createInitialEdit(10));

  // Keep latest values accessible inside the playback loop
  const editRef = useRef(edit);
  editRef.current = edit;
  const loopRef = useRef(loop);
  loopRef.current = loop;

  // Check local FFmpeg health once
  useEffect(() => {
    let active = true;
    const req = window.cutterDesktop
      ? window.cutterDesktop.checkHealth()
      : fetch('/api/health').then((r) => r.json() as Promise<{ ffmpeg?: boolean; version?: string }>);

    req
      .then((data) => {
        if (!active) return;
        setHealth({
          checked: true,
          ffmpeg: Boolean(data.ffmpeg),
          version: data.version || '',
        });
      })
      .catch(() => {
        if (!active) return;
        setHealth({ checked: true, ffmpeg: false, version: '' });
      });
    return () => {
      active = false;
    };
  }, []);

  // Revoke previous object URL on clip change / unmount (blob URLs only)
  const clipRef = useRef<LoadedClip | null>(null);
  clipRef.current = clip;
  useEffect(() => {
    return () => {
      if (clipRef.current?.url.startsWith('blob:')) {
        URL.revokeObjectURL(clipRef.current.url);
      }
    };
  }, []);

  const loadDesktopClip = useCallback(
    (loaded: { fileId: string; mediaUrl: string; meta: VideoMeta }) => {
      setLoadError(null);
      if (clipRef.current?.url.startsWith('blob:')) {
        URL.revokeObjectURL(clipRef.current.url);
      }
      uploadedCacheRef.current = null;
      setClip({
        key: loaded.fileId,
        desktopFileId: loaded.fileId,
        url: loaded.mediaUrl,
        meta: loaded.meta,
      });
      setCropMode(false);
      setShowingOriginal(false);
      setExportOpen(false);
      setIsPlaying(false);
      setCurrentTime(0);
      setSelection(null);
      resetHistory(createInitialEdit(loaded.meta.duration || 10));
    },
    [resetHistory],
  );

  // Desktop startup file & second-instance file open support
  useEffect(() => {
    if (!window.cutterDesktop) return;
    window.cutterDesktop.getInitialFile().then((loaded) => {
      if (loaded) loadDesktopClip(loaded);
    });
    const unsub = window.cutterDesktop.onOpenFileEvent((loaded) => {
      loadDesktopClip(loaded);
    });
    return unsub;
  }, [loadDesktopClip]);

  const loadFile = useCallback(
    async (file: File) => {
      setLoadError(null);
      if (window.cutterDesktop) {
        try {
          const filePath = window.cutterDesktop.getPathForFile(file);
          if (filePath) {
            const loaded = await window.cutterDesktop.registerFilePath(filePath);
            loadDesktopClip(loaded);
            return;
          }
        } catch (err) {
          setLoadError(err instanceof Error ? err.message : 'Failed to open video file');
          return;
        }
      }
      if (clipRef.current?.url.startsWith('blob:')) {
        URL.revokeObjectURL(clipRef.current.url);
      }
      const url = URL.createObjectURL(file);
      const key = `${file.name}-${file.size}-${file.lastModified}`;
      uploadedCacheRef.current = null;

      setClip({
        key,
        file,
        url,
        meta: {
          name: file.name,
          size: file.size,
          duration: 0,
          width: 1280,
          height: 720,
          fps: 30,
          hasAudio: true,
        },
      });
      setCropMode(false);
      setShowingOriginal(false);
      setExportOpen(false);
      setIsPlaying(false);
      setCurrentTime(0);
      setSelection(null);
      resetHistory(createInitialEdit(10));
    },
    [loadDesktopClip, resetHistory],
  );

  const handleLoadSample = useCallback(async () => {
    setLoadError(null);
    setIsLoadingSample(true);
    try {
      if (window.cutterDesktop) {
        const loaded = await window.cutterDesktop.loadSampleClip();
        loadDesktopClip(loaded);
        return;
      }
      const res = await fetch('/api/sample');
      if (!res.ok) throw new Error('Could not generate sample clip');
      const blob = await res.blob();
      const file = new File([blob], 'sample-clip.mp4', { type: 'video/mp4' });
      await loadFile(file);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load sample clip');
    } finally {
      setIsLoadingSample(false);
    }
  }, [loadDesktopClip, loadFile]);

  const handleVideoLoaded = useCallback(
    (patch: Partial<VideoMeta>) => {
      setClip((prev) => {
        if (!prev) return prev;
        const duration = patch.duration && patch.duration > 0 ? patch.duration : prev.meta.duration;
        const width = patch.width && patch.width > 0 ? patch.width : prev.meta.width;
        const height = patch.height && patch.height > 0 ? patch.height : prev.meta.height;
        const nextMeta = { ...prev.meta, duration, width, height };
        if (prev.meta.duration === 0 && duration > 0) {
          resetHistory(createInitialEdit(duration));
          setCurrentTime(0);
        }
        return { ...prev, meta: nextMeta };
      });
    },
    [resetHistory],
  );

  // Also probe uploaded audio track silently? We can probe on export, or keep hasAudio true until probed.
  const ensureUploaded = useCallback(async (): Promise<string> => {
    if (!clip) throw new Error('No clip loaded');
    if (clip.desktopFileId) return clip.desktopFileId;
    if (!clip.file) throw new Error('No file data available');
    if (uploadedCacheRef.current && uploadedCacheRef.current.key === clip.key) {
      return uploadedCacheRef.current.fileId;
    }
    const res = await fetch('/api/upload', {
      method: 'POST',
      headers: {
        'Content-Type': clip.file.type || 'video/mp4',
        'X-File-Name': encodeURIComponent(clip.file.name),
      },
      body: clip.file,
    });
    const json = (await res.json()) as {
      fileId?: string;
      probe?: { hasAudio?: boolean; fps?: number; duration?: number; width?: number; height?: number };
      error?: string;
    };
    if (!res.ok || !json.fileId) {
      throw new Error(json.error || 'Upload failed');
    }
    uploadedCacheRef.current = { key: clip.key, fileId: json.fileId };
    if (json.probe) {
      setClip((prev) => {
        if (!prev || prev.key !== clip.key) return prev;
        return {
          ...prev,
          meta: {
            ...prev.meta,
            hasAudio: typeof json.probe?.hasAudio === 'boolean' ? json.probe.hasAudio : prev.meta.hasAudio,
            fps: json.probe?.fps || prev.meta.fps,
          },
        };
      });
    }
    return json.fileId;
  }, [clip]);

  // Sync video playbackRate and volume with edit state (muting happens in the playback loop)
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.playbackRate = clamp(edit.speed, 0.25, 4);
    v.volume = clamp(edit.volume, 0, 1);
  }, [edit.speed, edit.volume, clip?.url]);

  // Plays only the kept parts and applies muted parts. A timer, because animation frames stop while minimized
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !clip) return;

    const tick = () => {
      const t = v.currentTime;
      v.muted = editRef.current.muted || Boolean(findRange(editRef.current.mutes, t));
      if (!v.paused) {
        const kept = getKeptSegments(editRef.current);
        const part = v.ended ? undefined : kept.find((r) => t < r.end - 0.01);
        if (kept.length === 0) {
          v.pause();
        } else if (!part) {
          if (loopRef.current) {
            v.currentTime = kept[0].start;
            setCurrentTime(kept[0].start);
          } else {
            const { end } = kept[kept.length - 1];
            v.pause();
            v.currentTime = end;
            setCurrentTime(end);
            setIsPlaying(false);
          }
        } else if (t < part.start - 0.02) {
          v.currentTime = part.start;
          setCurrentTime(part.start);
        } else {
          setCurrentTime(t);
        }
      }
    };

    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onSeeked = () => setCurrentTime(v.currentTime);
    const onEnded = () => {
      const kept = getKeptSegments(editRef.current);
      if (loopRef.current && kept.length > 0) {
        v.currentTime = kept[0].start;
        v.play().catch(() => {});
      } else {
        setIsPlaying(false);
      }
    };

    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('seeked', onSeeked);
    v.addEventListener('ended', onEnded);
    const timer = window.setInterval(tick, 15);

    return () => {
      window.clearInterval(timer);
      v.removeEventListener('play', onPlay);
      v.removeEventListener('pause', onPause);
      v.removeEventListener('seeked', onSeeked);
      v.removeEventListener('ended', onEnded);
    };
  }, [clip]);

  const seek = useCallback((time: number) => {
    const v = videoRef.current;
    if (!v || !clipRef.current) return;
    const maxD = clipRef.current.meta.duration || v.duration || 0;
    const clamped = clamp(time, 0, Math.max(0, maxD));
    v.currentTime = clamped;
    setCurrentTime(clamped);
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || !clipRef.current) return;
    if (v.paused) {
      const kept = getKeptSegments(editRef.current);
      if (kept.length === 0) return;
      const { start } = kept[0];
      if (v.currentTime < start || v.currentTime >= kept[kept.length - 1].end - 0.04) {
        v.currentTime = start;
        setCurrentTime(start);
      }
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, []);

  const stepFrame = useCallback(
    (dir: -1 | 1) => {
      const v = videoRef.current;
      if (!v || !clipRef.current) return;
      v.pause();
      const fps = clipRef.current.meta.fps || 30;
      const step = 1 / Math.max(15, Math.min(120, fps));
      seek(v.currentTime + dir * step);
    },
    [seek],
  );

  const setInAtPlayhead = useCallback(() => {
    if (!clipRef.current) return;
    const t = videoRef.current?.currentTime ?? currentTime;
    commit((prev) => ({
      ...prev,
      trimStart: clamp(t, 0, Math.max(0, prev.trimEnd - 0.1)),
    }));
  }, [commit, currentTime]);

  const setOutAtPlayhead = useCallback(() => {
    if (!clipRef.current) return;
    const duration = clipRef.current.meta.duration || 10;
    const t = videoRef.current?.currentTime ?? currentTime;
    commit((prev) => ({
      ...prev,
      trimEnd: clamp(t, Math.min(duration, prev.trimStart + 0.1), duration),
    }));
  }, [commit, currentTime]);

  const selectionIsCut = selection !== null && coversRange(edit.cuts, selection);
  const selectionIsMuted = selection !== null && coversRange(edit.mutes, selection);
  // Never allow cutting the whole clip away
  const canCut =
    selection !== null &&
    (selectionIsCut || getKeptDuration({ ...edit, cuts: addRange(edit.cuts, selection) }) >= 0.1);

  const toggleCut = useCallback(() => {
    if (!selection || !canCut) return;
    commit((prev) => ({
      ...prev,
      cuts: (selectionIsCut ? subtractRange : addRange)(prev.cuts, selection),
    }));
    setSelection(null);
  }, [selection, canCut, selectionIsCut, commit]);

  /** Mutes the selected part, or the whole clip when nothing is selected */
  const toggleMute = useCallback(() => {
    if (!clipRef.current?.meta.hasAudio) return;
    commit((prev) =>
      selection
        ? { ...prev, mutes: (selectionIsMuted ? subtractRange : addRange)(prev.mutes, selection) }
        : { ...prev, muted: !prev.muted },
    );
    setSelection(null);
  }, [selection, selectionIsMuted, commit]);

  const nudgeTrim = useCallback(
    (edge: 'in' | 'out', delta: number) => {
      if (!clipRef.current) return;
      const duration = clipRef.current.meta.duration || 10;
      if (edge === 'in') {
        const nextVal = clamp(editRef.current.trimStart + delta, 0, Math.max(0, editRef.current.trimEnd - 0.1));
        commit((prev) => ({ ...prev, trimStart: Math.round(nextVal * 100) / 100 }));
        seek(nextVal);
      } else {
        const nextVal = clamp(editRef.current.trimEnd + delta, Math.min(duration, editRef.current.trimStart + 0.1), duration);
        commit((prev) => ({ ...prev, trimEnd: Math.round(nextVal * 100) / 100 }));
        seek(nextVal);
      }
    },
    [commit, seek],
  );

  const selectAspect = useCallback(
    (preset: AspectPreset) => {
      if (!clipRef.current) return;
      commit((prev) => {
        const oriented = getOrientedSize(clipRef.current!.meta.width, clipRef.current!.meta.height, prev.rotate);
        const nextCrop = fitCropToAspect(preset, oriented.w, oriented.h);
        return {
          ...prev,
          aspectPreset: preset,
          crop: nextCrop,
        };
      });
      if (preset !== 'free') {
        setCropMode(true);
      }
    },
    [commit],
  );

  const rotateBy = useCallback(
    (delta: -90 | 90) => {
      commit((prev) => {
        const nextRotate = (((prev.rotate + delta) % 360) + 360) % 360 as Rotation;
        return {
          ...prev,
          rotate: nextRotate,
          crop: { ...FULL_CROP },
          aspectPreset: 'free',
          panX: 0,
          panY: 0,
        };
      });
    },
    [commit],
  );

  // Global drag & drop handlers so users can drop an MP4 anywhere at any time
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDragOver(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setIsDragOver(false);
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDragOver(false);
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      if (!file.type.startsWith('video/') && !/\.(mp4|mov|webm|m4v|mkv)$/i.test(file.name)) {
        setLoadError('Drop an MP4, MOV, or WebM video file');
        return;
      }
      loadFile(file);
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [loadFile]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'Escape') {
        // The export dialog handles Escape itself, it must stay open while rendering
        if (exportOpen) return;
        if (cropMode) setCropMode(false);
        else setSelection(null);
        return;
      }

      if (!clipRef.current || exportOpen) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }

      if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === ',') {
        e.preventDefault();
        stepFrame(-1);
      } else if (e.key === '.') {
        e.preventDefault();
        stepFrame(1);
      } else if (e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setInAtPlayhead();
      } else if (e.key.toLowerCase() === 'o') {
        e.preventDefault();
        setOutAtPlayhead();
      } else if (e.key.toLowerCase() === 'l') {
        e.preventDefault();
        setLoop((prev) => !prev);
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleMute();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        toggleCut();
      } else if (e.key.toLowerCase() === 'c') {
        e.preventDefault();
        setCropMode((prev) => !prev);
      } else if (e.key === 'Enter' && cropMode) {
        e.preventDefault();
        setCropMode(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exportOpen, cropMode, togglePlay, stepFrame, setInAtPlayhead, setOutAtPlayhead, undo, redo, toggleCut, toggleMute]);

  const openFilePicker = async () => {
    if (window.cutterDesktop) {
      try {
        const loaded = await window.cutterDesktop.openFileDialog();
        if (loaded) loadDesktopClip(loaded);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Could not open video');
      }
      return;
    }
    fileInputRef.current?.click();
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[#141415] text-[#ededed] overflow-hidden relative">
      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/quicktime,video/webm,video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) loadFile(f);
          e.target.value = '';
        }}
      />

      <TopBar
        meta={clip?.meta ?? null}
        health={health}
        canUndo={canUndo}
        canRedo={canRedo}
        showingOriginal={showingOriginal}
        onUndo={undo}
        onRedo={redo}
        onToggleOriginal={setShowingOriginal}
        onOpenClip={openFilePicker}
        onExportClick={() => setExportOpen(true)}
        onLogoClick={() => {
          if (cropMode) setCropMode(false);
        }}
      />

      {!clip ? (
        <DropStage
          isDragOver={isDragOver}
          isLoadingSample={isLoadingSample}
          error={loadError}
          onChooseFile={openFilePicker}
          onLoadSample={handleLoadSample}
        />
      ) : (
        <div className="flex-1 min-h-0 flex flex-col">
          {/* Main workspace row: stage + inspector */}
          <div className="flex-1 min-h-0 flex">
            <VideoStage
              videoRef={videoRef}
              src={clip.url}
              meta={clip.meta}
              edit={edit}
              cropMode={cropMode}
              showingOriginal={showingOriginal}
              isPlaying={isPlaying}
              onTogglePlay={togglePlay}
              onToggleCropMode={setCropMode}
              onBeginPreview={beginPreview}
              onPreviewEdit={preview}
              onEndPreview={endPreview}
              onResetZoom={() => commit((prev) => ({ ...prev, zoom: 1, panX: 0, panY: 0 }))}
              onVideoLoaded={handleVideoLoaded}
            />

            <InspectorPanel
              meta={clip.meta}
              edit={edit}
              cropMode={cropMode}
              onToggleCropMode={setCropMode}
              onSelectAspect={selectAspect}
              onResetCrop={() =>
                commit((prev) => ({ ...prev, crop: { ...FULL_CROP }, aspectPreset: 'free' }))
              }
              onResetTrim={() =>
                commit((prev) => ({ ...prev, trimStart: 0, trimEnd: clip.meta.duration || prev.trimEnd }))
              }
              onResetZoom={() => commit((prev) => ({ ...prev, zoom: 1, panX: 0, panY: 0 }))}
              onRotate={rotateBy}
              onFlipH={() => commit((prev) => ({ ...prev, flipH: !prev.flipH }))}
              onFlipV={() => commit((prev) => ({ ...prev, flipV: !prev.flipV }))}
              onSetSpeed={(speed) => commit((prev) => ({ ...prev, speed }))}
              onToggleMute={() => commit((prev) => ({ ...prev, muted: !prev.muted }))}
              onNudgeTrim={nudgeTrim}
              onCommitEdit={commit}
              onBeginPreview={beginPreview}
              onPreviewEdit={preview}
              onEndPreview={endPreview}
              onResetAll={() => {
                commit(createInitialEdit(clip.meta.duration || 10));
                setSelection(null);
                setCropMode(false);
                seek(0);
              }}
            />
          </div>

          {/* Bottom timeline dock */}
          <TimelineDock
            src={clip.url}
            duration={clip.meta.duration || 10}
            currentTime={currentTime}
            edit={edit}
            isPlaying={isPlaying}
            loop={loop}
            hasAudio={clip.meta.hasAudio}
            onTogglePlay={togglePlay}
            onStepFrame={stepFrame}
            onToggleLoop={() => setLoop((prev) => !prev)}
            onToggleMute={() => commit((prev) => ({ ...prev, muted: !prev.muted }))}
            onSeek={seek}
            selection={selection}
            selectionIsCut={selectionIsCut}
            selectionIsMuted={selectionIsMuted}
            canCut={canCut}
            onSelect={setSelection}
            onToggleCut={toggleCut}
            onToggleSelectionMute={toggleMute}
            onSetIn={setInAtPlayhead}
            onSetOut={setOutAtPlayhead}
            onResetTrim={() =>
              commit((prev) => ({ ...prev, trimStart: 0, trimEnd: clip.meta.duration || prev.trimEnd }))
            }
            onBeginPreview={beginPreview}
            onPreviewEdit={preview}
            onEndPreview={endPreview}
          />
        </div>
      )}

      {/* Global drag overlay when a clip is already loaded */}
      {clip && isDragOver && (
        <div className="pointer-events-none fixed inset-0 z-40 bg-[#0f0f10]/80 flex items-center justify-center p-8">
          <div className="rounded-[16px] border border-[#e85d3f] bg-[#19191b] px-10 py-8 text-center">
            <div className="text-[18px] font-medium text-[#ededed]">Drop to replace current clip</div>
            <div className="mt-1 font-mono text-[12px] text-[#a1a1a6]">MP4, MOV, WebM</div>
          </div>
        </div>
      )}

      {clip && (
        <ExportModal
          open={exportOpen}
          meta={clip.meta}
          edit={edit}
          desktopFileId={clip.desktopFileId}
          onClose={() => setExportOpen(false)}
          ensureUploaded={ensureUploaded}
        />
      )}
    </div>
  );
}
