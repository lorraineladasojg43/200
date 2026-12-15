import React from 'react';

interface UndoRedoControlsProps {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  disabled?: boolean;
  compact?: boolean;
  stopPropagation?: boolean;
  undoTitle?: string;
  redoTitle?: string;
}

export const UndoRedoControls: React.FC<UndoRedoControlsProps> = ({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  disabled = false,
  compact = false,
  stopPropagation = false,
  undoTitle = 'برگشت به حرکت قبلی (Undo)',
  redoTitle = 'رفتن به حرکت بعدی (Redo)',
}) => {
  return (
    <>
      <button
        type="button"
        className={`btn-copy btn-undo-redo ${compact ? 'is-compact' : ''}`}
        disabled={disabled || !canUndo}
        onClick={(e) => {
          if (stopPropagation) e.stopPropagation();
          onUndo();
        }}
        title={undoTitle}
      >
        ↩️ بازگشت
      </button>
      <button
        type="button"
        className={`btn-copy btn-undo-redo ${compact ? 'is-compact' : ''}`}
        disabled={disabled || !canRedo}
        onClick={(e) => {
          if (stopPropagation) e.stopPropagation();
          onRedo();
        }}
        title={redoTitle}
      >
        ↪️ جلو
      </button>
    </>
  );
};
