import { useCallback, useRef, useState } from 'react';
import type { EditState } from '../types';

const MAX_HISTORY = 60;

export function useEditHistory(initial: EditState) {
  const [state, setState] = useState<EditState>(initial);
  const [pastCount, setPastCount] = useState(0);
  const [futureCount, setFutureCount] = useState(0);

  const pastRef = useRef<EditState[]>([]);
  const futureRef = useRef<EditState[]>([]);
  const currentRef = useRef<EditState>(initial);
  const dragSnapshotRef = useRef<EditState | null>(null);

  const syncCounts = () => {
    setPastCount(pastRef.current.length);
    setFutureCount(futureRef.current.length);
  };

  const resetHistory = useCallback((next: EditState) => {
    pastRef.current = [];
    futureRef.current = [];
    dragSnapshotRef.current = null;
    currentRef.current = next;
    setState(next);
    syncCounts();
  }, []);

  /** Immediate commit (button click, toggle, keyboard shortcut) */
  const commit = useCallback((updater: EditState | ((prev: EditState) => EditState)) => {
    const prev = currentRef.current;
    const next = typeof updater === 'function' ? updater(prev) : updater;
    if (Object.is(prev, next)) return;

    pastRef.current = [...pastRef.current.slice(-(MAX_HISTORY - 1)), prev];
    futureRef.current = [];
    currentRef.current = next;
    setState(next);
    syncCounts();
  }, []);

  /** Capture start state before a continuous drag (slider, handle, pan) */
  const beginPreview = useCallback(() => {
    if (!dragSnapshotRef.current) {
      dragSnapshotRef.current = currentRef.current;
    }
  }, []);

  /** Live preview update during drag without polluting history */
  const preview = useCallback((updater: EditState | ((prev: EditState) => EditState)) => {
    const prev = currentRef.current;
    const next = typeof updater === 'function' ? updater(prev) : updater;
    currentRef.current = next;
    setState(next);
  }, []);

  /** Commit the drag snapshot captured in beginPreview */
  const endPreview = useCallback(() => {
    const snap = dragSnapshotRef.current;
    dragSnapshotRef.current = null;
    if (!snap) return;
    if (JSON.stringify(snap) === JSON.stringify(currentRef.current)) return;

    pastRef.current = [...pastRef.current.slice(-(MAX_HISTORY - 1)), snap];
    futureRef.current = [];
    syncCounts();
  }, []);

  const undo = useCallback(() => {
    if (pastRef.current.length === 0) return;
    const previous = pastRef.current[pastRef.current.length - 1];
    pastRef.current = pastRef.current.slice(0, -1);
    futureRef.current = [currentRef.current, ...futureRef.current.slice(0, MAX_HISTORY - 1)];
    currentRef.current = previous;
    setState(previous);
    syncCounts();
  }, []);

  const redo = useCallback(() => {
    if (futureRef.current.length === 0) return;
    const next = futureRef.current[0];
    futureRef.current = futureRef.current.slice(1);
    pastRef.current = [...pastRef.current.slice(-(MAX_HISTORY - 1)), currentRef.current];
    currentRef.current = next;
    setState(next);
    syncCounts();
  }, []);

  return {
    edit: state,
    canUndo: pastCount > 0,
    canRedo: futureCount > 0,
    commit,
    beginPreview,
    preview,
    endPreview,
    undo,
    redo,
    resetHistory,
  };
}
