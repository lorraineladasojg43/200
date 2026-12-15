import { useEffect, useRef, useState } from 'react';

export interface SnapshotHistoryOptions<T> {
  snapshot: T;
  applySnapshot: (snap: T) => void;
  isEqual: (a: T, b: T) => boolean;
  isImmediateChange?: (prevCommitted: T, nextSnap: T) => boolean;
  debounceMs?: number;
  maxHistory?: number;
}

export interface SnapshotHistoryApi<T> {
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  clearHistory: (baseSnapshot?: T) => void;
}

export function useSnapshotHistory<T>({
  snapshot,
  applySnapshot,
  isEqual,
  isImmediateChange,
  debounceMs = 450,
  maxHistory = 40,
}: SnapshotHistoryOptions<T>): SnapshotHistoryApi<T> {
  const undoStackRef = useRef<T[]>([]);
  const redoStackRef = useRef<T[]>([]);
  const committedSnapRef = useRef<T>(snapshot);
  const lastSeenSnapRef = useRef<T>(snapshot);
  const latestSnapRef = useRef<T>(snapshot);
  latestSnapRef.current = snapshot;

  const isApplyingRef = useRef<boolean>(false);
  const timerRef = useRef<number | null>(null);

  const [canUndo, setCanUndo] = useState<boolean>(false);
  const [canRedo, setCanRedo] = useState<boolean>(false);

  const syncFlags = () => {
    setCanUndo(undoStackRef.current.length > 0 || timerRef.current !== null);
    setCanRedo(redoStackRef.current.length > 0);
  };

  useEffect(() => {
    if (isApplyingRef.current) {
      isApplyingRef.current = false;
      committedSnapRef.current = snapshot;
      lastSeenSnapRef.current = snapshot;
      syncFlags();
      return;
    }

    if (isEqual(lastSeenSnapRef.current, snapshot)) {
      return;
    }
    lastSeenSnapRef.current = snapshot;

    if (isEqual(committedSnapRef.current, snapshot)) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      syncFlags();
      return;
    }

    const immediate = isImmediateChange
      ? isImmediateChange(committedSnapRef.current, snapshot)
      : false;

    if (immediate) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      undoStackRef.current.push(committedSnapRef.current);
      if (undoStackRef.current.length > maxHistory) {
        undoStackRef.current.shift();
      }
      redoStackRef.current = [];
      committedSnapRef.current = snapshot;
      syncFlags();
    } else {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (!isEqual(committedSnapRef.current, latestSnapRef.current)) {
          undoStackRef.current.push(committedSnapRef.current);
          if (undoStackRef.current.length > maxHistory) {
            undoStackRef.current.shift();
          }
          redoStackRef.current = [];
          committedSnapRef.current = latestSnapRef.current;
        }
        syncFlags();
      }, debounceMs);
      setCanUndo(true);
    }
  });

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const undo = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
      redoStackRef.current.push(latestSnapRef.current);
      const target = committedSnapRef.current;
      isApplyingRef.current = true;
      applySnapshot(target);
      return;
    }
    if (!undoStackRef.current.length) return;
    const prevSnap = undoStackRef.current.pop()!;
    redoStackRef.current.push(latestSnapRef.current);
    isApplyingRef.current = true;
    applySnapshot(prevSnap);
  };

  const redo = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!redoStackRef.current.length) return;
    const nextSnap = redoStackRef.current.pop()!;
    undoStackRef.current.push(latestSnapRef.current);
    if (undoStackRef.current.length > maxHistory) {
      undoStackRef.current.shift();
    }
    isApplyingRef.current = true;
    applySnapshot(nextSnap);
  };

  const clearHistory = (baseSnapshot?: T) => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    undoStackRef.current = [];
    redoStackRef.current = [];
    if (baseSnapshot !== undefined) {
      committedSnapRef.current = baseSnapshot;
      lastSeenSnapRef.current = baseSnapshot;
    } else {
      committedSnapRef.current = latestSnapRef.current;
      lastSeenSnapRef.current = latestSnapRef.current;
    }
    setCanUndo(false);
    setCanRedo(false);
  };

  return { canUndo, canRedo, undo, redo, clearHistory };
}
