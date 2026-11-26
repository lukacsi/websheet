import assert from 'node:assert/strict';
import * as workspace from '../src/utils/notes-workspace';
import * as parity from '../src/utils/notes-parity';
import type { NoteEntryType } from '../src/types/character';

let count = 0;
function check(name: string, run: () => void) { run(); count++; console.log(`✓ ${name}`); }
const parent = workspace.newNote('session', 'Parent');
const child = workspace.newNote('npc', 'Child');
parent.links = [{ targetId: child.id, kind: 'contains' }, { targetId: 'missing', kind: 'contains' }, { targetId: child.id, kind: 'legacy' }];
const entries = [parent, { ...child, aliases: ['Keeper'], updatedAt: '2099-01-01' }];
check('legacy outline and single filter preferences migrate additively', () => {
  const migrated = workspace.workspaceViewSchema.parse({ outline: true, filter: 'npc', selected: child.id });
  assert.equal(migrated.page, 'outline');
  assert.deepEqual(migrated.filters, ['npc']);
  assert.equal(migrated.selected, child.id);
  assert.equal(workspace.workspaceViewSchema.parse({ outline: true, page: 'journal', filters: [] }).page, 'journal');
  assert.deepEqual(workspace.workspaceViewSchema.parse({ filter: 'all' }).filters, []);
});
check('page return preserves branch, path, scroll and editor position across resume', () => {
  const view = workspace.workspaceViewSchema.parse({ page: 'outline', outlinePath: `${parent.id}>${child.id}`, outlineScroll: 270, collapsed: ['branch'], positions: { [child.id]: { start: 5, end: 7, scroll: 80 } } });
  const resumed = workspace.resolveWorkspaceView(null, workspace.encodeWorkspaceResume('character:test', view), 'character:test', entries);
  assert.deepEqual(resumed, view);
});
check('multiple filters union; name, aliases and contents search still intersect', () => {
  assert.equal(workspace.matchingEntryIds(entries, '', ['npc', 'session']).size, 2);
  assert.deepEqual([...workspace.matchingEntryIds(entries, 'keeper', ['npc', 'quest'])], [child.id]);
  assert.equal(workspace.matchingEntryIds(entries, '', ['loot']).size, 0);
});
check('counts and recency are derived without reordering manual data', () => {
  const before = JSON.stringify(entries);
  assert.deepEqual(parity.recentEntries(entries).map((entry) => entry.id), [child.id, parent.id]);
  assert.equal(parity.noteTypeCounts(entries).npc, 1);
  assert.equal(parity.noteTypeCounts(entries).quest, 0);
  assert.equal(JSON.stringify(entries), before);
});
check('all supported typed creation preserves requested type', () => {
  for (const type of ['npc', 'location', 'quest', 'loot', 'note', 'session'] satisfies NoteEntryType[]) assert.equal(workspace.newNote(type, 'Typed').type, type);
});
check('semantic edits preserve every hierarchy edge, missing targets and original order', () => {
  const changed = parity.editSemanticLink(parent.links!, 2, 'trusted-by');
  assert.deepEqual(changed?.slice(0, 2), parent.links!.slice(0, 2));
  assert.equal(changed?.[2].kind, 'trusted-by');
  assert.deepEqual(parity.editSemanticLink(parent.links!, 2, null), parent.links!.slice(0, 2));
  assert.equal(parity.editSemanticLink(parent.links!, 0, 'related'), null);
  assert.equal(parity.editSemanticLink(parent.links!, 1, null), null);
});
check('reserved kinds reject case/whitespace confusion without partial commits', () => {
  for (const kind of ['contains', ' Contains ', 'CONTAINS']) assert.equal(parity.editSemanticLink(parent.links!, 2, kind), null);
  assert.equal(parity.editSemanticLink(parent.links!, 2, 'custom-unknown')?.[2].kind, 'custom-unknown');
  assert.equal(parity.editSemanticLink([{ targetId: 'x', kind: ' Contains ' }], 0, 'related'), null);
});
check('semantic relation to an existing child is independent of nesting', () => {
  const links = parent.links!.slice(0, 2);
  assert.equal(parity.addSemanticLink(links, child.id).length, 3);
  assert.deepEqual(parity.addSemanticLink(links, child.id).slice(0, 2), links);
});
check('delete requires confirmation and deletes only the named entry/references', () => {
  assert.equal(parity.deleteNote(entries, child.id, false), entries);
  assert.deepEqual(parity.deleteNote(entries, child.id, true).map((entry) => entry.id), [parent.id]);
  assert.deepEqual(parity.deleteNote(entries, child.id, true)[0].links, [{ targetId: 'missing', kind: 'contains' }]);
  assert.equal(parity.deleteNote(entries, 'absent', true), entries);
});
check('Markdown snippets use parsed text rather than source markers', () => {
  assert.equal(parity.noteSnippet('## **Keeper** [vault](https://example.test)\n\n- clue'), 'Keeper vault clue');
});
check('cycle guard rejects descendants as parents, allows ordinary child nesting', () => {
  assert.equal(parity.wouldCreateNoteCycle(entries, child.id, parent.id), true);
  assert.equal(parity.wouldCreateNoteCycle(entries, parent.id, child.id), false);
  assert.equal(parity.wouldCreateNoteCycle(entries, parent.id, parent.id), true);
});
check('move publishes cross-parent unlink/link together and preserves unrelated legacy edges', () => {
  const other = workspace.newNote('location', 'Other');
  const moved = parity.moveOutlineEntry([...entries, other], child.id, parent.id, other.id);
  assert.deepEqual(moved[0].links, [{ targetId: 'missing', kind: 'contains' }, { targetId: child.id, kind: 'legacy' }]);
  assert.deepEqual(moved[2].links, [{ targetId: child.id, kind: 'contains' }]);
  assert.equal(parity.moveOutlineEntry(entries, parent.id, undefined, child.id), entries);
  assert.deepEqual(parity.moveOutlineEntry([...entries, other], other.id, undefined, undefined, parent.id).map((entry) => entry.id), [other.id, parent.id, child.id]);
});
check('root arrows skip nested array entries without altering hierarchy order', () => {
  const other = workspace.newNote('note', 'Other root');
  const next = parity.reorderOutlineRoot([...entries, other], other.id, -1);
  assert.deepEqual(next.map((entry) => entry.id), [other.id, child.id, parent.id]);
  assert.deepEqual(next[2].links, parent.links);
});
console.log(`\n${count} notes parity checks passed.`);
