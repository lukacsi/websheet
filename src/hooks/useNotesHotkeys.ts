import { useEffect } from 'react';

interface NotesHotkeysOptions {
  onFocusTop: () => void;
  enabled?: boolean;
}

/**
 * Notes-tab hotkeys. Mount once at the notes-section level.
 *
 *   `/`   focus top of outline (or create new root sibling)
 *
 * Disabled automatically when a text input/textarea/select is focused
 * (so users can type `/` mid-sentence).
 */
export function useNotesHotkeys({ onFocusTop, enabled = true }: NotesHotkeysOptions) {
  useEffect(() => {
    if (!enabled) return;
    function handler(e: KeyboardEvent) {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t) {
        const tag = t.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) return;
      }
      e.preventDefault();
      onFocusTop();
    }
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onFocusTop, enabled]);
}
