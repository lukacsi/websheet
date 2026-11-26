import { useMemo } from 'react';
import { Button, Checkbox, Menu, TextInput } from '@mantine/core';
import { IconChevronDown, IconPlus, IconSearch } from '@tabler/icons-react';
import type { NoteEntry, NoteEntryType } from '@/types/character';
import type { NotesAnalysis } from '@/utils/notes-analysis';
import type { WorkspaceView } from '@/utils/notes-workspace';
import { matchingEntryIds } from '@/utils/notes-workspace';
import { noteSnippet } from '@/utils/notes-parity';
import { CODEX_KINDS, codexStats, sortCodex, type CodexCardStats } from '@/utils/notes-codex';
import { NOTE_TYPE_CONFIG } from './notes-types';
import styles from './Codex.module.css';

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
function seenLabel(stats: CodexCardStats | undefined) {
  if (!stats?.sessions) return 'Not in the journal yet';
  const last = stats.lastSeen ? ` · last ${dateFormat.format(Date.parse(stats.lastSeen))}` : '';
  return `${stats.sessions} ${stats.sessions === 1 ? 'session' : 'sessions'}${last}`;
}

function CodexCard({ entry, stats, onOpen }: { entry: NoteEntry; stats?: CodexCardStats; onOpen: (id: string) => void }) {
  const config = NOTE_TYPE_CONFIG[entry.type];
  const Icon = config.icon;
  return <button type="button" className={styles.card} onClick={() => onOpen(entry.id)}>
    <span className={styles.cardKind} style={{ color: `var(--mantine-color-${config.color}-4)` }}><Icon size={14} aria-hidden />{config.label}
      {entry.type === 'quest' && <span className={styles.status} data-done={entry.checked || undefined}>{entry.checked ? 'Done' : 'Open'}</span>}</span>
    <strong>{entry.name || 'Untitled'}</strong>
    <span className={styles.snippet}>{noteSnippet(entry.detail) || 'Nothing written yet'}</span>
    <span className={styles.seen}>{seenLabel(stats)}</span>
  </button>;
}

export function NotesCodex({ entries, analysis, view, onView, onOpen, onCreate, onPatch }: {
  entries: NoteEntry[]; analysis: NotesAnalysis; view: WorkspaceView;
  onView: (patch: Partial<WorkspaceView>) => void; onOpen: (id: string) => void;
  onCreate: (type: NoteEntryType) => void; onPatch: (id: string, patch: Partial<NoteEntry>) => void;
}) {
  const codex = useMemo(() => entries.filter((entry) => entry.type !== 'session'), [entries]);
  const stats = useMemo(() => codexStats(entries, analysis), [entries, analysis]);
  const searched = useMemo(() => matchingEntryIds(codex, view.search, []), [codex, view.search]);
  const kind = view.filters.length === 1 && CODEX_KINDS.includes(view.filters[0] as NoteEntryType) ? view.filters[0] as NoteEntryType : null;
  const visible = sortCodex(codex.filter((entry) => searched.has(entry.id) && (!kind || entry.type === kind)), stats);
  const counts = Object.fromEntries(CODEX_KINDS.map((type) => [type, codex.filter((entry) => entry.type === type && searched.has(entry.id)).length]));

  const groups = kind ? [kind] : CODEX_KINDS.filter((type) => visible.some((entry) => entry.type === type));
  const open = visible.filter((entry) => entry.type === 'quest' && !entry.checked);
  const done = visible.filter((entry) => entry.type === 'quest' && entry.checked);

  return <section className={styles.codex} aria-label="Codex">
    <header className={styles.head}>
      <div><span className={styles.kicker}>Campaign reference</span><h2>Codex</h2></div>
      <Menu withinPortal position="bottom-end"><Menu.Target><Button variant="light" color="gold" leftSection={<IconPlus size={15} />} rightSection={<IconChevronDown size={14} />}>New entry</Button></Menu.Target>
        <Menu.Dropdown>{CODEX_KINDS.map((type) => { const config = NOTE_TYPE_CONFIG[type]; const Icon = config.icon; return <Menu.Item key={type} leftSection={<Icon size={16} />} onClick={() => onCreate(type)}>New {config.label}</Menu.Item>; })}</Menu.Dropdown>
      </Menu>
    </header>
    <div className={styles.toolbar}>
      <TextInput className={styles.search} aria-label="Search the codex" placeholder="Names, aliases, contents…" leftSection={<IconSearch size={15} />} value={view.search} onChange={(event) => onView({ search: event.currentTarget.value })} />
      <div className={styles.kinds} role="group" aria-label="Show kind">
        <button type="button" aria-pressed={!kind} onClick={() => onView({ filters: [] })}>All <span>{searched.size}</span></button>
        {CODEX_KINDS.map((type) => <button key={type} type="button" aria-pressed={kind === type} onClick={() => onView({ filters: kind === type ? [] : [type] })}>
          {type === 'quest' ? 'Quest board' : NOTE_TYPE_CONFIG[type].plural} <span>{counts[type]}</span></button>)}
      </div>
    </div>

    {!codex.length && <div className={styles.empty}>
      <p>The Codex fills from your journal. Add the people, places, quests and loot you meet. Each session that names one links back to it automatically.</p>
      <div>{(['npc', 'location', 'quest'] as const).map((type) => <Button key={type} variant="default" leftSection={<IconPlus size={15} />} onClick={() => onCreate(type)}>New {NOTE_TYPE_CONFIG[type].label}</Button>)}</div>
    </div>}
    {!!codex.length && !visible.length && <p className={styles.muted}>Nothing matches. <Button variant="subtle" size="xs" onClick={() => onView({ search: '', filters: [] })}>Clear search</Button></p>}

    {kind === 'quest' ? <div className={styles.board}>
      {([['Open', open], ['Done', done]] as const).map(([label, list]) => <section key={label} aria-label={`${label} quests`} className={styles.column}>
        <h3>{label} <span>{list.length}</span></h3>
        {list.map((entry) => <div key={entry.id} className={styles.boardRow}>
          <Checkbox aria-label={entry.checked ? `Reopen ${entry.name || 'quest'}` : `Mark ${entry.name || 'quest'} done`} checked={entry.checked ?? false} onChange={(event) => onPatch(entry.id, { checked: event.currentTarget.checked })} />
          <CodexCard entry={entry} stats={stats.get(entry.id)} onOpen={onOpen} />
        </div>)}
        {!list.length && <p className={styles.muted}>{label === 'Open' ? 'No open quests.' : 'Nothing finished yet.'}</p>}
      </section>)}
    </div> : groups.map((type) => {
      const list = visible.filter((entry) => entry.type === type);
      const config = NOTE_TYPE_CONFIG[type];
      const Icon = config.icon;
      return <section key={type} className={styles.group} aria-label={config.plural}>
        {!kind && <h3><Icon size={16} aria-hidden style={{ color: `var(--mantine-color-${config.color}-4)` }} />{config.plural}<span>{list.length}</span></h3>}
        <div className={styles.grid}>{list.map((entry) => <CodexCard key={entry.id} entry={entry} stats={stats.get(entry.id)} onOpen={onOpen} />)}</div>
      </section>;
    })}
  </section>;
}
