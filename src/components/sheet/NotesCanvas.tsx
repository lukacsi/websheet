import { useLayoutEffect, useRef } from 'react';
import { Button, Group, Popover, SegmentedControl, Stack, Text, TextInput } from '@mantine/core';
import type { NoteEntry } from '@/types/character';
import type { MentionSpan } from '@/utils/notes-analysis';
import type { WorkspaceView } from '@/utils/notes-workspace';
import { NotesMarkdown } from './NotesMarkdown';
import { NOTE_TYPE_CONFIG } from './notes-types';
import styles from './NotesWorkspace.module.css';

export function NotesCanvas({ entry, text, sourceId, spans, entryIds, view, active, onView, onBody, onName, onOpen, onWritingFocus, onToggleContext }: {
  entry: NoteEntry | undefined; text: string; sourceId: string; spans: MentionSpan[]; entryIds: Set<string>;
  view: WorkspaceView; active: boolean; onView: (patch: Partial<WorkspaceView>) => void;
  onBody: (body: string) => void; onName: (name: string) => void; onOpen: (id: string) => void;
  onWritingFocus: () => void; onToggleContext: () => void;
}) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const position = view.positions[sourceId];
  useLayoutEffect(() => {
    const element = editor.current;
    if (element) {
      element.setSelectionRange(position?.start ?? 0, position?.end ?? 0);
      element.scrollTop = position?.scroll ?? 0;
    }
    if (preview.current) preview.current.scrollTop = view.positions[`preview:${sourceId}`]?.scroll ?? 0;
    // Positions are restored on navigation, not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId, view.mode, active]);
  function remember(element: HTMLTextAreaElement) {
    onView({ positions: { ...view.positions, [sourceId]: { start: element.selectionStart, end: element.selectionEnd, scroll: element.scrollTop } } });
  }
  function insert(before: string, after = '') {
    const element = editor.current;
    if (!element) return;
    const start = element.selectionStart;
    const end = element.selectionEnd;
    onBody(`${text.slice(0, start)}${before}${text.slice(start, end)}${after}${text.slice(end)}`);
    requestAnimationFrame(() => { element.focus(); element.setSelectionRange(start + before.length, end + before.length); remember(element); });
  }
  return <section className={styles.canvas} aria-label="Note canvas">
    <div className={styles.canvasHeader}>
       <Group gap="xs" className={styles.canvasTitleRow}>
       <Text span size="xs" c="parchment.3" className={styles.canvasKind} aria-label="Entry kind">{entry ? NOTE_TYPE_CONFIG[entry.type].label : 'Quick notes'}{entry?.type==='session' ? ' log' : ''}</Text>
      {entry ? <TextInput className={styles.titleField} aria-label="Entry title" value={entry.name} onChange={(event) => onName(event.currentTarget.value)} variant="unstyled" classNames={{ input: styles.title }} />
         : <h2 className={styles.title}>General scratchpad</h2>}
       <Button variant="subtle" px="xs" className={styles.focusButton} onClick={onWritingFocus}>Focus writing</Button>
      </Group>
       <Group gap="xs" wrap="nowrap" className={styles.canvasTools}>
         <Button className={styles.connectionsButton} variant="subtle" px="xs" aria-label={view.context?'Hide context':'Show context'} aria-expanded={view.context} onClick={onToggleContext}>Connections</Button>
         <Popover position="bottom" withArrow returnFocus={false}>
          <Popover.Target><Button variant="subtle" px="xs" disabled={view.mode === 'preview'} aria-label="Markdown formatting">Format</Button></Popover.Target>
          <Popover.Dropdown><Stack gap="xs"><Text size="xs">{entry?.type ?? 'Notes'} · Markdown</Text><Group gap="xs"><Button variant="subtle" onClick={() => insert('**', '**')}>Bold</Button><Button variant="subtle" onClick={() => insert('\n## ')}>Heading</Button><Button variant="subtle" onClick={() => insert('\n- [ ] ')}>Task</Button></Group></Stack></Popover.Dropdown>
        </Popover>
        <SegmentedControl aria-label="Canvas view" value={view.mode} onChange={(mode) => { if (mode === 'write' || mode === 'split' || mode === 'preview') onView({ mode }); }} data={[{ value: 'write', label: 'Write' }, { value: 'split', label: 'Split' }, { value: 'preview', label: 'Read' }]} />
      </Group>
    </div>
    <div className={`${styles.panes} ${view.mode === 'split' ? styles.split : ''}`}>
      {view.mode !== 'preview' && <div className={styles.pane}><Text component="label" htmlFor="notes-markdown" size="sm" c="parchment.4" className={styles.paneLabel}>Notes</Text>
        <textarea id="notes-markdown" ref={editor} className={styles.editor} value={text} spellCheck placeholder={entry?.type==='session' ? 'What happened at the table?' : 'Write your notes here…'}
          onChange={(event) => { onBody(event.currentTarget.value); remember(event.currentTarget); }} onSelect={(event) => { if (document.activeElement === event.currentTarget) remember(event.currentTarget); }} onScroll={(event) => remember(event.currentTarget)} />
      </div>}
      {view.mode !== 'write' && <div className={styles.pane}><Text size="sm" c="parchment.4" className={styles.paneLabel}>Reading view · names become links</Text>
        <div ref={preview} role="region" aria-label="Reading view" tabIndex={0} className={styles.preview} onScroll={(event) => onView({ positions: { ...view.positions, [`preview:${sourceId}`]: { start: 0, end: 0, scroll: event.currentTarget.scrollTop } } })}>
          <NotesMarkdown text={text} spans={spans} entryIds={entryIds} onOpen={onOpen} />
        </div>
      </div>}
    </div>
    <Text size="sm" c="parchment.4" className={styles.footer}>{text.trim() ? text.trim().split(/\s+/u).length.toLocaleString() : 0} words</Text>
  </section>;
}
