import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { persistWorkspaceView, readWorkspaceView, type WorkspaceView } from '@/utils/notes-workspace';
import type { NoteEntry } from '@/types/character';

export function useNotesWorkspaceView(scope: string, entries: NoteEntry[]) {
  const [view, setView] = useState(() => readWorkspaceView(scope, entries));
  const [warning, setWarning] = useState('');
  const bound = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (bound.current === scope) return;
    const previous = bound.current;
    bound.current = scope;
    const migrating = previous?.startsWith('new:') && scope.startsWith('character:');
    const next = previous === null || migrating ? view : readWorkspaceView(scope, entries);
    setView(next);
    setWarning(persistWorkspaceView(scope, next, undefined, migrating ? previous ?? undefined : undefined));
  }, [scope, view, entries]);

  useEffect(() => {
    if (!view.capture.trim()) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [view.capture]);

  function change(patch: Partial<WorkspaceView>) {
    setView((current) => {
      const next = { ...current, ...patch };
      setWarning(persistWorkspaceView(scope, next));
      return next;
    });
  }
  return { view, change, warning };
}
