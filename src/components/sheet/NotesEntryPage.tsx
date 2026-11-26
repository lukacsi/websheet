import { useMemo } from 'react';
import { Badge, Button, Checkbox } from '@mantine/core';
import { IconArrowLeft, IconPencil, IconTrash } from '@tabler/icons-react';
import type { NoteEntry } from '@/types/character';
import type { NotesAnalysis } from '@/utils/notes-analysis';
import { codexBacklinks, sessionAppearances } from '@/utils/notes-codex';
import { isHierarchyKind } from '@/utils/notes-parity';
import { NotesMarkdown } from './NotesMarkdown';
import { NOTE_TYPE_CONFIG } from './notes-types';
import styles from './Codex.module.css';

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function EntryLinks({ title, ids, entries, onOpen }: { title: string; ids: string[]; entries: NoteEntry[]; onOpen: (id: string) => void }) {
  const found = [...new Set(ids)].map((id) => entries.find((entry) => entry.id === id)).filter((entry): entry is NoteEntry => !!entry);
  if (!found.length) return null;
  return <section className={styles.sideBlock}><h3>{title} <span>{found.length}</span></h3>
    <ul>{found.map((entry) => { const config = NOTE_TYPE_CONFIG[entry.type]; const Icon = config.icon; return <li key={entry.id}>
      <button type="button" onClick={() => onOpen(entry.id)}><Icon size={15} aria-hidden style={{ color: `var(--mantine-color-${config.color}-4)` }} /><span>{entry.name || 'Untitled'}</span><small>{config.label}</small></button>
    </li>; })}</ul>
  </section>;
}

/** Read-first page for one Codex entry: what you wrote, and every session that names it. */
export function NotesEntryPage({ entry, entries, analysis, entryIds, backLabel, onBack, onCodex, onOpen, onEdit, onPatch, onDelete }: {
  entry: NoteEntry; entries: NoteEntry[]; analysis: NotesAnalysis; entryIds: Set<string>;
  backLabel: string | null; onBack: () => void; onCodex: (kind?: string) => void; onOpen: (id: string) => void;
  onEdit: () => void; onPatch: (patch: Partial<NoteEntry>) => void; onDelete: () => void;
}) {
  const config = NOTE_TYPE_CONFIG[entry.type];
  const Icon = config.icon;
  const appearances = useMemo(() => sessionAppearances(entry.id, entries, analysis), [entry.id, entries, analysis]);
  const mentionedBy = useMemo(() => codexBacklinks(entry.id, entries, analysis).map((item) => item.id), [entry.id, entries, analysis]);
  const mentions = (analysis.mentionsBySource[entry.id] ?? []).map((mention) => mention.targetId).filter((id) => id !== entry.id);
  const links = entry.links ?? [];
  const parents = entries.filter((other) => other.links?.some((link) => link.targetId === entry.id && isHierarchyKind(link.kind))).map((other) => other.id);
  const children = links.filter((link) => isHierarchyKind(link.kind)).map((link) => link.targetId);
  const related = [...links.filter((link) => !isHierarchyKind(link.kind)).map((link) => link.targetId),
    ...entries.filter((other) => other.id !== entry.id && other.links?.some((link) => link.targetId === entry.id && !isHierarchyKind(link.kind))).map((other) => other.id)];
  const name = entry.name || 'Untitled';

  return <article className={styles.entryPage} aria-labelledby="codex-entry-title">
    <nav className={styles.crumbs} aria-label="Breadcrumb">
      <button type="button" onClick={() => onCodex()}>Codex</button><span aria-hidden>/</span>
      <button type="button" onClick={() => onCodex(entry.type)}>{entry.type === 'quest' ? 'Quest board' : config.plural}</button>
      {backLabel && <Button variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />} className={styles.back} onClick={onBack}>Back to {backLabel}</Button>}
    </nav>
    <header className={styles.entryHead}>
      <span className={styles.cardKind} style={{ color: `var(--mantine-color-${config.color}-4)` }}><Icon size={15} aria-hidden />{config.label}</span>
      <h2 id="codex-entry-title">{name}</h2>
      {!!entry.aliases?.length && <p className={styles.aka}>Also called {entry.aliases.join(', ')}</p>}
      <div className={styles.entryActions}>
        <Button color="gold" variant="light" leftSection={<IconPencil size={15} />} onClick={onEdit}>Edit</Button>
        {entry.type === 'quest' && <Checkbox label="Quest done" checked={entry.checked ?? false} onChange={(event) => onPatch({ checked: event.currentTarget.checked })} />}
        {(entry.tags ?? []).filter((tag) => tag !== entry.type).map((tag) => <Badge key={tag} variant="default" size="sm">{tag}</Badge>)}
        <Button variant="subtle" color="bloodRed" size="xs" leftSection={<IconTrash size={14} />} className={styles.delete} onClick={onDelete}>Delete…</Button>
      </div>
    </header>
    <div className={styles.entryColumns}>
      <div className={styles.entryMain}>
        <section aria-label="Notes" className={styles.prose}>
          {entry.detail.trim()
            ? <NotesMarkdown text={entry.detail} spans={analysis.spansBySource[entry.id] ?? []} entryIds={entryIds} onOpen={onOpen} />
            : <p className={styles.muted}>Nothing written about {name} yet. <Button variant="subtle" size="xs" onClick={onEdit}>Start writing</Button></p>}
        </section>
        <section aria-labelledby="codex-journal-heading" className={styles.journal}>
          <h3 id="codex-journal-heading">In the journal <span>{appearances.length} {appearances.length === 1 ? 'session' : 'sessions'}</span></h3>
          {appearances.length ? <ol className={styles.timeline}>{appearances.map(({ session, lines }) => <li key={session.id}>
            <button type="button" className={styles.timelineHead} onClick={() => onOpen(session.id)}>
              <strong>{session.name || 'Untitled session'}</strong><time>{dateFormat.format(Date.parse(session.createdAt))}</time>
            </button>
            <ul className={styles.excerpts}>{lines.slice(0, 4).map((line) => <li key={line}>{line}</li>)}</ul>
            {lines.length > 4 && <small className={styles.muted}>+{lines.length - 4} more lines</small>}
          </li>)}</ol>
            : <p className={styles.muted}>No session mentions {name} yet. Write the name{entry.aliases?.length ? ' or an alias' : ''} in a session log and it shows up here.</p>}
        </section>
      </div>
      <aside className={styles.entrySide} aria-label="Connections">
        <EntryLinks title="Part of" ids={parents} entries={entries} onOpen={onOpen} />
        <EntryLinks title="Contains" ids={children} entries={entries} onOpen={onOpen} />
        <EntryLinks title="Related" ids={related} entries={entries} onOpen={onOpen} />
        <EntryLinks title="Mentioned by" ids={mentionedBy} entries={entries} onOpen={onOpen} />
        <EntryLinks title="Mentions" ids={mentions} entries={entries} onOpen={onOpen} />
        {!parents.length && !children.length && !related.length && !mentionedBy.length && !mentions.length && <p className={styles.muted}>No connections yet. Names you write in other entries link here automatically.</p>}
      </aside>
    </div>
  </article>;
}
