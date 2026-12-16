import { useRef, useState, type DragEvent } from 'react';

function hasFiles(e: DragEvent) {
  return Array.from(e.dataTransfer?.types ?? []).includes('Files');
}

/** Drag-and-drop handlers for OS file drops (ignores in-page drags such as page reordering). */
export function useFileDrop(onFiles: (files: File[]) => void, disabled = false) {
  const [isOver, setIsOver] = useState(false);
  const depth = useRef(0);

  const handlers = {
    onDragEnter(e: DragEvent) {
      if (disabled || !hasFiles(e)) return;
      e.preventDefault();
      depth.current += 1;
      setIsOver(true);
    },
    onDragOver(e: DragEvent) {
      if (disabled || !hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave(e: DragEvent) {
      if (disabled || !hasFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setIsOver(false);
    },
    onDrop(e: DragEvent) {
      if (disabled || !hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setIsOver(false);
      const files = Array.from(e.dataTransfer.files);
      if (files.length > 0) onFiles(files);
    },
  };
  return { isOver, handlers };
}
