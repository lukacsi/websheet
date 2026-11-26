import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, Group, Menu, Text, TextInput } from '@mantine/core';
import { IconBook2, IconChevronDown } from '@tabler/icons-react';
import type { useCharacterSheet } from '@/hooks/useCharacterSheet';
import { useNotesWorkspaceView } from '@/hooks/useNotesWorkspaceView';
import { useNotesHotkeys } from '@/hooks/useNotesHotkeys';
import { analyzeNotes, GENERAL_SOURCE_ID } from '@/utils/notes-analysis';
import { captureNote, matchingEntryIds, newNote, newSessionLog } from '@/utils/notes-workspace';
import { deleteNote } from '@/utils/notes-parity';
import type { NoteEntry, NoteEntryType } from '@/types/character';
import { ALL_NOTE_TYPES, NOTE_TYPE_CONFIG } from './notes-types';
import { Outline } from './Outline';
import { NotesCanvas } from './NotesCanvas';
import { NotesContext } from './NotesContext';
import { NotesAiPanel } from './NotesAiPanel';
import { NotesNavigation } from './NotesNavigation';
import { NotesConstellation } from './NotesConstellation';
import { NotesOverview } from './NotesOverview';
import journal from './SessionJournal.module.css';
import styles from './NotesWorkspace.module.css';

/** A request from outside the Notes tab (journal rail, capture sheet) to open one entry. */
export interface NotesOpenRequest { id: string; nonce: number }

