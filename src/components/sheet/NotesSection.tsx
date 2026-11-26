import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, Group, Menu, Text, TextInput } from '@mantine/core';
import { IconArrowLeft, IconBook2, IconChevronDown } from '@tabler/icons-react';
import type { useCharacterSheet } from '@/hooks/useCharacterSheet';
import { useNotesWorkspaceView } from '@/hooks/useNotesWorkspaceView';
import { useNotesHotkeys } from '@/hooks/useNotesHotkeys';
import { analyzeNotes, GENERAL_SOURCE_ID } from '@/utils/notes-analysis';
import { captureNote, newNote, newSessionLog } from '@/utils/notes-workspace';
import { deleteNote } from '@/utils/notes-parity';
import { notesSectionOf } from '@/utils/notes-codex';
import type { NoteEntry, NoteEntryType } from '@/types/character';
import { ALL_NOTE_TYPES, NOTE_TYPE_CONFIG } from './notes-types';
import { Outline } from './Outline';
import { NotesCanvas } from './NotesCanvas';
import { NotesContext } from './NotesContext';
import { NotesAiPanel } from './NotesAiPanel';
import { NotesCodex } from './NotesCodex';
import { NotesEntryPage } from './NotesEntryPage';
import { SessionCatchUp } from './SessionCatchUp';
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
  /** Sessions (and the scratchpad) open at the writing desk; Codex entries open their page. */
  function open(id: string | null, remember = false) {
    const target = id ? notes.entries.find((item) => item.id === id) : undefined;
    change({ selected: id, page: target && target.type !== 'session' ? 'entry' : 'journal', fromOutline: false, back: remember ? sourceId : null });
  }
  function edit(id: string, patch: Partial<typeof view> = {}) {
    change({ selected: id, page: 'journal', fromOutline: false, ...patch });
  }
  const handledOpen = useRef<number | null>(null);
  useEffect(() => {
    if (!openRequest || handledOpen.current === openRequest.nonce) return;
    handledOpen.current = openRequest.nonce;
    if (!notes.entries.some((item) => item.id === openRequest.id)) return;
    const target = notes.entries.find((item) => item.id === openRequest.id);
    change({ selected: openRequest.id, page: target?.type === 'session' ? 'journal' : 'entry', fromOutline: false, back: null, ...(target?.type === 'session' ? { session: openRequest.id, standalone: false } : {}) });
  }, [openRequest, notes.entries, change]);
  function resume(id: string) {
    change({ selected: id, session: id, page: 'journal', standalone: false, mode: 'write', fromOutline: false, back: null });
    requestAnimationFrame(()=>document.getElementById('notes-markdown')?.focus({ preventScroll:true }));
  }
  function catchUp(id: string) { change({ selected: id, page: 'catchup', fromOutline: false, back: null }); }
  function browse(type?: string) { change({ page: 'codex', search: '', filters: type && type !== 'session' ? [type] : [] }); }
  const section = notesSectionOf(view.page, entry);
  const backEntry = view.back === GENERAL_SOURCE_ID ? null : notes.entries.find((item) => item.id === view.back);
  const backLabel = view.back === GENERAL_SOURCE_ID ? 'the scratchpad' : backEntry ? (backEntry.name || 'Untitled') : null;
  function goBack() { open(view.back === GENERAL_SOURCE_ID ? null : view.back); }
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
      <nav aria-label="Notebook sections" className={journal.pages}>
        <IconBook2 size={19} aria-hidden/>
        <button aria-current={section==='journal'?'page':undefined} onClick={()=>change({page:'overview'})}>Journal</button>
        <button aria-current={section==='codex'?'page':undefined} onClick={()=>change({page:'codex'})}>Codex</button>
        {section==='tools' && <span className={journal.toolCrumb}>{view.page==='outline'?'Outline':'Constellation'}</span>}
      </nav>
      <Menu withinPortal position="bottom-end"><Menu.Target><Button variant="subtle" px="xs" rightSection={<IconChevronDown size={14}/>}>Notebook tools</Button></Menu.Target><Menu.Dropdown>
        <Menu.Item onClick={()=>create('session')}>Start session log</Menu.Item>
        <Menu.Item onClick={()=>change({ selected: null, page: 'journal', fromOutline: false, back: null })}>General scratchpad</Menu.Item>
        <Menu.Item onClick={()=>change({page:'outline'})}>Outline</Menu.Item>
        <Menu.Item onClick={()=>change({page:'constellation'})}>Constellation</Menu.Item><Menu.Divider/>
        {ALL_NOTE_TYPES.filter((type) => type !== 'session').map((type) => { const config = NOTE_TYPE_CONFIG[type]; const Icon = config.icon; return <Menu.Item key={type} leftSection={<Icon size={16} />} onClick={() => create(type)}>New {config.label}</Menu.Item>; })}
        {session && <Menu.Item onClick={() => change({ session: null })}>End active session</Menu.Item>}
      </Menu.Dropdown></Menu>
    </header>
    {warning && <Text role="status">{warning}</Text>}
    {active && view.page==='overview' && <NotesOverview entries={notes.entries} session={session} mentionsBySource={analysis.mentionsBySource} characterName={character.name} scope={draftScope ?? 'pending'} onStart={()=>create('session')} onResume={resume} onCatchUp={catchUp} onOpen={open} onBrowse={browse} />}
    {view.page==='codex' && <NotesCodex entries={notes.entries} analysis={analysis} view={view} onView={change} onOpen={(id)=>open(id)} onCreate={create} onPatch={patchById} />}
    {view.page==='entry' && (entry && entry.type !== 'session'
      ? <NotesEntryPage key={entry.id} entry={entry} entries={notes.entries} analysis={analysis} entryIds={entryIds} backLabel={backLabel} onBack={goBack} onCodex={browse}
          onOpen={(id)=>open(id, true)} onEdit={()=>edit(entry.id)} onPatch={patchEntry} onDelete={()=>remove(entry)} />
      : <Text c="ash.4">This entry no longer exists. <Button variant="subtle" size="xs" onClick={()=>browse()}>Open the Codex</Button></Text>)}
    {view.page!=='journal' && view.capture.trim() && <button className={journal.draftCue} onClick={()=>{ change({page:'journal'}); requestAnimationFrame(()=>captureInput.current?.focus()); }}>Finish your unsent quick note →</button>}
    {view.page==='catchup' && (entry?.type === 'session'
      ? <SessionCatchUp key={entry.id} sheet={sheet} session={entry} analysis={analysis} scope={draftScope ?? 'pending'} active={active}
          onAdd={(added)=>update({ notes: { ...notes, entries: [...notes.entries, added] } })} onOpen={(id)=>open(id, true)} onWrite={()=>edit(entry.id, { session: entry.id, standalone: false, back: null })} />
      : <Text c="ash.4">Pick a session log to catch up on. <Button variant="subtle" size="xs" onClick={()=>change({ page: 'overview' })}>Open the Journal</Button></Text>)}
    {active && view.page === 'constellation' && <NotesConstellation key={draftScope} notes={notes} analysis={analysis} onOpen={id=>open(id === GENERAL_SOURCE_ID ? null : id)} />}
    <div hidden={view.page !== 'outline'} className={styles.outlinePage}>
      <Group justify="space-between" mb="xs"><Text fw={600}>Outline · manual hierarchy</Text><Text size="sm" c="ash.3">Open a node to write · / adds a root</Text></Group>
      <div ref={outlineCanvas} className={styles.outlineCanvas} role="tree" aria-label="Full outline" onScroll={(event) => change({ outlineScroll: event.currentTarget.scrollTop })}>
        <Outline compact={false} entries={notes.entries} onChange={(entries) => update({ notes: { ...notes, entries } })} onOpenEntry={(id) => edit(id, { fromOutline: true, back: null })}
          focusRequest={focusRequest} onFocusHandled={() => setFocusRequest(null)} collapsedPaths={view.collapsed} onCollapsedChange={(collapsed) => change({ collapsed })}
          selectedPath={view.outlinePath} onPathChange={(outlinePath) => change({ outlinePath })} />
      </div>
    </div>
    <div hidden={view.page !== 'journal'} className={`${styles.workspaceGrid} ${view.context ? styles.withContext : ''}`}>
      <div className={styles.writing}>
        {(view.fromOutline || (session && entry?.id !== session.id) || view.back || !!entry) && <Group gap="xs" mb="xs" className={styles.returnLinks}>
          {view.fromOutline && <Button variant="light" onClick={() => change({ page: 'outline' })}>← Back to Outline</Button>}
          {entry && entry.type !== 'session' && !view.fromOutline && <Button variant="light" leftSection={<IconArrowLeft size={14} />} onClick={() => change({ page: 'entry' })}>{entry.name || 'Untitled'} · Codex page</Button>}
          {session && entry?.id !== session.id && <Button variant="light" onClick={() => change({ selected: session.id, back: null })}>Return to active session</Button>}
          {view.back && <Button variant="subtle" onClick={goBack}>← Back to {backLabel ?? 'previous position'}</Button>}
          {entry?.type === 'session' && session?.id !== entry.id && <Button variant="subtle" onClick={() => change({ session: entry.id, standalone: false })}>Make active session</Button>}
          {entry?.type === 'session' && <Button variant="subtle" onClick={() => catchUp(entry.id)}>Catch up →</Button>}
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
        {view.page === 'journal' && <NotesAiPanel sheet={sheet} entryId={entry?.id ?? null} active={active} />}
      </aside>
    </div>
  </div>;
}
