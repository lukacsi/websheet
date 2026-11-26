import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { captureNote, matchingEntryIds, mergeReviewedDelta, newNote, outlineVisibleIds, workspaceViewSchema, resolveWorkspaceView, encodeWorkspaceResume, persistWorkspaceView, hasWorkspaceCapture } from '../src/utils/notes-workspace';
import { entryChunks, chunkIdentity, sourceIsSaved, AiPublicationScope, aiSourceIdentity, shouldSubmitChunk } from '../src/utils/notes-ai-workspace';
import { analyzeNotes } from '../src/utils/notes-analysis';
import { currentSessionId, previewLine, recentLines } from '../src/utils/journal-rail';
import { nameCandidates, readIgnored, visibleCandidates, writeIgnored } from '../src/utils/notes-catchup';
import { codexBacklinks, codexStats, notesSectionOf, sessionAppearances, sortCodex } from '../src/utils/notes-codex';
import { constellation, starPositions } from '../src/utils/notes-constellation';
import { NotesMarkdown } from '../src/components/sheet/NotesMarkdown';
import type { PreviewAiAcceptedDelta, PreviewAiJob } from '../src/types/preview-ai';
import { combineDeltas, newestPerPart, reviewSources, sessionReviewJobs } from '../src/utils/notes-ai-review';
import type { CharacterNotes } from '../src/types/character';

