import { useEffect, useRef, useState } from 'react';
import { Button, Group } from '@mantine/core';
import type { NoteEntry } from '@/types/character';
import type { MapLink } from '@/utils/notes-constellation';
import { NOTE_TYPE_CONFIG } from './notes-types';
import styles from './NotesConstellation.module.css';

type Point = { x: number; y: number };
const home = { x: 0, y: 0, zoom: 1 };
function zoomAt(v: typeof home, factor: number, at: Point) {
  const zoom = Math.max(.35, Math.min(5, v.zoom * factor));
  return { zoom, x: at.x - (at.x-v.x)*zoom/v.zoom, y: at.y - (at.y-v.y)*zoom/v.zoom };
}
export function ConstellationCanvas({ nodes, links, positions, colorBy, selected, onSelect }: {
  nodes: NoteEntry[]; links: MapLink[]; positions: Map<string, Point>; colorBy: 'type'|'updated'; selected: string | null; onSelect: (id: string | null) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ origin: Point; view: typeof home; moved: boolean; id: number } | null>(null);
  const [size, setSize] = useState({ width: 800, height: 460 });
  const [view,setView] = useState(home);
  const [hover,setHover] = useState<string | null>(null);
  useEffect(() => {
    const el = svg.current; if (!el) return;
    const observer = new ResizeObserver(([r])=>{ if(r.contentRect.width && r.contentRect.height) setSize({width:r.contentRect.width,height:r.contentRect.height}); });
    observer.observe(el);
    const wheel = (event: WheelEvent) => { event.preventDefault(); const r=el.getBoundingClientRect(); const at={x:event.clientX-r.left-r.width/2,y:event.clientY-r.top-r.height/2}; setView(v=>zoomAt(v,Math.exp(-Math.sign(event.deltaY)*.14),at)); };
    el.addEventListener('wheel',wheel,{passive:false});
    return ()=>{ observer.disconnect(); el.removeEventListener('wheel',wheel); };
  },[]);
  const hovered = nodes.find(n=>n.id===hover);
  const active = hovered?.id ?? selected;
  const [first,last]=nodes.reduce(([lo,hi],n)=>{const t=Date.parse(n.updatedAt);return Number.isFinite(t)?[Math.min(lo,t),Math.max(hi,t)]:[lo,hi];},[Infinity,-Infinity]);
  const nearby = new Set(links.flatMap(l=>l.from===active?[l.to]:l.to===active?[l.from]:[]));
  const points = new Map(nodes.map(n=>{const p=positions.get(n.id)!; return [n.id,{x:p.x*size.width*.36,y:p.y*size.height*.32}];}));
  // Curve parallel edges so a mention and a saved relationship can both be seen.
  const lanes = new Map<string,number>();
  return <div className={styles.viewport}>
    <svg ref={svg} className={styles.sky} aria-label="Campaign connection map" role="group" viewBox={`${-size.width/2} ${-size.height/2} ${size.width} ${size.height}`}
      onPointerDown={e=>{if(e.button!==0 || (e.target as Element).closest('[data-star]'))return; drag.current={origin:{x:e.clientX,y:e.clientY},view,moved:false,id:e.pointerId}; e.currentTarget.setPointerCapture(e.pointerId);}}
      onPointerMove={e=>{const d=drag.current;if(!d||e.pointerId!==d.id)return;const dx=e.clientX-d.origin.x,dy=e.clientY-d.origin.y; if(Math.hypot(dx,dy)>3)d.moved=true; if(d.moved)setView({...d.view,x:d.view.x+dx,y:d.view.y+dy});}}
      onPointerUp={e=>{if(drag.current?.id===e.pointerId){if(!drag.current.moved)onSelect(null);drag.current=null;}}} onPointerCancel={()=>{drag.current=null;}}>
      <g transform={`translate(${view.x} ${view.y}) scale(${view.zoom})`}>
        {links.map(l=>{const a=points.get(l.from)!,b=points.get(l.to)!;const key=JSON.stringify([l.from,l.to].sort()),lane=lanes.get(key)??0; lanes.set(key,lane+1);
          const d=Math.max(1,Math.hypot(b.x-a.x,b.y-a.y)),bend=(l.from<l.to?1:-1)*Math.ceil(lane/2)*(lane%2===1?22:-22);
          return <path key={l.key} data-link={l.kind} d={`M${a.x} ${a.y} Q${(a.x+b.x)/2-(b.y-a.y)*bend/d} ${(a.y+b.y)/2+(b.x-a.x)*bend/d} ${b.x} ${b.y}`} className={styles.edge} opacity={active && active!==l.from && active!==l.to ? .12 : .83}><title>{l.label}</title></path>;})}
        {nodes.map((n,i)=>{const p=points.get(n.id)!;const highlight=active===n.id, near=nearby.has(n.id);const label=highlight||near||nodes.length<=18||(!active&&i<12);const t=Date.parse(n.updatedAt),pct=Number.isFinite(t)?(last===first?100:100*(t-first)/(last-first)):0;
          const color=colorBy==='type'?`var(--mantine-color-${NOTE_TYPE_CONFIG[n.type].color}-3)`:`color-mix(in srgb, var(--mantine-color-teal-4), var(--mantine-color-amber-4) ${pct}%)`;
          return <g key={n.id} data-star={n.id} role="button" aria-label={`Inspect ${n.name || 'Untitled'}`} aria-pressed={selected===n.id} tabIndex={0} transform={`translate(${p.x} ${p.y})`} className={styles.star} opacity={active&&!highlight&&!near? .45:1}
            onPointerEnter={e=>{if(e.pointerType==='mouse')setHover(n.id);}} onPointerLeave={()=>setHover(null)} onFocus={()=>setHover(n.id)} onBlur={()=>setHover(null)}
            onClick={()=>onSelect(n.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect(n.id);}if(e.key==='Escape'){setHover(null);onSelect(null);}}}>
            <title>{n.name || 'Untitled'} · {NOTE_TYPE_CONFIG[n.type].label}</title><circle r={15} fill="transparent" />
            {highlight && <circle r={12} fill="none" stroke={color} strokeOpacity={.6} />}
            <circle r={highlight?6:4.5} fill={color} stroke={color} className={styles.dot} />
            {label && <text className={styles.starLabel} x={p.x>0?-11:11} y={-6} textAnchor={p.x>0?'end':'start'}>{n.name.length>28?`${n.name.slice(0,27)}…`:n.name||'Untitled'}</text>}
          </g>;})}
      </g>
    </svg>
    <span className={styles.hint}>Scroll to zoom · Drag to pan · Select a note</span>
    {hovered && hovered.id!==selected && <div className={styles.peek}><strong>{hovered.name || 'Untitled'}</strong><small>{NOTE_TYPE_CONFIG[hovered.type].label} · {links.filter(l=>l.from===hovered.id||l.to===hovered.id).length} visible links</small></div>}
    <Group gap={3} className={styles.zoom}><Button variant="subtle" aria-label="Zoom out" onClick={()=>setView(v=>zoomAt(v,1/1.3,{x:0,y:0}))}>−</Button><Button variant="subtle" aria-label="Reset graph view" onClick={()=>setView(home)}>{Math.round(view.zoom*100)}%</Button><Button variant="subtle" aria-label="Zoom in" onClick={()=>setView(v=>zoomAt(v,1.3,{x:0,y:0}))}>+</Button></Group>
  </div>;
}
