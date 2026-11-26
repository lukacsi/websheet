import { useState } from 'react';
import { Button } from '@mantine/core';
import { IconArrowRight, IconBook, IconFeather, IconFlag, IconPlus, IconSparkles } from '@tabler/icons-react';
import type { NoteEntry } from '@/types/character';
import type { NotesAnalysis } from '@/utils/notes-analysis';
import { recentEntries } from '@/utils/notes-parity';
import { recentLines } from '@/utils/journal-rail';
import { readIgnored, visibleCandidates } from '@/utils/notes-catchup';
import { NOTE_TYPE_CONFIG } from './notes-types';
import styles from './SessionJournal.module.css';

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
function noteDate(value: string) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? dateFormat.format(time) : '';
}

export function NotesOverview({ entries, session, mentionsBySource, characterName, scope, onStart, onResume, onCatchUp, onOpen, onBrowse }: {
  entries: NoteEntry[]; session?: NoteEntry; mentionsBySource: NotesAnalysis['mentionsBySource']; characterName: string; scope: string; onStart: () => void; onCatchUp: (id: string) => void;
  onResume: (id: string) => void; onOpen: (id: string) => void; onBrowse: (type?: string) => void;
}) {
  const [allLogs, setAllLogs] = useState(false);
  const logs = entries.filter(e => e.type === 'session').sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  const lead = session ?? logs[0];
  const references = recentEntries(entries.filter(e => e.type !== 'session'));
  const quests = references.filter(e => e.type === 'quest' && !e.checked);
  const mentionedIds = new Set(lead ? mentionsBySource[lead.id]?.map(m=>m.targetId) : []);
  const mentioned = references.filter(e=>mentionedIds.has(e.id));
  const shownReferences = mentioned.length ? mentioned : references;
  const newNames = lead ? visibleCandidates(lead.detail, entries, [characterName], readIgnored(scope)).length : 0;
  const excerpt = lead?.detail.trim().split(/\n\s*\n/u).filter(Boolean).slice(-1)[0];
  return <section aria-label="Session overview" className={styles.overview}>
    <div className={styles.masthead}><span className={styles.kicker}>{characterName || 'Adventurer'}’s notebook</span><h2>Session journal</h2></div>
    <div className={styles.columns}>
      <div className={styles.main}>
        <article className={styles.bookmark}>
          <div className={styles.bookmarkLabel}><IconFeather size={18} aria-hidden/><span>{session ? 'Active session' : lead ? 'Last session' : 'First session'}</span>{lead && <time>{noteDate(lead.createdAt)}</time>}</div>
          <h3>{lead?.name || (lead ? 'Untitled session' : 'Start your first session log')}</h3>
          <p>{excerpt ? recentLines(excerpt).slice(-3).join(' · ').slice(0, 220) : lead ? 'Your log is open. Write down the first thing that happens.' : 'Keep one dated log per game. Jot down what happens as you play.'}</p>
          <div className={styles.actions}>{lead ? <><Button leftSection={<IconFeather size={16}/>} onClick={()=>onResume(lead.id)}>Continue session</Button><Button variant="default" leftSection={<IconSparkles size={16}/>} onClick={()=>onCatchUp(lead.id)}>Catch up{newNames ? ` · ${newNames} new ${newNames===1?'name':'names'}` : ''}</Button><Button variant="subtle" leftSection={<IconPlus size={16}/>} onClick={onStart}>New session</Button></> : <Button leftSection={<IconPlus size={16}/>} onClick={onStart}>Start session log</Button>}</div>
        </article>
        <section aria-label="Session history"><div className={styles.sectionHead}><h3>Session history</h3><span>{logs.length} {logs.length===1?'log':'logs'}</span></div>
          {logs.length ? <ol className={styles.history}>{(allLogs ? logs : logs.slice(0,6)).map((log,i)=><li key={log.id}><button onClick={()=>onOpen(log.id)}><span className={styles.folio}>{String(logs.length-i).padStart(2,'0')}</span><span><strong>{log.name || 'Untitled session'}</strong><small>{noteDate(log.createdAt)}</small></span><IconArrowRight size={17} aria-hidden/></button></li>)}</ol> : <p className={styles.muted}>Your session logs will appear here, newest first.</p>}
          {logs.length>6 && <button className={styles.textAction} aria-expanded={allLogs} onClick={()=>setAllLogs(!allLogs)}>{allLogs ? 'Show recent sessions' : `Show all ${logs.length} sessions`}</button>}
        </section>
      </div>
      <aside className={styles.margin} aria-label="Campaign reminders">
        <section><div className={styles.sectionHead}><h3><IconFlag size={16}/> Open quests</h3><span>{quests.length}</span></div>
          {quests.length ? quests.slice(0,4).map(q=><button key={q.id} className={styles.refRow} onClick={()=>onOpen(q.id)}>{q.name || 'Untitled quest'}<IconArrowRight size={15}/></button>) : <p className={styles.muted}>No open quests recorded.</p>}
          {quests.length>0 && <button className={styles.textAction} onClick={()=>onBrowse('quest')}>Quest board →</button>}</section>
        <section><div className={styles.sectionHead}><h3><IconBook size={16}/> {mentioned.length?'In this session':'Campaign references'}</h3><span>{shownReferences.length}</span></div>
          {shownReferences.slice(0,3).map(n=><button key={n.id} className={styles.refRow} onClick={()=>onOpen(n.id)}><span>{n.name || 'Untitled'}</span><small>{NOTE_TYPE_CONFIG[n.type].label}</small></button>)}
          {!references.length && <p className={styles.muted}>People, places and discoveries you record will appear here.</p>}
          <button className={styles.textAction} onClick={()=>onBrowse()}>Open the Codex →</button></section>
      </aside>
    </div>
  </section>;
}