let count = 0;
function check(name: string, action: () => void) { action(); count++; console.log(`✓ ${name}`); }
const session = newNote('session', 'Session one', 'Mira guards the vault.');
const npc = { ...newNote('npc', 'Mira', 'A keeper with a brass key.'), aliases: ['The Keeper'], fields: { secret: 'preserved' } };
session.links = [{ targetId: npc.id, kind: 'contains' }, { targetId: npc.id, kind: 'legacy-custom' }];
const notes: CharacterNotes = { entries: [session, npc], general: 'Reminders' };
check('constellation keeps distinct link kinds, repeated mentions, isolated notes and the scratchpad', () => {
  const sample = { entries: [{ ...session, detail: 'Mira spoke to The Keeper.', links: [...session.links!, { targetId: 'absent', kind: 'related' }] }, npc, newNote('note', 'Unlinked')], general: 'Mira' };
  const before = JSON.stringify(sample);
  const graph = constellation(sample, analyzeNotes(sample).mentions);
  assert.equal(graph.nodes.length, 4);
  assert.deepEqual(graph.links.map(l => [l.kind, l.label, l.count]), [['outline','contains',1],['relation','legacy-custom',1],['mention','mentions',2],['mention','mentions',1]]);
  const positions = starPositions(graph.nodes, graph.links);
  assert.equal(positions.size, 4);
  assert.ok([...positions.values()].every(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
  assert.equal(JSON.stringify(sample), before);
});
check('fresh journals prioritize writing while explicit view preferences remain unchanged', () => {
  const fresh = workspaceViewSchema.parse({});
  assert.equal(fresh.mode, 'write');
  assert.equal(fresh.context, false);
  const existing = workspaceViewSchema.parse({ mode: 'split', context: true });
  assert.equal(existing.mode, 'split');
  assert.equal(existing.context, true);
});
check('a new viewer lands on the overview; an existing writer with an unsent capture resumes their own view', () => {
  assert.equal(resolveWorkspaceView(null, null, 'character:legacy', [npc]).page, 'overview');
  assert.equal(resolveWorkspaceView(null, null, 'character:session', [session]).page, 'overview');
  const old = JSON.stringify({selected:session.id, capture:'mid-sentence', mode:'split'});
  const restored = resolveWorkspaceView(old, null, 'character:session', [session]);
  assert.equal(restored.page,'journal'); assert.equal(restored.capture,'mid-sentence'); assert.equal(restored.mode,'split');
});
check('content and alias search', () => {
  assert.deepEqual([...matchingEntryIds(notes.entries, 'brass', 'all')], [npc.id]);
  assert.deepEqual([...matchingEntryIds(notes.entries, 'keeper', 'npc')], [npc.id]);
  assert.equal(matchingEntryIds(notes.entries, 'keeper', 'session').size, 0);
});
check('outline search reveals ancestors without changing graph', () => {
  const before = JSON.stringify(notes);
  assert.deepEqual([...outlineVisibleIds(notes.entries, new Set([npc.id]))].sort(), [npc.id, session.id].sort());
  assert.equal(JSON.stringify(notes), before);
});
check('cyclic imported hierarchy terminates', () => {
  assert.equal(outlineVisibleIds([{ ...npc, links: [{ targetId: session.id, kind: 'contains' }] }, session], new Set([npc.id])).size, 2);
});
check('capture appends current session, not a new entity', () => {
  const result = captureNote(notes, 'Another clue.', session.id, false)!;
  assert.equal(result.notes.entries.length, 2);
  assert.equal(result.notes.entries[0].detail, 'Mira guards the vault.\n\n- Another clue.');
  assert.deepEqual(result.notes.entries[0].links, session.links);
  assert.equal(result.notes.entries[0].id, session.id);
  assert.deepEqual(result.notes.entries[1], npc);
});
check('capture preserves expert Markdown and standalone bodies verbatim', () => {
  for (const text of ['- clue', '* clue', '+ clue', '- [ ] task', '1. clue', '2) clue', '# Heading', '> quote', '`code`', '```code', '~~~code', '    indented code', 'first\nsecond', 'first\rsecond']) {
    assert.equal(captureNote(notes, text, session.id, false)!.notes.entries[0].detail, `${session.detail}\n\n${text}`);
  }
  assert.equal(captureNote(notes, 'plain clue', session.id, true)!.notes.entries.at(-1)!.detail, 'plain clue');
});
check('standalone / deleted session / empty capture', () => {
  assert.equal(captureNote(notes, 'Clue', session.id, true)!.notes.entries.at(-1)?.type, 'note');
  assert.equal(captureNote(notes, 'Clue', 'missing', false)!.notes.entries.length, 3);
  assert.equal(captureNote(notes, '  ', session.id, false), null);
});
check('first capture in a legacy notebook starts a session, later captures append without changing references', () => {
  const legacy = { entries: [npc], general: 'Keep this scratchpad.' };
  const first = captureNote(legacy, 'First clue', null, false)!;
  const next = captureNote(first.notes, 'Second clue', first.selected, false)!;
  assert.equal(next.selected, first.selected);
  assert.equal(next.notes.entries.length, 2);
  assert.equal(next.notes.entries[0], npc);
  assert.equal(next.notes.general, legacy.general);
  assert.equal(next.notes.entries[1].type, 'session');
  assert.equal(next.notes.entries[1].detail, '- First clue\n\n- Second clue');
});
check('view codec preserves selection, capture, branches, caret and scroll', () => {
  const view = workspaceViewSchema.parse({ selected: npc.id, session: session.id, back: session.id, search: 'keeper', capture: 'unfinished', collapsed: [session.id], positions: { [session.id]: { start: 6, end: 9, scroll: 120 } } });
  assert.deepEqual(workspaceViewSchema.parse(JSON.parse(JSON.stringify(view))), view);
  assert.equal(workspaceViewSchema.safeParse({ positions: { bad: { start: -1 } } }).success, false);
});
const addition = newNote('location', 'Vault');
const delta: PreviewAiAcceptedDelta = { acceptedJobId: 'job1', characterId: 'character1', source: { entryId: session.id, chunkId: 'chunk', fingerprint: 'abc' }, newEntries: [addition], links: [{ sourceId: session.id, targetId: addition.id, kind: 'visited' }], tempIdMap: { tmp_vault: addition.id } };
check('review merge adds minted IDs and preserves manual/unknown metadata', () => {
  const result = mergeReviewedDelta(notes, delta, new Set([addition.id]), new Map([[addition.id, { name: 'Edited vault' }]]));
  assert.equal(result.entries[2].id, delta.tempIdMap.tmp_vault);
  assert.equal(result.entries[2].name, 'Edited vault');
  assert.deepEqual(result.entries[1], npc);
  assert.deepEqual(result.entries[0].links?.slice(0, 2), session.links);
  assert.equal(result.general, notes.general);
});
check('review merge deduplicates repeated application and skips declined targets', () => {
  const result = mergeReviewedDelta(notes, delta, new Set([addition.id]), new Map());
  assert.deepEqual(mergeReviewedDelta(result, delta, new Set([addition.id]), new Map()), result);
  assert.deepEqual(mergeReviewedDelta(notes, delta, new Set(), new Map()), notes);
});
check('review merge appends chosen facts to existing entries without replacing prose', () => {
  const withUpdate: PreviewAiAcceptedDelta = { ...delta, newEntries: [], links: [], updates: [{ entryId: npc.id, fact: 'She now distrusts the Keeper.', quote: 'distrusts' }] };
  const result = mergeReviewedDelta(notes, withUpdate, new Set(), new Map(), '2026-11-26T00:00:00.000Z');
  const updated = result.entries.find((entry) => entry.id === npc.id)!;
  assert.equal(updated.detail, `${npc.detail.trimEnd()}\n\nShe now distrusts the Keeper.`);
  assert.equal(updated.updatedAt, '2026-11-26T00:00:00.000Z');
  assert.deepEqual({ ...updated, detail: npc.detail, updatedAt: npc.updatedAt }, npc, 'nothing else changes');
  assert.equal(result.entries[0], notes.entries[0], 'untouched entries keep their identity');
  assert.deepEqual(mergeReviewedDelta(result, withUpdate, new Set(), new Map(), '2026-12-01T00:00:00.000Z'), result, 'applying again adds nothing');
  const blank = { ...notes, entries: notes.entries.map((entry) => entry.id === npc.id ? { ...entry, detail: '' } : entry) };
  assert.equal(mergeReviewedDelta(blank, withUpdate, new Set(), new Map()).entries.find((entry) => entry.id === npc.id)!.detail, 'She now distrusts the Keeper.');
});
check('session review takes each current part\'s newest reviewable job, in note order', () => {
  const aiJob = (id: string, chunkId: string, createdAt: string, state: PreviewAiJob['state'] = 'review', round?: number): PreviewAiJob => ({ id, characterId: 'character1', entryId: session.id, chunkId, state, createdAt, updatedAt: createdAt, cacheHit: false, accepted: false, ...(round ? { round } : {}) });
  const jobs = [
    aiJob('b-old', 'chunkB', '2026-11-26T10:00:00Z'),
    aiJob('b-new', 'chunkB', '2026-11-26T11:00:00Z'),
    aiJob('a', 'chunkA', '2026-11-26T10:30:00Z'),
    aiJob('a-more', 'chunkA', '2026-11-26T10:31:00Z', 'review', 1),
    aiJob('c-failed', 'chunkC', '2026-11-26T10:00:00Z', 'failed'),
    aiJob('gone', 'chunkOld', '2026-11-26T09:00:00Z'),
    { ...aiJob('other', 'chunkA', '2026-11-26T12:00:00Z'), entryId: 'other-entry' },
  ];
  assert.deepEqual(sessionReviewJobs(jobs, session.id, ['chunkA', 'chunkB', 'chunkC']).map((job) => job.id), ['a', 'a-more', 'b-new']);
  assert.deepEqual(newestPerPart(jobs, session.id).map((job) => job.id).sort(), ['a', 'a-more', 'b-new', 'c-failed', 'gone']);
  const running = aiJob('b-running', 'chunkB', '2026-11-26T09:30:00Z', 'running');
  assert.ok(newestPerPart([...jobs, running], session.id).includes(running), 'an older job still running stays visible');
});
check('combined review folds repeated cards, remaps their links and keeps every part\'s source', () => {
  const vault = newNote('location', 'Lantern Vault');
  const vaultAgain = { ...newNote('location', 'The Vault'), aliases: ['Lantern Vault'] };
  const heron = newNote('loot', 'Gray Heron');
  const vaultThird = newNote('location', 'The Vault');
  const part = (id: string, chunkId: string, newEntries: PreviewAiAcceptedDelta['newEntries'], extra: Partial<PreviewAiAcceptedDelta> = {}): { jobId: string; delta: PreviewAiAcceptedDelta } => ({ jobId: id, delta: { acceptedJobId: id, characterId: 'character1', source: { entryId: session.id, chunkId, fingerprint: `f-${chunkId}` }, newEntries, links: [], tempIdMap: Object.fromEntries(newEntries.map((entry, index) => [`tmp_${index}`, entry.id])), ...extra } });
  const fact = { entryId: npc.id, fact: 'She fears the cult.', quote: 'fears' };
  const combined = combineDeltas([
    part('j1', 'chunkA', [vault], { updates: [fact] }),
    part('j2', 'chunkB', [vaultAgain, heron], { links: [{ sourceId: session.id, targetId: vaultAgain.id, kind: 'visited' }, { sourceId: heron.id, targetId: vaultAgain.id, kind: 'related' }], updates: [{ ...fact, fact: 'she fears  the cult.' }, { entryId: npc.id, fact: 'She owns a boat.', quote: 'boat' }] }),
    part('j3', 'chunkC', [vaultThird]),
  ]);
  assert.deepEqual(combined.newEntries.map((entry) => entry.name), ['Lantern Vault', 'Gray Heron'], 'a card proposed again (by alias, or by a folded card\'s other name) is folded into the first');
  assert.deepEqual(combined.links, [{ sourceId: session.id, targetId: vault.id, kind: 'visited' }, { sourceId: heron.id, targetId: vault.id, kind: 'related' }], 'links follow the folded card');
  assert.deepEqual(combined.updates?.map((update) => update.fact), ['She fears the cult.', 'She owns a boat.']);
  assert.deepEqual(reviewSources(combined).map((source) => source.chunkId), ['chunkA', 'chunkB', 'chunkC']);
  assert.equal(combined.acceptedJobId, 'j1+j2+j3');
  const merged = mergeReviewedDelta(notes, combined, new Set(combined.newEntries.map((entry) => entry.id)), new Map(), '2026-11-26T00:00:00.000Z');
  assert.equal(merged.entries.length, notes.entries.length + 2);
  assert.ok(merged.entries.find((entry) => entry.id === npc.id)!.detail.endsWith('She fears the cult.\n\nShe owns a boat.'));
  assert.throws(() => combineDeltas([part('j1', 'chunkA', []), { jobId: 'x', delta: { ...part('x', 'chunkB', []).delta, source: { entryId: 'elsewhere', chunkId: 'c', fingerprint: 'f' } } }]), /different notes/);
});
check('source guard rejects unsaved source / deleted source / context change', () => {
  assert.equal(sourceIsSaved(notes, notes, session.id), true);
  assert.equal(sourceIsSaved({ ...notes, general: 'unsaved' }, notes, session.id), false);
  assert.equal(sourceIsSaved(notes, notes, 'deleted'), false);
});
check('safe Markdown links names without executing HTML or linking code/URLs/anchors', () => {
  const source = 'Mira and **The Keeper**. `Mira` [Mira](https://example.test) https://example.test/Mira\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1))';
  const analysis = analyzeNotes({ ...notes, general: source });
  const html = renderToStaticMarkup(createElement(NotesMarkdown, { text: source, spans: analysis.spansBySource.__general__ ?? [], entryIds: new Set([npc.id]), onOpen: () => {} }));
  assert.equal((html.match(/class="note-mention"/g) ?? []).length, 2);
  assert.ok(!html.includes('<script'));
  assert.ok(!html.includes('href="javascript:'));
  assert.ok(html.includes('<code>Mira</code>'));
});
const chunks = await entryChunks(notes, 'character1', session.id);
check('logical chunks use SHA fingerprint, scoped identity, and saved content', () => {
  assert.match(chunks[0].fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(chunkIdentity(chunks[0], notes), chunkIdentity(chunks[0], structuredClone(notes)));
  assert.notEqual(chunkIdentity(chunks[0], notes), chunkIdentity(chunks[0], { ...notes, entries: [session, { ...npc, aliases: ['Keeper', 'Mira'] }] }));
});
check('manual retry bypasses attempted chunks; automatic attempts never loop', () => {
  const attempted = new Set(['chunk']);
  assert.equal(shouldSubmitChunk(true, new Set(['chunk']), attempted, 'chunk'), true);
  assert.equal(shouldSubmitChunk(false, new Set(), attempted, 'chunk'), false);
  assert.equal(shouldSubmitChunk(false, new Set(['chunk']), new Set(), 'chunk'), false);
  assert.equal(shouldSubmitChunk(false, new Set(), new Set(), 'changed'), true);
});
check('publication generations reject A → B → A and old-entry results even if transport ignores abort', () => {
  const lifecycle = new AiPublicationScope();
  lifecycle.enter('A', null);
  const consent = lifecycle.begin();
  lifecycle.enter('B', null);
  const current = lifecycle.begin();
  assert.equal(consent.current(), false);
  assert.equal(consent.signal.aborted, true);
  lifecycle.enter('A', null);
  assert.equal(consent.current(), false);
  assert.equal(current.current(), false);
  const review = lifecycle.begin();
  lifecycle.enter('A', 'entry');
  assert.equal(review.current(), false);
  const latest = lifecycle.begin();
  latest.finish();
  assert.equal(latest.current(), false);
  lifecycle.invalidate();
});
check('source identities distinguish scratchpad, literal null, characters and separator-containing IDs', () => {
  const keys = [aiSourceIdentity('A', null), aiSourceIdentity('A', 'null'), aiSourceIdentity('B', null), aiSourceIdentity('A:B', 'C'), aiSourceIdentity('A', 'B:C')];
  assert.equal(new Set(keys).size, keys.length);
});
check('overview shows the newest session without silently appending captures to it', () => {
  const newest = { ...newNote('session', 'Newest'), createdAt: '2030-01-01T00:00:00.000Z' };
  const initial = resolveWorkspaceView(null, null, 'character:A', [...notes.entries, newest]);
  assert.equal(initial.selected, newest.id);
  assert.equal(initial.session, null);
  const jot = captureNote({ entries: [newest], general: '' }, 'New game', initial.session, initial.standalone)!;
  assert.notEqual(jot.selected, newest.id);
  assert.equal(jot.notes.entries[0], newest);
  const explicit = workspaceViewSchema.parse({ selected: null, session: null });
  const durable = encodeWorkspaceResume('character:A', explicit);
  assert.equal(resolveWorkspaceView(null, durable, 'character:A', notes.entries).selected, null);
  assert.equal(resolveWorkspaceView(null, durable, 'character:A', notes.entries).session, null);
  assert.equal(resolveWorkspaceView(null, durable, 'character:B', [newest]).selected, newest.id);
});
check('durable resume excludes capture; an existing tab owns its cursor/capture over another writer', () => {
  const view = workspaceViewSchema.parse({ selected: npc.id, session: session.id, capture: 'UNCOMMITTED PRIVATE CAPTURE', outline: true, positions: { [npc.id]: { start: 10, end: 10, scroll: 200 } } });
  const durable = encodeWorkspaceResume('character:A', view);
  assert.ok(!durable.includes('UNCOMMITTED PRIVATE CAPTURE'));
  const fresh = resolveWorkspaceView(null, durable, 'character:A', notes.entries);
  assert.equal(fresh.capture, '');
  assert.deepEqual(fresh.positions, view.positions);
  const own = { ...view, positions: { [npc.id]: { start: 30, end: 30, scroll: 500 } } };
  assert.deepEqual(resolveWorkspaceView(JSON.stringify(own), durable, 'character:A', notes.entries), own);
  assert.equal(resolveWorkspaceView('broken JSON', durable, 'character:A', notes.entries).selected, npc.id);
});
check('capture warning covers inactive scoped buffers and creation moves only the owned tab view', () => {
  function storage() {
    const data = new Map<string, string>();
    return { get length() { return data.size; }, key: (index: number) => [...data.keys()][index] ?? null, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
  }
  const stores = { local: storage(), session: storage() };
  const draft = workspaceViewSchema.parse({ capture: 'owned buffer' });
  persistWorkspaceView('new:tab', draft, stores);
  assert.equal(hasWorkspaceCapture(stores.session), true);
  persistWorkspaceView('character:A', draft, stores, 'new:tab');
  assert.equal(stores.session.getItem('websheet:workspace:v1:new:tab'), null);
  assert.ok(!stores.local.getItem('websheet:resume:v1:character:A')!.includes('owned buffer'));
  persistWorkspaceView('character:A', { ...draft, capture: '' }, stores);
  assert.equal(hasWorkspaceCapture(stores.session), false);
});
check('journal rail targets the workspace session, else the newest, and previews Markdown as plain lines', () => {
  const older = { ...newNote('session', 'Older'), createdAt: '2026-01-01T00:00:00.000Z' };
  const newer = { ...newNote('session', 'Newer'), createdAt: '2026-02-01T00:00:00.000Z' };
  const sample: CharacterNotes = { entries: [older, npc, newer], general: '' };
  const data = new Map<string, string>();
  const store = { get length() { return data.size; }, key: (index: number) => [...data.keys()][index] ?? null, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
  const stores = { local: store, session: store };
  assert.equal(currentSessionId(sample, null), newer.id);
  assert.equal(currentSessionId({ entries: [npc], general: '' }, null), null);
  persistWorkspaceView('character:R', workspaceViewSchema.parse({ session: older.id }), stores);
  assert.equal(currentSessionId(sample, 'character:R', stores), older.id);
  persistWorkspaceView('character:R', workspaceViewSchema.parse({ session: 'deleted' }), stores);
  assert.equal(currentSessionId(sample, 'character:R', stores), newer.id);
  assert.equal(JSON.stringify(sample.entries.map((entry) => entry.id)), JSON.stringify([older.id, npc.id, newer.id]), 'lookup must not reorder the notebook');
  assert.equal(previewLine('## Session 01'), 'Session 01');
  assert.equal(previewLine('- [ ] Recover the bell'), '○ Recover the bell');
  assert.equal(previewLine('[x] Ask the Keeper'), '✓ Ask the Keeper');
  assert.equal(previewLine('> 2. quoted item'), 'quoted item');
  assert.deepEqual(recentLines(Array.from({ length: 12 }, (_, index) => `- line ${index}`).join('\n\n')).length, 8);
});
check('codex: legacy library views open the Codex, and the nav section follows the open page', () => {
  assert.equal(workspaceViewSchema.parse({ page: 'library' }).page, 'codex');
  assert.equal(workspaceViewSchema.parse({ page: 'entry' }).page, 'entry');
  assert.equal(notesSectionOf('overview', undefined), 'journal');
  assert.equal(notesSectionOf('journal', session), 'journal');
  assert.equal(notesSectionOf('journal', undefined), 'journal', 'the scratchpad belongs to the journal');
  assert.equal(notesSectionOf('journal', npc), 'codex', 'editing a codex entry keeps Codex selected');
  assert.equal(notesSectionOf('entry', npc), 'codex');
  assert.equal(notesSectionOf('outline', undefined), 'tools');
});
check('codex: entry pages list each session that names the entry, newest first, with the mentioning lines', () => {
  const keeper = { ...newNote('npc', 'Ilse'), aliases: ['the Captain'] };
  const quest = newNote('quest', 'Find the bell', 'Ilse knows where it rang.');
  const first = { ...newNote('session', 'One', '## Arrival\n- Met Ilse at the docks.\n- Weather was poor.\n- Ilse and the Captain argued — Ilse won.'), createdAt: '2026-11-01T00:00:00.000Z' };
  const second = { ...newNote('session', 'Two', '> the Captain owes us 40 gp'), createdAt: '2026-11-08T00:00:00.000Z' };
  const third = { ...newNote('session', 'Three', 'Nothing about her.'), createdAt: '2026-11-15T00:00:00.000Z' };
  const entries = [first, keeper, quest, second, third];
  const sample = { entries, general: 'Ilse' };
  const before = JSON.stringify(sample);
  const analysis = analyzeNotes(sample);
  const seen = sessionAppearances(keeper.id, entries, analysis);
  assert.deepEqual(seen.map((item) => item.session.name), ['Two', 'One']);
  assert.deepEqual(seen[0].lines, ['the Captain owes us 40 gp']);
  assert.deepEqual(seen[1].lines, ['Met Ilse at the docks.', 'Ilse and the Captain argued — Ilse won.'], 'one line per mentioning line, Markdown stripped');
  assert.deepEqual(codexBacklinks(keeper.id, entries, analysis).map((item) => item.name), ['Find the bell'], 'sessions and the scratchpad are not codex backlinks');
  const stats = codexStats(entries, analysis);
  assert.deepEqual(stats.get(keeper.id), { sessions: 2, lastSeen: second.createdAt });
  assert.deepEqual(stats.get(quest.id), { sessions: 0, lastSeen: null });
  assert.equal(stats.has(first.id), false, 'sessions are not codex cards');
  assert.deepEqual(sortCodex([quest, keeper], stats).map((item) => item.name), ['Ilse', 'Find the bell'], 'recently seen at the table first');
  assert.equal(JSON.stringify(sample), before, 'codex derivation never mutates notes');
});
check('catch-up finds names the Codex does not know, without AI, and folds short forms into full names', () => {
  const text = [
    '## Session 3 — The Sunken Choir',
    '- Met Captain Ilse Varn at the docks of Port Salt. She owes the Guild of Lamps 40 gp.',
    '- Then I asked Ilse about the Drowned Stair. HP down to 12.',
    '- After the fight, Brother Odo joined us. Odo knows Mira.',
    'Ping Bo rolled a nat 20. Monday we continue.',
    '```', 'Secret Thing', '```',
  ].join('\n');
  const mira = { ...newNote('npc', 'Mira Voss'), aliases: ['Mira'] };
  const entries = [mira, newNote('location', 'Drowned Stair')];
  const before = JSON.stringify(entries);
  const found = nameCandidates(text, entries, ['Ping Bo']);
  assert.deepEqual(found.map((item) => [item.name, item.count]), [['Captain Ilse Varn', 2], ['Brother Odo', 2], ['Sunken Choir', 1], ['Port Salt', 1], ['Guild of Lamps', 1]]);
  assert.ok(!found.some((item) => /^(Met|Then|After|Monday|HP|Secret)/u.test(item.name)), 'sentence openers, dates, stats and code are not names');
  assert.equal(found[0].line, 'Met Captain Ilse Varn at the docks of Port Salt. She owes the Guild of Lamps 40 gp.');
  assert.equal(JSON.stringify(entries), before);
  assert.deepEqual(nameCandidates('', entries), []);
  const store = new Map<string, string>();
  const local = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); }, key: () => null, length: 0 };
  writeIgnored('character:C', ['port salt'], { local, session: null });
  assert.deepEqual(readIgnored('character:C', { local, session: null }), ['port salt']);
  assert.deepEqual(readIgnored('character:other', { local, session: null }), [], 'ignores are per character');
  assert.ok(!visibleCandidates(text, entries, ['Ping Bo'], ['port salt']).some((item) => item.name === 'Port Salt'));
  store.set('websheet:catchup-ignored:v1:character:C', '{bad');
  assert.deepEqual(readIgnored('character:C', { local, session: null }), [], 'corrupt storage never blocks catch-up');
  assert.deepEqual(readIgnored('character:C', { local: null, session: null }), []);
  assert.equal(workspaceViewSchema.parse({ page: 'catchup' }).page, 'catchup');
  assert.equal(notesSectionOf('catchup', session), 'journal');
});
console.log(`\n${count} workspace checks passed.`);
