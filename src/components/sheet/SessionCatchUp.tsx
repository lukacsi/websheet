import { useMemo, useState } from 'react';
import { Button, Menu } from '@mantine/core';
import { IconChevronDown, IconPlus } from '@tabler/icons-react';
import type { useCharacterSheet } from '@/hooks/useCharacterSheet';
import type { NoteEntry, NoteEntryType } from '@/types/character';
import type { NotesAnalysis } from '@/utils/notes-analysis';
import { normalizeEntityTerm } from '@/utils/notes-analysis';
import { readIgnored, visibleCandidates, writeIgnored } from '@/utils/notes-catchup';
import { CODEX_KINDS } from '@/utils/notes-codex';
import { newNote } from '@/utils/notes-workspace';
import { NOTE_TYPE_CONFIG } from './notes-types';
import { NotesAiPanel } from './NotesAiPanel';
import styles from './Codex.module.css';

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * After a session: turn what was written into Codex entries.
 * Free, local name finding first; the existing reviewed AI proposals second.
 */
export function SessionCatchUp({ sheet, session, analysis, scope, active, onAdd, onOpen, onWrite }: {
  sheet: ReturnType<typeof useCharacterSheet>; session: NoteEntry; analysis: NotesAnalysis; scope: string; active: boolean;
  onAdd: (entry: NoteEntry) => void; onOpen: (id: string) => void; onWrite: () => void;
}) {
  const entries = sheet.character.notes.entries;
  const [ignored, setIgnored] = useState(() => readIgnored(scope));
  const [added, setAdded] = useState<string[]>([]);
  const candidates = useMemo(() => visibleCandidates(session.detail, entries, [sheet.character.name], ignored), [session.detail, entries, sheet.character.name, ignored]);
  const known = useMemo(() => {
    const ids = [...new Set((analysis.mentionsBySource[session.id] ?? []).map((mention) => mention.targetId))];
    return ids.map((id) => entries.find((entry) => entry.id === id)).filter((entry): entry is NoteEntry => !!entry && entry.type !== 'session');
  }, [analysis, entries, session.id]);

  function add(name: string, type: NoteEntryType) {
    onAdd(newNote(type, name));
    setAdded((list) => [name, ...list].slice(0, 5));
  }
  function ignore(name: string) {
    const next = [...new Set([...ignored, normalizeEntityTerm(name)])];
    setIgnored(next);
    writeIgnored(scope, next);
  }

  return <section className={styles.entryPage} aria-labelledby="catchup-title">
    <nav className={styles.crumbs} aria-label="Breadcrumb">
      <span>Journal</span><span aria-hidden>/</span>
      <button type="button" onClick={onWrite}>{session.name || 'Untitled session'}</button>
    </nav>
    <header className={styles.entryHead}>
      <span className={styles.kicker}>{dateFormat.format(Date.parse(session.createdAt))}</span>
      <h2 id="catchup-title">Catch up</h2>
      <p className={styles.aka}>Turn what you wrote into Codex entries. Nothing changes until you add it.</p>
    </header>

    <div className={styles.entryColumns}>
      <div className={styles.entryMain}>
        <section aria-labelledby="catchup-names" className={styles.journal}>
          <h3 id="catchup-names">New names in this session <span>{candidates.length}</span></h3>
          <p className={styles.muted}>Capitalised names your Codex doesn&rsquo;t know yet. Found on this device, without AI.</p>
          {candidates.length ? <ul className={styles.candidates}>{candidates.map((candidate) => <li key={candidate.name}>
            <div className={styles.candidateText}><strong>{candidate.name}</strong>{candidate.count > 1 && <small>×{candidate.count}</small>}<span>{candidate.line}</span></div>
            <div className={styles.candidateActions}>
              <Menu withinPortal position="bottom-end"><Menu.Target><Button size="xs" variant="light" color="gold" leftSection={<IconPlus size={14} />} rightSection={<IconChevronDown size={13} />} aria-label={`Add ${candidate.name} to the Codex`}>Add</Button></Menu.Target>
                <Menu.Dropdown><Menu.Label>Add {candidate.name} as</Menu.Label>{CODEX_KINDS.map((type) => { const config = NOTE_TYPE_CONFIG[type]; const Icon = config.icon; return <Menu.Item key={type} leftSection={<Icon size={16} />} onClick={() => add(candidate.name, type)}>{config.label}</Menu.Item>; })}</Menu.Dropdown>
              </Menu>
              <Button size="xs" variant="subtle" aria-label={`Ignore ${candidate.name}`} onClick={() => ignore(candidate.name)}>Ignore</Button>
            </div>
          </li>)}</ul> : <p className={styles.muted}>No new names found. Everything capitalised here is already in the Codex{ignored.length ? ' or ignored' : ''}.</p>}
          {added.length > 0 && <p className={styles.muted} role="status">Added {added.join(', ')}. Save to keep {added.length === 1 ? 'it' : 'them'}.</p>}
          {ignored.length > 0 && <Button size="xs" variant="subtle" className={styles.openAll} onClick={() => { setIgnored([]); writeIgnored(scope, []); }}>Restore {ignored.length} ignored</Button>}
        </section>

        <section className={styles.journal}><NotesAiPanel sheet={sheet} entryId={session.id} active={active} variant="session" /></section>
      </div>
      <aside className={styles.entrySide} aria-label="Already in the Codex">
        <section className={styles.sideBlock}><h3>Already in the Codex <span>{known.length}</span></h3>
          {known.length ? <ul>{known.map((entry) => { const config = NOTE_TYPE_CONFIG[entry.type]; const Icon = config.icon; return <li key={entry.id}>
            <button type="button" onClick={() => onOpen(entry.id)}><Icon size={15} aria-hidden style={{ color: `var(--mantine-color-${config.color}-4)` }} /><span>{entry.name || 'Untitled'}</span><small>{config.label}</small></button>
          </li>; })}</ul> : <p className={styles.muted}>This session doesn&rsquo;t name any Codex entries yet.</p>}
        </section>
      </aside>
    </div>
  </section>;
}