export function NotesSection({ sheet, active, focused, onWritingFocus, openRequest }: { sheet: ReturnType<typeof useCharacterSheet>; active: boolean; focused: boolean; onWritingFocus: () => void; openRequest?: NotesOpenRequest | null }) {
  const { character, update, draftScope } = sheet;
  const notes = character.notes;
  const { view, change, warning } = useNotesWorkspaceView(draftScope ?? 'pending', notes.entries);
  const [focusRequest, setFocusRequest] = useState<{ id: string } | null>(null);
  const captureInput = useRef<HTMLInputElement>(null);
  const outlineCanvas = useRef<HTMLDivElement>(null);
  const entry = notes.entries.find((item) => item.id === view.selected);
  const sourceId = entry?.id ?? GENERAL_SOURCE_ID;
  const session = notes.entries.find((item) => item.id === view.session && item.type === 'session');
  const analysis = useMemo(() => analyzeNotes(notes), [notes]);
  const matches = useMemo(() => matchingEntryIds(notes.entries, view.search, view.filters), [notes.entries, view.search, view.filters]);
  const entryIds = useMemo(() => new Set(notes.entries.map((item) => item.id)), [notes.entries]);
  useLayoutEffect(() => {
    if (focused) (document.getElementById('notes-markdown') ?? document.querySelector<HTMLElement>('[aria-label="Reading view"]'))?.focus({ preventScroll: true });
  }, [focused]);
  useNotesHotkeys({ enabled: active, onFocusTop: () => {
    if (focused) { document.getElementById('notes-markdown')?.focus(); return; }
    if (view.page === 'outline') setFocusRequest({ id: 'root' });
    else { change({ page: 'journal' }); requestAnimationFrame(()=>captureInput.current?.focus()); }
  } });
  useLayoutEffect(() => {
    if (view.page === 'outline' && outlineCanvas.current) outlineCanvas.current.scrollTop = view.outlineScroll;
  }, [view.page, draftScope, view.outlineScroll]);
  function patchById(id: string, patch: Partial<NoteEntry>) {
    update({ notes: { ...notes, entries: notes.entries.map((item) => item.id === id ? { ...item, ...patch, updatedAt: new Date().toISOString() } : item) } });
  }
  function patchEntry(patch: Partial<NoteEntry>) { if (entry) patchById(entry.id, patch); }
  function open(id: string | null, remember = false) {
    change({ selected: id, page: 'journal', fromOutline: false, back: remember ? sourceId : null });
  }
  const handledOpen = useRef<number | null>(null);
  useEffect(() => {
    if (!openRequest || handledOpen.current === openRequest.nonce) return;
    handledOpen.current = openRequest.nonce;
    if (!notes.entries.some((item) => item.id === openRequest.id)) return;
    const target = notes.entries.find((item) => item.id === openRequest.id);
    change({ selected: openRequest.id, page: 'journal', fromOutline: false, back: null, ...(target?.type === 'session' ? { session: openRequest.id, standalone: false } : {}) });
  }, [openRequest, notes.entries, change]);
  function resume(id: string) {
    change({ selected: id, session: id, page: 'journal', standalone: false, mode: 'write', fromOutline: false, back: null });
    requestAnimationFrame(()=>document.getElementById('notes-markdown')?.focus({ preventScroll:true }));
  }
  function browse(type?: string) { change({page:'library', search:'', filters:type?[type]:[]}); }
  function create(type: NoteEntryType) {
    const next = type === 'session' ? newSessionLog() : newNote(type, `Untitled ${NOTE_TYPE_CONFIG[type].label.toLowerCase()}`);
    update({ notes: { ...notes, entries: [...notes.entries, next] } });
    change({ selected: next.id, page: 'journal', search: '', filters: [], ...(type === 'session' ? { session: next.id, standalone: false, mode: 'write', back: null, fromOutline: false } : {}) });
    if (type === 'session') requestAnimationFrame(()=>document.getElementById('notes-markdown')?.focus({ preventScroll:true }));
  }
  function capture() {
    const result = captureNote(notes, view.capture, session?.id ?? null, view.standalone);
    if (!result) return;
    update({ notes: result.notes });
    change({ capture: '', selected: result.selected, page: 'journal', ...(!view.standalone ? { session: result.selected } : {}) });
  }
  function remove(item: NoteEntry) {
    const entries = deleteNote(notes.entries, item.id, window.confirm(`Delete “${item.name}” and all references to it?`));
    if (entries === notes.entries) return;
    update({ notes: { ...notes, entries } });
    change({ ...(view.selected === item.id ? { selected: null } : {}), ...(view.session === item.id ? { session: null } : {}) });
  }
  return <div className={styles.workspace} data-focused={focused || undefined}>
    <header className={styles.workspaceHeader}>
      <nav aria-label="Notebook pages" className={journal.pages}>
        <IconBook2 size={19} aria-hidden/>
        <button aria-current={view.page==='overview'?'page':undefined} onClick={()=>change({page:'overview'})}>Overview</button>
        <button aria-current={view.page==='journal'?'page':undefined} onClick={()=>change({page:'journal'})}>Writing desk</button>
        <button aria-current={view.page==='library'?'page':undefined} onClick={()=>change({page:'library'})}>All notes</button>
      </nav>
      <Menu withinPortal position="bottom-end"><Menu.Target><Button variant="subtle" px="xs" rightSection={<IconChevronDown size={14}/>}>Notebook tools</Button></Menu.Target><Menu.Dropdown>
        <Menu.Item onClick={()=>create('session')}>Start session log</Menu.Item>
        <Menu.Item onClick={()=>change({page:'outline'})}>Outline</Menu.Item>
        <Menu.Item onClick={()=>change({page:'constellation'})}>Constellation</Menu.Item><Menu.Divider/>
        {ALL_NOTE_TYPES.filter((type) => type !== 'session').map((type) => { const config = NOTE_TYPE_CONFIG[type]; const Icon = config.icon; return <Menu.Item key={type} leftSection={<Icon size={16} />} onClick={() => create(type)}>New {config.label}</Menu.Item>; })}
        {session && <Menu.Item onClick={() => change({ session: null })}>End active session</Menu.Item>}
      </Menu.Dropdown></Menu>
    </header>
    {warning && <Text role="status">{warning}</Text>}
    {active && view.page==='overview' && <NotesOverview entries={notes.entries} session={session} mentionsBySource={analysis.mentionsBySource} characterName={character.name} onStart={()=>create('session')} onResume={resume} onOpen={open} onBrowse={browse} />}
    {view.page==='library' && <NotesNavigation entries={notes.entries} matches={matches} view={view} onView={change} onOpen={open} onPatch={patchById} onDelete={remove} />}
    {view.page!=='journal' && view.capture.trim() && <button className={journal.draftCue} onClick={()=>{ change({page:'journal'}); requestAnimationFrame(()=>captureInput.current?.focus()); }}>Finish your unsent quick note →</button>}
    {active && view.page === 'constellation' && <NotesConstellation key={draftScope} notes={notes} analysis={analysis} onOpen={id=>change({ page:'journal', selected:id, fromOutline:false, back:null })} />}
    <div hidden={view.page !== 'outline'} className={styles.outlinePage}>
      <Group justify="space-between" mb="xs"><Text fw={600}>Outline · manual hierarchy</Text><Text size="sm" c="ash.3">Open a node to write · / adds a root</Text></Group>
      <div ref={outlineCanvas} className={styles.outlineCanvas} role="tree" aria-label="Full outline" onScroll={(event) => change({ outlineScroll: event.currentTarget.scrollTop })}>
        <Outline compact={false} entries={notes.entries} onChange={(entries) => update({ notes: { ...notes, entries } })} onOpenEntry={(id) => { open(id); change({ fromOutline: true }); }}
          focusRequest={focusRequest} onFocusHandled={() => setFocusRequest(null)} collapsedPaths={view.collapsed} onCollapsedChange={(collapsed) => change({ collapsed })}
          selectedPath={view.outlinePath} onPathChange={(outlinePath) => change({ outlinePath })} />
      </div>
    </div>
    <div hidden={view.page !== 'journal'} className={`${styles.workspaceGrid} ${view.context ? styles.withContext : ''}`}>
      <div className={styles.writing}>
        {(view.fromOutline || (session && entry?.id !== session.id) || view.back || (entry?.type === 'session' && session?.id !== entry.id)) && <Group gap="xs" mb="xs" className={styles.returnLinks}>
          {view.fromOutline && <Button variant="light" onClick={() => change({ page: 'outline' })}>← Back to Outline</Button>}
          {session && entry?.id !== session.id && <Button variant="light" onClick={() => change({ selected: session.id, back: null })}>Return to active session</Button>}
          {view.back && <Button variant="subtle" onClick={() => { open(view.back === GENERAL_SOURCE_ID ? null : view.back); change({ back: null }); }}>← Back to previous position</Button>}
          {entry?.type === 'session' && session?.id !== entry.id && <Button variant="subtle" onClick={() => change({ session: entry.id, standalone: false })}>Make active session</Button>}
        </Group>}
        <NotesCanvas key={sourceId} entry={entry} text={entry?.detail ?? notes.general} sourceId={sourceId} spans={analysis.spansBySource[sourceId] ?? []} entryIds={entryIds} view={view} active={active && view.page === 'journal'} onView={change}
          onBody={(detail) => entry ? patchEntry({ detail }) : update({ notes: { ...notes, general: detail } })} onName={(name) => patchEntry({ name })} onOpen={(id) => open(id, true)} onWritingFocus={onWritingFocus} onToggleContext={()=>change({context:!view.context})} />
        <section className={styles.capture} aria-label="Quick capture">
          <div className={journal.captureLabel}><label htmlFor="quick-session-note">Quick note</label><Menu withinPortal position="top-start"><Menu.Target><button type="button" className={journal.destination} aria-label="Capture destination">{view.standalone ? 'Standalone entry' : session ? `To: ${session.name}` : 'To: new session log'} ▾</button></Menu.Target><Menu.Dropdown>
            <Menu.Item onClick={() => change({ standalone: false })}>{session ? `Append bullet to ${session.name}` : 'Start a session log with this capture'}</Menu.Item>
            <Menu.Item onClick={() => change({ standalone: true })}>Create standalone note</Menu.Item>
          </Menu.Dropdown></Menu></div>
          <Group gap="xs" wrap="nowrap"><TextInput id="quick-session-note" ref={captureInput} aria-label="Quick capture text" placeholder="Jot down a moment…" className={styles.captureInput} value={view.capture} onChange={(event) => change({ capture: event.currentTarget.value })} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) capture(); }} /><Button px="xs" variant="light" onClick={capture} disabled={!view.capture.trim()}>Add</Button></Group>
        </section>
      </div>
      <aside hidden={!view.context} className={styles.context} aria-label="Note context"><Text className={styles.contextHeading}>Context & connections</Text>
        <NotesContext key={sourceId} entry={entry} entries={notes.entries} analysis={analysis} sourceId={sourceId} onChange={patchEntry} onOpen={(id) => open(id, true)} onDelete={() => { if (entry) remove(entry); }} />
        <NotesAiPanel sheet={sheet} entryId={entry?.id ?? null} active={active && view.page === 'journal'} />
      </aside>
    </div>
  </div>;
}
