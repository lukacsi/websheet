/**
 * AI-only chunk grouping regressions.
 *
 * Synthetic fixtures only: no provider, network, saved data, credentials or
 * owner content. Verifies that `chunkAiDocument` grafts coarse groups over the
 * unchanged fine-grained local blocks and that client/server scope, ids and
 * context-only cache identity agree.
 */
import assert from 'node:assert/strict';
import type { CharacterNotes, NoteEntry } from '../src/types/character';
import {
  chunkAiDocument,
  chunkDocument,
  type ChunkScope,
} from '../src/utils/notes-analysis/chunks';
import { entryChunks } from '../src/utils/notes-ai-workspace';
import { loadSavedSource } from '../server/preview/ai/source';

let total = 0;
let failed = 0;

async function check(label: string, fn: () => void | Promise<void>) {
  total++;
  try {
    await fn();
    console.log(`  ok ${label}`);
  } catch (error) {
    failed++;
    console.error(`  FAIL ${label}`);
    console.error(error);
  }
}

function scope(overrides: Partial<ChunkScope> = {}): ChunkScope {
  return { characterId: 'char-a', entryId: 'entry-a', kind: 'entry', ...overrides };
}

function entry(id: string, detail: string): NoteEntry {
  return {
    id,
    type: 'note',
    name: `Entry ${id}`,
    detail,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function loaderFor(notes: CharacterNotes) {
  return async (characterId: string) =>
    characterId === 'char-a' ? { notes: JSON.stringify(notes) } : null;
}

const VERSIONS = { promptVersion: 'verify-prompt', schemaVersion: 'verify-schema' };

async function main() {
  console.log('='.repeat(64));
  console.log('AI chunk grouping');
  console.log('='.repeat(64));

  await check('fine-grained local chunkDocument stays per-block', async () => {
    const blocks = await chunkDocument('One.\n\nTwo.', scope());
    assert.equal(blocks.length, 2);
    assert.deepEqual(blocks.map((chunk) => chunk.text), ['One.', 'Two.']);
  });

  await check('eligible same-heading blocks are grouped greedily with exact slice and offsets', async () => {
    const source = '## Section\n\nAlpha line.\n\nBeta line.\n\nGamma line.';
    const chunks = await chunkAiDocument(source, scope());
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].text, 'Alpha line.\n\nBeta line.\n\nGamma line.');
    assert.equal(chunks[0].start, source.indexOf('Alpha'));
    assert.equal(chunks[0].end, source.indexOf('Gamma') + 'Gamma line.'.length);
    assert.equal(source.slice(chunks[0].start, chunks[0].end), chunks[0].text);
    assert.deepEqual(chunks[0].headingPath, ['Section']);
    assert.equal(chunks[0].contextBefore, '');
    assert.equal(chunks[0].contextAfter, '');
  });

  await check('heading paths are barriers, including repeated identical headings', async () => {
    const sections = await chunkAiDocument('## A\n\nOne.\n\n## B\n\nTwo.', scope());
    assert.deepEqual(sections.map((chunk) => chunk.text), ['One.', 'Two.']);
    assert.deepEqual(sections[0].headingPath, ['A']);
    assert.notDeepEqual(sections[1].headingPath, sections[0].headingPath);

    const repeated = await chunkAiDocument('# Root\n\n## A\n\nOne.\n\n## A\n\nTwo.', scope());
    assert.equal(repeated.length, 2);
    assert.deepEqual(repeated.map((chunk) => chunk.text), ['One.', 'Two.']);
    assert.deepEqual(repeated[1].headingPath, repeated[0].headingPath);

    const nonWhiteGap = await chunkAiDocument('## A\n\nOne.\n\n---\n\nTwo.', scope());
    assert.deepEqual(nonWhiteGap.map((chunk) => chunk.text), ['One.', 'Two.']);
    assert.deepEqual(nonWhiteGap[1].headingPath, nonWhiteGap[0].headingPath);
  });

  await check('ordered exactly-once coverage of eligible original blocks', async () => {
    const source =
      '## A\n\nOne.\n\nTwo.\n\n## B\n\nThree.\n\nFour.\n\n## A\n\nFive.';
    const chunks = await chunkAiDocument(source, scope());
    assert.deepEqual(chunks.map((chunk) => chunk.text), [
      'One.\n\nTwo.',
      'Three.\n\nFour.',
      'Five.',
    ]);
    for (let index = 1; index < chunks.length; index += 1) {
      assert.ok(chunks[index - 1].end < chunks[index].start, 'groups stay ordered');
    }
    assert.deepEqual(
      chunks.map((chunk) => source.slice(chunk.start, chunk.end)),
      chunks.map((chunk) => chunk.text),
    );
    const joined = chunks.map((chunk) => chunk.text).join('\n\n');
    for (const block of ['One.', 'Two.', 'Three.', 'Four.', 'Five.']) {
      assert.equal(joined.split(block).length - 1, 1, `${block} appears exactly once`);
    }
  });

  await check('CRLF and whitespace-only gaps preserve original slices and offsets', async () => {
    const source = '## S\r\n\r\nFirst.\r\n\r\nSecond.\r\n\r\nThird.';
    const chunks = await chunkAiDocument(source, scope());
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].text, 'First.\r\n\r\nSecond.\r\n\r\nThird.');
    assert.equal(chunks[0].start, source.indexOf('First.'));
    assert.equal(chunks[0].end, source.indexOf('Third.') + 'Third.'.length);
    assert.equal(source.slice(chunks[0].start, chunks[0].end), chunks[0].text);

    const blanks = 'A.\n\n \t\n\nB.';
    const blankChunks = await chunkAiDocument(blanks, scope());
    assert.equal(blankChunks.length, 1);
    assert.equal(blankChunks[0].text, 'A.\n\n \t\n\nB.');
  });

  await check('Hungarian accents and emoji survive grouping byte-for-byte', async () => {
    const source = '## Napló\n\nÁrvíztűrő tükörfúrógép. 📜\n\nŐrült ödön 🧭.';
    const chunks = await chunkAiDocument(source, scope());
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].text, 'Árvíztűrő tükörfúrógép. 📜\n\nŐrült ödön 🧭.');
    assert.equal(source.slice(chunks[0].start, chunks[0].end), chunks[0].text);
    assert.equal(chunks[0].text.length, 'Árvíztűrő tükörfúrógép. 📜\n\nŐrült ödön 🧭.'.length);
  });

  await check('1200-unit boundary combines and 1201 stays split', async () => {
    const exact = `${'a'.repeat(598)}\n\n${'b'.repeat(600)}`;
    const exactChunks = await chunkAiDocument(exact, scope());
    assert.equal(exactChunks.length, 1);
    assert.equal(exactChunks[0].text.length, 1200);
    assert.equal(exactChunks[0].end - exactChunks[0].start, 1200);

    const over = `${'a'.repeat(598)}\n\n${'b'.repeat(601)}`;
    const overChunks = await chunkAiDocument(over, scope());
    assert.equal(overChunks.length, 2);
    assert.equal(overChunks[0].text, 'a'.repeat(598));
    assert.equal(overChunks[1].text, 'b'.repeat(601));
  });

  await check('oversize indivisible blocks stay whole and never truncate', async () => {
    const huge = 'x'.repeat(2000);
    const chunks = await chunkAiDocument(huge, scope());
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].text, huge);
    assert.equal(chunks[0].end - chunks[0].start, 2000);

    const mixed = await chunkAiDocument(`${huge}\n\ntail.`, scope());
    assert.equal(mixed.length, 2);
    assert.equal(mixed[0].text, huge);
    assert.equal(mixed[1].text, 'tail.');
  });

  await check('duplicate groups get distinct ids; stable groups survive offset shifts; scopes isolate', async () => {
    const docA = 'Same.\n\n## B\n\nSame.';
    const a = await chunkAiDocument(docA, scope());
    assert.equal(a.length, 2);
    assert.equal(a[0].text, 'Same.');
    assert.equal(a[1].text, 'Same.');
    assert.equal(a[0].fingerprint, a[1].fingerprint);
    assert.notEqual(a[0].id, a[1].id);

    const docB = 'Prefix.\n\n## C\n\nSame.\n\n## B\n\nSame.';
    const b = await chunkAiDocument(docB, scope());
    const bSame = b.filter((chunk) => chunk.text === 'Same.');
    assert.equal(bSame.length, 2);
    assert.equal(bSame[0].id, a[0].id);
    assert.equal(bSame[1].id, a[1].id);

    const otherEntry = await chunkAiDocument(docA, scope({ entryId: 'entry-b' }));
    assert.notEqual(a[0].fingerprint, otherEntry[0].fingerprint);
    assert.notEqual(a[0].id, otherEntry[0].id);
    const otherCharacter = await chunkAiDocument(docA, scope({ characterId: 'char-b' }));
    assert.notEqual(a[0].fingerprint, otherCharacter[0].fingerprint);
    assert.notEqual(a[0].id, otherCharacter[0].id);
  });

  await check('client entryChunks and server loadSavedSource agree exactly', async () => {
    const notes: CharacterNotes = {
      general: '# G\n\nGeneral one.\n\nGeneral two.',
      entries: [entry('entry-a', '# Main\n\nAlpha.\n\nBeta.')],
    };
    const loader = loaderFor(notes);

    const entryClient = await entryChunks(notes, 'char-a', 'entry-a');
    assert.equal(entryClient.length, 1);
    const entryServer = await loadSavedSource(loader, {
      characterId: 'char-a',
      entryId: 'entry-a',
      chunkId: entryClient[0].id,
      expectedFingerprint: entryClient[0].fingerprint,
      versions: VERSIONS,
    });
    assert.equal(entryServer.chunk.id, entryClient[0].id);
    assert.equal(entryServer.chunk.text, entryClient[0].text);
    assert.equal(entryServer.chunk.fingerprint, entryClient[0].fingerprint);
    assert.deepEqual(entryServer.context, {
      headingPath: entryClient[0].headingPath,
      before: entryClient[0].contextBefore,
      after: entryClient[0].contextAfter,
    });

    const generalClient = await entryChunks(notes, 'char-a', null);
    assert.equal(generalClient.length, 1);
    const generalServer = await loadSavedSource(loader, {
      characterId: 'char-a',
      entryId: null,
      chunkId: generalClient[0].id,
      expectedFingerprint: generalClient[0].fingerprint,
      versions: VERSIONS,
    });
    assert.equal(generalServer.chunk.id, generalClient[0].id);
    assert.equal(generalServer.chunk.text, generalClient[0].text);
    assert.deepEqual(generalServer.context.headingPath, generalClient[0].headingPath);
  });

  await check('heading text beyond 500 chars changes the scoped cache key', async () => {
    const longHeading = 'H'.repeat(520);
    const sourceA = `# ${longHeading}AAA\n\nTarget paragraph.`;
    const sourceB = `# ${longHeading}BBB\n\nTarget paragraph.`;
    const chunkA = (await chunkAiDocument(sourceA, scope()))[0];
    const chunkB = (await chunkAiDocument(sourceB, scope()))[0];
    assert.equal(chunkA.text, 'Target paragraph.');
    assert.equal(chunkB.text, 'Target paragraph.');
    assert.equal(chunkA.id, chunkB.id);
    assert.equal(chunkA.fingerprint, chunkB.fingerprint);

    const left = await loadSavedSource(loaderFor({ general: '', entries: [entry('entry-a', sourceA)] }), {
      characterId: 'char-a',
      entryId: 'entry-a',
      chunkId: chunkA.id,
      versions: VERSIONS,
    });
    const right = await loadSavedSource(loaderFor({ general: '', entries: [entry('entry-a', sourceB)] }), {
      characterId: 'char-a',
      entryId: 'entry-a',
      chunkId: chunkB.id,
      versions: VERSIONS,
    });
    assert.equal(left.chunk.id, right.chunk.id);
    assert.equal(left.sourceFingerprint, right.sourceFingerprint);
    assert.notEqual(left.cacheKey, right.cacheKey);
  });

  await check('ambiguous heading joins get distinct scoped cache keys', async () => {
    const flat = '# A > B\n\nTarget paragraph.';
    const nested = '## A\n\n### B\n\nTarget paragraph.';
    const flatChunk = (await chunkAiDocument(flat, scope()))[0];
    const nestedChunk = (await chunkAiDocument(nested, scope()))[0];
    assert.equal(flatChunk.id, nestedChunk.id);
    assert.deepEqual(flatChunk.headingPath, ['A > B']);
    assert.deepEqual(nestedChunk.headingPath, ['A', 'B']);

    const left = await loadSavedSource(loaderFor({ general: '', entries: [entry('entry-a', flat)] }), {
      characterId: 'char-a',
      entryId: 'entry-a',
      chunkId: flatChunk.id,
      versions: VERSIONS,
    });
    const right = await loadSavedSource(loaderFor({ general: '', entries: [entry('entry-a', nested)] }), {
      characterId: 'char-a',
      entryId: 'entry-a',
      chunkId: nestedChunk.id,
      versions: VERSIONS,
    });
    assert.notEqual(left.cacheKey, right.cacheKey);
  });

  console.log('');
  console.log(`${total - failed}/${total} AI grouping checks passed`);
  if (failed > 0) process.exitCode = 1;
}

await main();
