import type { CharacterNotes, NoteEntry } from '@/types/character';
import { GENERAL_SOURCE_ID, type DerivedMention } from './notes-analysis/mentions';
import { isHierarchyKind } from './notes-parity';

export const linkKinds = ['mention', 'relation', 'outline'] as const;
export type LinkKind = typeof linkKinds[number];
export type MapLink = { key: string; from: string; to: string; kind: LinkKind; label: string; count: number };
export function constellation(notes: CharacterNotes, mentions: readonly DerivedMention[]) {
  const nodes = [...notes.entries];
  if (notes.general.trim() && !nodes.some(n => n.id === GENERAL_SOURCE_ID)) nodes.push({ id: GENERAL_SOURCE_ID, name: 'General scratchpad', type: 'note', detail: notes.general, createdAt: '', updatedAt: '' });
  const byId = new Map(nodes.map(n => [n.id, n]));
  const edges = new Map<string, MapLink>();
  const add = (from: string, to: string, kind: LinkKind, label: string) => {
    if (from === to || !byId.has(from) || !byId.has(to)) return;
    const key = JSON.stringify([from, to, kind, label]);
    const old = edges.get(key);
    if (old) { if (kind === 'mention') old.count++; return; }
    edges.set(key, { key, from, to, kind, label, count: 1 });
  };
  for (const n of notes.entries) for (const l of n.links ?? []) add(n.id, l.targetId, isHierarchyKind(l.kind) ? 'outline' : 'relation', l.kind?.trim() || 'related');
  for (const m of mentions) add(m.sourceId, m.targetId, 'mention', 'mentions');
  return { nodes, byId, links: [...edges.values()] };
}

/** Lay out connected neighborhoods together. Static positions stay put while filtering or inspecting. */
export function starPositions(nodes: NoteEntry[], links: MapLink[]) {
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const pairs = links.map(l => [index.get(l.from)!, index.get(l.to)!] as const);
  const points = nodes.map((_, i) => {
    const r = 22 * Math.sqrt(i), angle = i * 2.399963;
    return { x: r * Math.cos(angle), y: r * Math.sin(angle) };
  });
  for (let step = 0; step < 54; step++) {
    const delta = points.map(p => ({ x: -.009 * p.x, y: -.009 * p.y }));
    const push = (i: number, j: number, strength: number) => {
      const dx = (points[j].x - points[i].x) * strength, dy = (points[j].y - points[i].y) * strength;
      delta[i].x += dx; delta[i].y += dy; delta[j].x -= dx; delta[j].y -= dy;
    };
    const buckets = new Map<string, number[]>();
    points.forEach((p, i) => {
      const col = Math.floor(p.x / 100), row = Math.floor(p.y / 100);
      for (let x = col-1; x <= col+1; x++) for (let y = row-1; y <= row+1; y++) {
        for (const j of buckets.get(`${x},${y}`) ?? []) {
          const dist = Math.max(1, Math.hypot(points[j].x-p.x, points[j].y-p.y));
          if (dist < 100) push(i, j, -.16 * (100-dist) / dist);
        }
      }
      const key = `${col},${row}`; const group = buckets.get(key); if (group) group.push(i); else buckets.set(key, [i]);
    });
    for (const [i,j] of pairs) { const d = Math.max(1, Math.hypot(points[i].x-points[j].x,points[i].y-points[j].y)); push(i,j,.035*(d-72)/d); }
    points.forEach((p,i) => { p.x += Math.max(-10, Math.min(10,delta[i].x)); p.y += Math.max(-10,Math.min(10,delta[i].y)); });
  }
  const xs = points.map(p=>p.x), ys = points.map(p=>p.y);
  const bounds = (ns:number[])=>ns.reduce(([lo,hi],v) => [Math.min(lo,v), Math.max(hi,v)], [0,0]);
  const [left,right]=bounds(xs), [top,bottom]=bounds(ys);
  return new Map(nodes.map((n,i)=>[n.id,{ x:(points[i].x-(left+right)/2)/Math.max(55,(right-left)/2), y:(points[i].y-(top+bottom)/2)/Math.max(55,(bottom-top)/2) }]));
}
