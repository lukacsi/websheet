import { useMemo, useRef, useState } from 'react';
import { Button, Group, NativeSelect, SegmentedControl, TextInput } from '@mantine/core';
import { IconSearch, IconArrowsMaximize } from '@tabler/icons-react';
import type { CharacterNotes } from '@/types/character';
import { GENERAL_SOURCE_ID, entityAliases, type NotesAnalysis } from '@/utils/notes-analysis';
import { constellation, linkKinds, starPositions, type LinkKind } from '@/utils/notes-constellation';
import { noteSnippet } from '@/utils/notes-parity';
import { ALL_NOTE_TYPES, NOTE_TYPE_CONFIG } from './notes-types';
import { ConstellationCanvas } from './ConstellationCanvas';
import styles from './NotesConstellation.module.css';

const kindLabel = { mention: 'Mentions', relation: 'Relationships', outline: 'Nesting' };
const day = (s: string) => Number.isFinite(Date.parse(s)) ? new Date(s).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}) : 'Undated';
export function NotesConstellation({notes, analysis, onOpen}: {notes: CharacterNotes; analysis: NotesAnalysis; onOpen: (id: string | null)=>void}) {
  const graph = useMemo(()=>constellation(notes, analysis.mentions),[notes,analysis]);
  const positions = useMemo(()=>starPositions(graph.nodes,graph.links),[graph]);
  const [mode,setMode] = useState('Map');
  const [query,setQuery] = useState('');
  const [type,setType] = useState('');
  const [tag,setTag] = useState('');
  const [colorBy,setColorBy] = useState<'type'|'updated'>('type');
  const [hidden,setHidden] = useState<LinkKind[]>([]);
  const [selected,setSelected] = useState<string|null>(null);
  const container = useRef<HTMLElement>(null);
  const [screenError,setScreenError] = useState('');
  const tags = [...new Set(graph.nodes.flatMap(n=>n.tags??[]))].sort();
  const q = query.trim().toLocaleLowerCase();
  const nodes = graph.nodes.filter(n=>(!type || n.type===type) && (!tag||n.tags?.includes(tag)) && (!q||[n.name,n.detail,...entityAliases(n),...(n.tags??[])].some(s=>s.toLocaleLowerCase().includes(q))));
  const ids = new Set(nodes.map(n=>n.id));
  const links = graph.links.filter(l=>!hidden.includes(l.kind)&&ids.has(l.from)&&ids.has(l.to));
  const inspected = selected && ids.has(selected) ? graph.byId.get(selected) : undefined;
  const adjacent = inspected ? links.filter(l=>l.from===inspected.id||l.to===inspected.id) : [];
  const chronological = [...nodes].sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  const toggle = (k:LinkKind)=>setHidden(xs=>xs.includes(k)?xs.filter(x=>x!==k):[...xs,k]);
  function clearFilters(){setQuery('');setType('');setTag('');}
  async function fullscreen(){try{if(document.fullscreenElement===container.current)await document.exitFullscreen();else await container.current?.requestFullscreen();setScreenError('');}catch{setScreenError('Fullscreen is unavailable in this browser.');}}
  return <section className={styles.explorer} aria-label="Constellation explorer" ref={container}>
    <header className={styles.heading}><div><span className={styles.eyebrow}>Campaign atlas</span><h2>Constellation</h2></div>
      <SegmentedControl aria-label="Explorer display" value={mode} onChange={setMode} data={['Map','Table','Timeline']} /></header>
    <div className={styles.filters}><TextInput aria-label="Search constellation" placeholder="Find a name, alias or passage…" leftSection={<IconSearch size={16}/>} value={query} onChange={e=>setQuery(e.currentTarget.value)} />
      <NativeSelect aria-label="Filter note type" value={type} onChange={e=>setType(e.currentTarget.value)} data={[{value:'',label:'All note types'},...ALL_NOTE_TYPES.map(t=>({value:t,label:NOTE_TYPE_CONFIG[t].plural}))]} />
      <NativeSelect aria-label="Filter note tag" value={tag} onChange={e=>setTag(e.currentTarget.value)} data={[{value:'',label:'All tags'},...tags.map(t=>({value:t,label:t}))]} />
      {(type||tag||query) && <Button variant="subtle" onClick={clearFilters}>Clear filters</Button>}
    </div>
    <div className={styles.legend}>{mode==='Map'&&<label className={styles.colorKey}>Color by <NativeSelect aria-label="Color nodes by" value={colorBy} onChange={e=>setColorBy(e.currentTarget.value==='updated'?'updated':'type')} data={[{value:'type',label:'Note type'},{value:'updated',label:'Last updated'}]} />{colorBy==='updated'&&<small>Older <b/> Newer</small>}</label>}<span>Link types</span>{linkKinds.map(k=><button key={k} type="button" data-link={k} aria-pressed={!hidden.includes(k)} onClick={()=>toggle(k)}><i/>{kindLabel[k]}</button>)}
      {typeof document !== 'undefined' && document.fullscreenEnabled && <button className={styles.expand} type="button" onClick={()=>void fullscreen()} aria-label="Toggle fullscreen"><IconArrowsMaximize size={15}/> Fullscreen</button>}</div>
    {screenError && <p role="status">{screenError}</p>}
    <div className={styles.stage}>
      {!nodes.length ? <div className={styles.empty}><h3>{graph.nodes.length?'No matching notes':'Your map starts with a note'}</h3><p>{graph.nodes.length?'Try another name, type, or tag.':'Start a session log or add a reference in the Journal.'}</p>{!!graph.nodes.length&&<Button variant="light" onClick={clearFilters}>Clear filters</Button>}</div>
        : mode==='Map' ? <ConstellationCanvas nodes={nodes} positions={positions} links={links} colorBy={colorBy} selected={inspected?.id??null} onSelect={setSelected} />
        : <div className={styles.list} aria-label={mode==='Table'?'Notes table':'Notes timeline'}>{mode==='Table'?<table><thead><tr><th>Entry</th><th>Type</th><th>Updated</th></tr></thead><tbody>{nodes.map(n=><tr key={n.id}><td><button onClick={()=>setSelected(n.id)}>{n.name||'Untitled'}</button></td><td>{NOTE_TYPE_CONFIG[n.type].label}</td><td>{day(n.updatedAt)}</td></tr>)}</tbody></table>
          : chronological.map((n,i)=><div key={n.id}>{(!i || day(n.createdAt)!==day(chronological[i-1].createdAt)) && <h3>{day(n.createdAt)}</h3>}<button onClick={()=>setSelected(n.id)}>{n.name || 'Untitled'}</button> <small>{NOTE_TYPE_CONFIG[n.type].label}</small></div>)}</div>}
      {inspected && <aside className={styles.inspector} aria-label="Selected note details"><header><span className={styles.eyebrow}>{NOTE_TYPE_CONFIG[inspected.type].label}</span><button aria-label="Close note details" onClick={()=>setSelected(null)}>×</button></header>
        <h3>{inspected.name || 'Untitled'}</h3>{inspected.detail && <p>{noteSnippet(inspected.detail)}</p>}
        {!!inspected.tags?.length && <small>{inspected.tags.map(t=>`#${t}`).join(' · ')}</small>}
        <h4>Connections · {adjacent.length}</h4>{!adjacent.length&&<small>No visible links.</small>}
        <ul>{adjacent.map(l=>{const outgoing=l.from===inspected.id, other=(outgoing?l.to:l.from);return <li key={l.key}><button data-link={l.kind} onClick={()=>setSelected(other)}><span>{outgoing?'→':'←'} {l.label}{l.count>1?` ×${l.count}`:''}</span> {graph.byId.get(other)?.name||'Untitled'}</button></li>;})}</ul>
        <Button variant="light" onClick={()=>onOpen(inspected.id===GENERAL_SOURCE_ID?null:inspected.id)}>Open in journal</Button>
      </aside>}
    </div>
    <Group className={styles.footer} justify="space-between"><span role="status">{nodes.length} of {graph.nodes.length} notes · {links.length} visible links</span><span>{mode==='Timeline'?'Ordered by creation date':'Select an entry to inspect its connections'}</span></Group>
  </section>;
}
