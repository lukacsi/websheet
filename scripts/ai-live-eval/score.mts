/** Score a results-<label>.json against the gold labels in fixtures.mts. Usage: tsx score.mts results-r1.json [results-r2.json ...] */
import { readFileSync } from 'node:fs';
import { CODEX as BASE_CODEX, SESSIONS as BASE_SESSIONS } from './fixtures.mts';
import { BIG_SESSION, LONG_CODEX, LONG_SESSION } from './long.mts';
const SESSIONS = [...BASE_SESSIONS, LONG_SESSION, BIG_SESSION];
const CODEX = [...BASE_CODEX, ...LONG_CODEX];
const RAW = process.env.RAW === '1';

const norm = (s: string) => s.normalize('NFC').toLowerCase().replace(/^(the|a|an)\s+/u, '').replace(/[’']/gu, "'").replace(/\s+/gu, ' ').trim();
const same = (a: string, b: string) => {
  const x = norm(a), y = norm(b);
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  // Containment counts only when the shorter name is most of the longer one ("Ilse Varn" ~ "Captain Ilse Varn").
  return short.length > 3 && long.includes(short) && short.length / long.length >= 0.55;
};

for (const file of process.argv.slice(2)) {
  const run = JSON.parse(readFileSync(file, 'utf8'));
  const totals = { tp: 0, fn: 0, fp: 0, neutral: 0, typeOk: 0, typeBad: 0, relOk: 0, relExpected: 0, relOther: 0, failedChunks: 0, chunks: 0, cost: 0, crossChunkDupes: 0, updates: 0 };
  console.log(`\n=== ${file} (${run.model}) ===`);
  for (const result of run.results) {
    const fixture = SESSIONS.find((s) => s.key === result.key)!;
    const codexNames = Object.keys(result.ids);
    const proposed: { name: string; type: string; aliases: string[]; detail: string; chunk: number; tempId: string }[] = [];
    const relations: { from: string; kind: string; to: string }[] = [];
    const updates: { name: string; fact: string; quote: string; chunk: number }[] = [];
    result.chunks.forEach((chunk: any, index: number) => {
      totals.chunks++; totals.cost += chunk.usage?.costMicros ?? chunk.micros ?? 0;
      const usable = chunk.state === 'review' || (RAW && chunk.state === 'rejected' && chunk.proposals);
      if (!usable) { totals.failedChunks++; console.log(`  [${fixture.key}] chunk ${index + 1} ${chunk.state} ${chunk.validation ?? chunk.error?.code ?? chunk.error ?? ''}`.slice(0, 220)); return; }
      if (chunk.state === 'rejected') console.log(`  [${fixture.key}] chunk ${index + 1} rejected by app (${chunk.validation}); scored raw`);
      const temp = new Map<string, string>();
      for (const e of chunk.proposals.newEntities) { temp.set(e.tempId, e.name); proposed.push({ ...e, chunk: index + 1 }); }
      const ref = (r: any) => r.ref === 'source' ? 'party' : r.ref === 'new' ? temp.get(r.tempId) ?? r.tempId : codexNames.find((n) => result.ids[n] === r.id) ?? r.id;
      for (const r of chunk.proposals.relations) relations.push({ from: ref(r.from), kind: r.kind, to: ref(r.to) });
      for (const u of chunk.proposals.updates ?? []) updates.push({ name: codexNames.find((n) => result.ids[n] === u.entryId) ?? u.entryId, fact: u.fact, quote: u.evidence?.[0]?.quote ?? '', chunk: index + 1 });
    });
    // cross-chunk duplicates (same name proposed in two chunks of one session)
    const seen = new Map<string, number>();
    for (const p of proposed) { const k = norm(p.name); if (seen.has(k) && seen.get(k) !== p.chunk) totals.crossChunkDupes++; seen.set(k, p.chunk); }
    const lines: string[] = [];
    const matched = new Set<number>();
    for (const exp of fixture.gold.expect) {
      const idx = proposed.findIndex((p, i) => !matched.has(i) && [exp.name, ...(exp.alt ?? [])].some((n) => same(n, p.name)));
      if (idx < 0) { totals.fn++; lines.push(`    MISS  ${exp.name}`); continue; }
      matched.add(idx); totals.tp++;
      const p = proposed[idx];
      const typeOk = exp.types.includes(p.type as never);
      typeOk ? totals.typeOk++ : totals.typeBad++;
      lines.push(`    HIT   ${exp.name}  ←  "${p.name}" [${p.type}${typeOk ? '' : ` ✗ want ${exp.types.join('/')}`}]${p.aliases?.length ? ` aka ${p.aliases.join(', ')}` : ''}`);
    }
    proposed.forEach((p, i) => {
      if (matched.has(i)) return;
      const forbidden = fixture.gold.forbidden.some((n) => same(n, p.name)) || codexNames.some((n) => same(n, p.name)) || (CODEX.find((c) => codexNames.includes(c.name) && c.aliases?.some((a) => same(a, p.name))));
      const neutral = !forbidden && fixture.gold.neutral.some((n) => same(n, p.name));
      if (neutral) { totals.neutral++; lines.push(`    ok?   "${p.name}" [${p.type}] (neutral)`); }
      else { totals.fp++; lines.push(`    FP    "${p.name}" [${p.type}]${forbidden ? '  ← duplicate/forbidden' : ''}  — ${p.detail.slice(0, 70)}`); }
    });
    for (const exp of fixture.gold.relations) {
      totals.relExpected++;
      const hit = relations.find((r) => (same(r.from, exp.from) && same(r.to, exp.to)) || (same(r.to, exp.from) && same(r.from, exp.to)));
      if (hit && exp.kinds.includes(hit.kind)) { totals.relOk++; lines.push(`    REL✓  ${hit.from} -${hit.kind}-> ${hit.to}`); }
      else lines.push(`    REL✗  want ${exp.from} -${exp.kinds.join('|')}-> ${exp.to}${hit ? ` (got ${hit.kind})` : ''}`);
    }
    for (const r of relations) if (!fixture.gold.relations.some((e) => (same(r.from, e.from) && same(r.to, e.to)) || (same(r.to, e.from) && same(r.from, e.to)))) { totals.relOther++; lines.push(`    rel+  ${r.from} -${r.kind}-> ${r.to}`); }
    console.log(`  [${fixture.key}] chunks=${result.chunks.length} proposed=${proposed.length} relations=${relations.length}`);
    if (process.env.CODEX === '1') {
      const merged = new Map<string, { name: string; type: string; detail: string; aliases: Set<string>; chunks: Set<number> }>();
      for (const p of proposed) {
        const key = [...merged.keys()].find((k) => same(k, p.name) || [...merged.get(k)!.aliases].some((a) => same(a, p.name)));
        if (key) { const m = merged.get(key)!; m.chunks.add(p.chunk); p.aliases?.forEach((a) => m.aliases.add(a)); }
        else merged.set(p.name, { name: p.name, type: p.type, detail: p.detail, aliases: new Set(p.aliases ?? []), chunks: new Set([p.chunk]) });
      }
      console.log(`    --- resulting Codex additions (${merged.size} cards from ${proposed.length} proposals) ---`);
      for (const m of merged.values()) console.log(`    · [${m.type}] ${m.name}${m.aliases.size ? ` (aka ${[...m.aliases].join(', ')})` : ''} — ${m.detail.slice(0, 90)}${m.chunks.size > 1 ? `  [in ${m.chunks.size} chunks]` : ''}`);
    }
    for (const u of updates) lines.push(`    UPD   ${u.name} += "${u.fact}"  ← "${u.quote.slice(0, 80)}" (call ${u.chunk})`);
    totals.updates += updates.length;
    console.log(lines.join('\n'));
  }
  const precision = totals.tp / Math.max(1, totals.tp + totals.fp);
  const recall = totals.tp / Math.max(1, totals.tp + totals.fn);
  console.log(`\n  TOTAL entities: hit ${totals.tp}, missed ${totals.fn}, false+ ${totals.fp}, neutral ${totals.neutral} → precision ${(precision * 100).toFixed(0)}%, recall ${(recall * 100).toFixed(0)}%; type correct ${totals.typeOk}/${totals.typeOk + totals.typeBad}`);
  console.log(`  relations: expected found ${totals.relOk}/${totals.relExpected}, other ${totals.relOther}; failed chunks ${totals.failedChunks}/${totals.chunks}; cross-chunk dupes ${totals.crossChunkDupes}; updates ${totals.updates}; cost ${totals.cost} micro-USD`);
}
