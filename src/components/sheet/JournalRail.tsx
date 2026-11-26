import { useMemo, useState, type KeyboardEvent } from 'react';
import { Button, Textarea } from '@mantine/core';
import { IconArrowRight, IconNotebook } from '@tabler/icons-react';
import type { CharacterNotes } from '@/types/character';
import { analyzeNotes } from '@/utils/notes-analysis';
import { captureNote } from '@/utils/notes-workspace';
import { currentSessionId, recentLines } from '@/utils/journal-rail';
import { NOTE_TYPE_CONFIG } from './notes-types';
import styles from './JournalRail.module.css';

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

export interface JournalRailProps {
  notes: CharacterNotes;
  scope: string | null;
  onNotesChange: (notes: CharacterNotes) => void;
  /** Open one entry in the Notes tab. */
  onOpen: (id: string) => void;
  /** Called after a successful capture (the phone sheet closes itself). */
  onCaptured?: () => void;
  /** Focus the capture box on mount (phone sheet). */
  autoFocus?: boolean;
}

export function JournalRail({ notes, scope, onNotesChange, onOpen, onCaptured, autoFocus }: JournalRailProps) {
  const [text, setText] = useState('');
  const sessionId = currentSessionId(notes, scope);
  const session = notes.entries.find((entry) => entry.id === sessionId);
  const analysis = useMemo(() => analyzeNotes(notes), [notes]);
  const mentioned = useMemo(() => {
    if (!session) return [];
    const ids = [...new Set((analysis.mentionsBySource[session.id] ?? []).map((mention) => mention.targetId))];
    return ids.map((id) => notes.entries.find((entry) => entry.id === id)).filter((entry) => !!entry && entry.type !== 'session');
  }, [analysis, notes.entries, session]);
  const lines = session ? recentLines(session.detail) : [];

  function capture() {
    const result = captureNote(notes, text, session?.id ?? null, false);
    if (!result) return;
    onNotesChange(result.notes);
    setText('');
    onCaptured?.();
  }
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      capture();
    }
  }

  return <section className={styles.rail} aria-label="Session journal">
    <header className={styles.head}>
      <span className={styles.eyebrow}>{session ? 'Current session' : 'No session yet'}</span>
      {session
        ? <button type="button" className={styles.title} onClick={() => onOpen(session.id)}>{session.name || 'Untitled session'}<time>{dateFormat.format(Date.parse(session.createdAt))}</time></button>
        : <p className={styles.muted}>Your first note starts a session log.</p>}
    </header>

    <div className={styles.capture}>
      <Textarea
        id="journal-rail-capture"
        aria-label={session ? `Add to ${session.name || 'current session'}` : 'Start a session log'}
        placeholder="What happened? Enter to add, Shift+Enter for a new line"
        autosize minRows={2} maxRows={6}
        value={text}
        data-autofocus={autoFocus || undefined}
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={onKeyDown}
      />
      <Button size="xs" color="gold" disabled={!text.trim()} onClick={capture}>{session ? 'Add to session' : 'Start session'}</Button>
    </div>

    {lines.length > 0 && <ol className={styles.lines} aria-label="Latest lines">
      {lines.map((line, index) => <li key={`${index}:${line}`}>{line}</li>)}
    </ol>}

    {mentioned.length > 0 && <div className={styles.block}>
      <h3 className={styles.blockTitle}>In this session <span>{mentioned.length}</span></h3>
      <ul className={styles.entities}>
        {mentioned.map((entry) => {
          const config = NOTE_TYPE_CONFIG[entry!.type];
          const Icon = config.icon;
          return <li key={entry!.id}><button type="button" onClick={() => onOpen(entry!.id)}>
            <Icon size={15} aria-hidden style={{ color: `var(--mantine-color-${config.color}-4)` }} />
            <span>{entry!.name}</span><small>{config.label}</small>
          </button></li>;
        })}
      </ul>
    </div>}

    {session && <Button variant="subtle" size="xs" leftSection={<IconNotebook size={15} />} rightSection={<IconArrowRight size={14} />} className={styles.openAll} onClick={() => onOpen(session.id)}>Open in Notes</Button>}
  </section>;
}
