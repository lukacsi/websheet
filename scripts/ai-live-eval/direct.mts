/**
 * Direct DeepInfra diagnostic with a hard local cap (default 50,000 micro-USD = $0.05).
 * Same chunking, saved-source context, system prompt, response schema and validation as the app;
 * differs only in stream:true (to observe latency/looping) and a longer timeout.
 * The key is loaded by the app's own loader and never printed or written.
 * With --filter, a full answer is asked again for the same chunk (this chunk's
 * earlier rounds first in alreadyProposed) until one comes back short, like the app.
 * Usage: tsx direct.mts <label> [--variant baseline|v2] [--only a,b] [--dry]
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { readWorktreeProviderKey, DEEPINFRA_ENDPOINT, PROMPT_VERSION, SCHEMA_VERSION, MAX_TOKENS } = await import(`${ROOT}/server/preview/ai/config.ts`);
const { loadSavedSource } = await import(`${ROOT}/server/preview/ai/source.ts`);
const { buildProviderBody } = await import(`${ROOT}/server/preview/ai/provider-payload.ts`);
const { validateProposalSet } = await import(`${ROOT}/server/preview/ai/validation.ts`);
const { filterProposalSet } = await import(`${ROOT}/server/preview/ai/proposal-filter.ts`);
const { moreAfter } = await import(`${ROOT}/server/preview/ai/job-types.ts`);
const { normalizeEntityTerm } = await import(`${ROOT}/src/utils/notes-analysis/entities.ts`);
const FILTER = process.argv.includes('--filter');
const { chunkAiDocument } = await import(`${ROOT}/src/utils/notes-analysis/chunks.ts`);
import { CODEX, SESSIONS } from './fixtures.mts';
import { pricesFor, variantBody } from './variants.mts';
import { BIG_SESSION, LONG_CODEX, LONG_SESSION } from './long.mts';

const CAP_MICROS = 50_000;
const TIMEOUT_MS = 150_000; // same as the app's new provider timeout
const DIR = process.env.AI_EVAL_OUT ?? '/tmp/websheet-ai-eval';
import { mkdirSync } from 'node:fs'; mkdirSync(DIR, { recursive: true });
const SPEND_FILE = join(DIR, 'spend.json');
const label = process.argv[2] ?? 'direct';
const variantArg = process.argv.indexOf('--variant');
const variant = variantArg > 0 ? process.argv[variantArg + 1] : 'baseline';
const onlyArg = process.argv.indexOf('--only');
const only = onlyArg > 0 ? new Set(process.argv[onlyArg + 1].split(',')) : null;
const dry = process.argv.includes('--dry');

type Spend = { spentMicros: number; calls: { label: string; key: string; chunk: number; micros: number; known: boolean }[] };
const spend: Spend = existsSync(SPEND_FILE) ? JSON.parse(readFileSync(SPEND_FILE, 'utf8')) : { spentMicros: 0, calls: [] };
const saveSpend = () => writeFileSync(SPEND_FILE, JSON.stringify(spend, null, 2));
const [IN_PRICE, OUT_PRICE] = pricesFor(variant);
const microsFor = (prompt: number, completion: number) => Math.ceil(prompt * IN_PRICE + completion * OUT_PRICE);
const LONG = process.argv.includes('--long');
const BIG = process.argv.includes('--big');
const ALL_SESSIONS = BIG ? [BIG_SESSION] : LONG ? [LONG_SESSION] : SESSIONS;
const ALL_CODEX = LONG || BIG ? LONG_CODEX : CODEX;

const key = dry ? null : readWorktreeProviderKey(ROOT).key;
if (!dry && !key) { console.error('no key; nothing sent'); process.exit(1); }

const results = [];
for (const session of ALL_SESSIONS.filter((s) => !only || only.has(s.key))) {
  const characterId = `aieval-${label}-${session.key}`.slice(0, 64);
  const now = new Date().toISOString();
  const ids: Record<string, string> = {};
  const codex = session.codex.map((k) => { const e = ALL_CODEX.find((c) => c.key === k)!; const id = randomUUID(); ids[e.name] = id; return { id, type: e.type, name: e.name, aliases: e.aliases, detail: e.detail, createdAt: now, updatedAt: now }; });
  const sessionId = randomUUID();
  const notes = { general: '', entries: [...codex, { id: sessionId, type: 'session', name: session.name, detail: session.detail, createdAt: now, updatedAt: now }] };
  const record = { id: characterId, name: 'Wren Ashdown (AIEVAL)', notes: JSON.stringify(notes) };
  const chunks = await chunkAiDocument(session.detail, { characterId, entryId: sessionId, kind: 'entry' });
  const chunkResults = [];
  type Proposed = { name: string; aliases: string[]; type: string };
  const otherChunks: Proposed[] = [];
  for (const [index, chunk] of chunks.entries()) {
   const thisChunk: Proposed[] = [];
   const thisChunkUpdated: string[] = [];
   for (let round = 0; ; round++) {
    const seenNames = new Set<string>();
    const alreadyProposed = [...thisChunk, ...otherChunks].filter((entity) => { const k = normalizeEntityTerm(entity.name); if (seenNames.has(k)) return false; seenNames.add(k); return true; }).slice(0, 200);
    const saved = await loadSavedSource(async () => record, { characterId, entryId: sessionId, chunkId: chunk.id, expectedFingerprint: chunk.fingerprint, versions: { promptVersion: PROMPT_VERSION, schemaVersion: SCHEMA_VERSION } });
    const body = variantBody(variant, buildProviderBody({ ...saved, alreadyProposed }));
    const payload = JSON.stringify({ ...body, stream: true, stream_options: { include_usage: true } });
    const worst = microsFor(Buffer.byteLength(payload), (body.max_tokens as number) ?? MAX_TOKENS);
    if (dry) { console.log(JSON.stringify({ session: session.key, chunk: index + 1, bytes: Buffer.byteLength(payload), worstMicros: worst, known: saved.relevantEntities.map((e: any) => e.name) })); break; }
    if (spend.spentMicros + worst > CAP_MICROS) { console.log(JSON.stringify({ stop: 'local cap reached', spentMicros: spend.spentMicros, worst })); saveSpend(); process.exit(0); }

    // The app spaces submissions by 6.1 s; back-to-back calls here drew provider 429s.
    if (spend.calls.length && !dry) await new Promise((resolve) => setTimeout(resolve, 4000));
    const started = Date.now();
    let firstToken = 0; let content = ''; let usage: any = null; let finish: string | null = null; let error: string | null = null; let status = 0;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const send = () => fetch(DEEPINFRA_ENDPOINT, { method: 'POST', redirect: 'manual', signal: controller.signal, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: payload });
      let response = await send();
      // Eval-only (the app does not retry): "engine_overloaded" 429s are provider capacity, not our rate.
      for (let retry = 0; response.status === 429 && retry < 2; retry++) { await response.body?.cancel(); await new Promise((resolve) => setTimeout(resolve, 20_000)); response = await send(); }
      status = response.status;
      if (!response.ok || !response.body) { error = `http_${response.status}`; content = (await response.text()).slice(0, 400); }
      else {
        const decoder = new TextDecoder(); let buffer = '';
        for await (const part of response.body as any) {
          buffer += decoder.decode(part, { stream: true });
          let nl: number;
          while ((nl = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, nl).trim(); buffer = buffer.slice(nl + 1);
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (data === '[DONE]') continue;
            try {
              const event = JSON.parse(data);
              const delta = event.choices?.[0]?.delta?.content;
              if (delta) { if (!firstToken) firstToken = Date.now() - started; content += delta; }
              if (event.choices?.[0]?.finish_reason) finish = event.choices[0].finish_reason;
              if (event.usage) usage = event.usage;
            } catch { /* ignore keep-alive fragments */ }
          }
        }
      }
    } catch (e) { error = controller.signal.aborted ? 'timeout_150s' : `fetch_${(e as Error).name}`; }
    clearTimeout(timer);
    const ms = Date.now() - started;
    const known = !!usage;
    // A refused request (4xx error body, nothing generated) is not billed.
    const refused = status >= 400 && status < 500;
    const micros = known ? microsFor(usage.prompt_tokens ?? 0, usage.completion_tokens ?? 0) : refused ? 0 : worst;
    spend.spentMicros += micros; spend.calls.push({ label, key: session.key, chunk: index + 1, micros, known }); saveSpend();

    let raw: any = null; let state = 'failed'; let validation: string | null = null; let proposals: any = null; let dropped: any[] = []; let atCap = false;
    if (!error) {
      try { raw = JSON.parse(content); } catch { validation = 'json_parse_failed'; }
      if (raw) {
        const ctx = { chunkId: chunk.id, chunkText: chunk.text, sourceEntryId: sessionId, existingEntities: saved.existingEntities, alreadyProposed, alreadyUpdated: [...thisChunkUpdated], knownDetails: saved.knownDetails };
        if (FILTER) {
          try { const filtered = filterProposalSet(raw, ctx); proposals = filtered.proposals; dropped = filtered.dropped; atCap = filtered.atCap; state = 'review'; }
          catch (e: any) { validation = e.code ?? e.message; state = 'failed'; }
        } else {
          try { proposals = validateProposalSet(raw, ctx); state = 'review'; }
          catch (e: any) { validation = e.code ?? e.message; state = 'rejected'; proposals = { newEntities: raw.newEntities ?? [], relations: raw.relations ?? [] }; }
        }
      }
    }
    for (const entity of proposals?.newEntities ?? []) thisChunk.push({ name: entity.name, aliases: entity.aliases ?? [], type: entity.type });
    for (const update of proposals?.updates ?? []) thisChunkUpdated.push(update.entryId);
    const trailingWs = content.length - content.trimEnd().length;
    chunkResults.push({ chunkId: chunk.id, round, atCap, text: chunk.text, ms, firstTokenMs: firstToken, status, error, finish, usage, micros, contentChars: content.length, trailingWhitespace: trailingWs, state, validation, proposals, dropped, rawContent: content.length > 6000 ? `${content.slice(0, 3000)}…[${content.length} chars]…${content.slice(-500)}` : content });
    console.log(JSON.stringify({ session: session.key, chunk: index + 1, round, atCap, state, validation, error, finish, ms, firstTokenMs: firstToken, promptTok: usage?.prompt_tokens, complTok: usage?.completion_tokens, chars: content.length, trailingWs, entities: proposals?.newEntities?.length, updates: proposals?.updates?.length ?? 0, relations: proposals?.relations?.length, dropped: dropped.map((d) => d.code), micros, spent: spend.spentMicros }));
    if (!FILTER || state !== 'review' || !moreAfter(round, atCap, proposals)) break;
   }
   otherChunks.push(...thisChunk);
  }
  results.push({ key: session.key, characterId, sessionId, ids, chunks: chunkResults });
}
if (!dry) writeFileSync(join(DIR, `results-${label}.json`), JSON.stringify({ label, variant, model: variant === 'deepseek' ? 'DeepSeek-V4-Flash' : 'Qwen/Qwen3.5-9B', long: LONG, at: new Date().toISOString(), spentMicros: spend.spentMicros, results }, null, 2));
console.log(JSON.stringify({ done: label, spentMicros: spend.spentMicros, capMicros: CAP_MICROS }));
