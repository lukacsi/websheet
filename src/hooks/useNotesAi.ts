import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { useCharacterSheet } from './useCharacterSheet';
import { PreviewAiClientError, previewAiClient } from '@/api/preview-ai';
import { readPreviewRuntimeConfig } from '@/api/preview';
import type { PreviewAiAcceptedDelta, PreviewAiJob, PreviewAiStatus } from '@/types/preview-ai';
import { combineDeltas, reviewSources, sessionReviewJobs, type ReviewDelta } from '@/utils/notes-ai-review';
import { AiPublicationScope, aiSourceIdentity, chunkIdentity, entryChunks, shouldSubmitChunk, sourceIsSaved, type AiPublication } from '@/utils/notes-ai-workspace';
import { mergeReviewedDelta } from '@/utils/notes-workspace';
import { entityAliases, normalizeEntityTerm } from '@/utils/notes-analysis';
import type { NoteEntry } from '@/types/character';
import { createSubmissionLane, submitSerially } from '@/utils/notes-ai-submission';

const activeJob = (job: PreviewAiJob) => job.state === 'queued' || job.state === 'running';
export function useNotesAi(sheet: ReturnType<typeof useCharacterSheet>, entryId: string | null, active: boolean) {
  const [status, setStatus] = useState<PreviewAiStatus | null>(null);
  const [jobs, setJobs] = useState<PreviewAiJob[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pollEpoch, setPollEpoch] = useState(0);
  const [pending, setPending] = useState<ReviewDelta | null>(null);
  const [lifecycle] = useState(() => new AiPublicationScope());
  const manual = useRef<AiPublication | null>(null);
  const batch = useRef<AiPublication | null>(null);
  const lane = useRef(createSubmissionLane());
  const eligibility = useRef({ active, enabled: false });
  const latest = useRef(sheet);
  useLayoutEffect(() => { latest.current = sheet; });
  const baselines = useRef(new Map<string, Set<string>>());
  const submitted = useRef(new Set<string>());
  const scope = sheet.savedId ?? '';
  useLayoutEffect(() => {
    lifecycle.enter(scope, entryId);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- invalidate entry-bound actions before paint
    setPending(null); setBusy(false); setSubmitting(false); setError('');
    return () => lifecycle.invalidate();
  }, [scope, entryId, lifecycle]);
  const preview = !!readPreviewRuntimeConfig();
  const enabled = status?.configured && status.characterConsent && status.status === 'ready';
  useLayoutEffect(() => { eligibility.current = { active, enabled: !!enabled }; });
  const report = (failure: unknown) => setError(failure instanceof Error ? failure.message : 'AI unavailable. Your notes are unaffected.');
  async function load(publication: AiPublication) {
    if (!scope || !preview || !publication.current()) return;
    const [nextStatus, nextJobs] = await Promise.all([previewAiClient.status(scope, publication.signal), previewAiClient.jobs(scope, publication.signal)]);
    if (!publication.current()) return;
    setStatus(nextStatus); setJobs(nextJobs.jobs);
  }
  const loadEvent = useEffectEvent(load);
  const seedBaseline = useEffectEvent(async (publication: AiPublication) => {
    if (!scope || !sheet.lastSavedCharacter) return;
    const key = aiSourceIdentity(scope, entryId);
    if (baselines.current.has(key)) return;
    const savedNotes = sheet.lastSavedCharacter.notes;
    const chunks = await entryChunks(savedNotes, scope, entryId);
    if (publication.current() && !baselines.current.has(key)) baselines.current.set(key, new Set(chunks.map((chunk) => chunkIdentity(chunk, savedNotes))));
  });
  useEffect(() => {
    const publication = lifecycle.begin();
    void seedBaseline(publication).catch((failure: unknown) => { if (publication.current()) report(failure); }).finally(publication.finish);
    return publication.finish;
  }, [scope, entryId, lifecycle]);
  useEffect(() => {
    const publication = lifecycle.begin();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- character-bound remote state
    setStatus(null); setJobs([]); setPending(null); setError('');
    void loadEvent(publication).catch((failure: unknown) => { if (publication.current()) report(failure); }).finally(publication.finish);
    return publication.finish;
  }, [scope, entryId, preview, lifecycle]);

  const hasActiveJobs = jobs.some(activeJob);
  useEffect(() => {
    if (!hasActiveJobs) return;
    const publication = lifecycle.begin();
    let count = 0;
    const timer = window.setInterval(() => {
      count += 1;
      if (!publication.current()) return;
      if (count > 60) { window.clearInterval(timer); setError('Polling paused after two minutes. Refresh AI status to continue.'); return; }
      void loadEvent(publication).catch((failure: unknown) => { if (publication.current()) report(failure); });
    }, 2000);
    return () => { clearInterval(timer); publication.finish(); };
  }, [hasActiveJobs, scope, entryId, pollEpoch, lifecycle]);

  async function analyzeSaved(isManual: boolean, publication: AiPublication) {
    if (lane.current.running || batch.current?.current()) return;
    const saved = sheet.lastSavedCharacter;
    if (!publication.current() || !scope || !saved || sheet.saveStatus.state !== 'saved' || !sourceIsSaved(sheet.character.notes, saved.notes, entryId)) return;
    const chunks = await entryChunks(saved.notes, scope, entryId);
    if (!publication.current()) return;
    const key = aiSourceIdentity(scope, entryId);
    const previous = baselines.current.get(key);
    const identities = new Set(chunks.map((chunk) => chunkIdentity(chunk, saved.notes)));
    baselines.current.set(key, identities);
    if (!enabled || !active) return;
    batch.current = publication;
    setSubmitting(true);
    const current = () => {
      const value = latest.current;
      return publication.current() && eligibility.current.active && eligibility.current.enabled && value.savedId === scope && value.saveStatus.state === 'saved' && !!value.lastSavedCharacter && sourceIsSaved(value.character.notes, saved.notes, entryId) && sourceIsSaved(value.lastSavedCharacter.notes, saved.notes, entryId);
    };
    try {
      await submitSerially(lane.current, chunks.filter((chunk) => shouldSubmitChunk(isManual, previous, submitted.current, chunkIdentity(chunk, saved.notes))), {
        characterId: scope, entryId,
        signal: publication.signal, current,
        submit: async (chunk) => {
          submitted.current.add(chunkIdentity(chunk, saved.notes));
          const response = await previewAiClient.extract({ characterId: scope, entryId, chunkId: chunk.id, expectedFingerprint: chunk.fingerprint }, publication.signal);
          if (response.job.characterId !== scope || response.job.entryId !== entryId || response.job.chunkId !== chunk.id) throw new Error('AI submission scope mismatch; remaining submissions stopped.');
          return response.job;
        },
        submitMore: async (chunk, previous) => {
          let response: Awaited<ReturnType<typeof previewAiClient.extract>>;
          try { response = await previewAiClient.extract({ characterId: scope, entryId, chunkId: chunk.id, expectedFingerprint: chunk.fingerprint, continueJobId: previous.id }, publication.signal); }
          catch (failure) {
            // The earlier round was dismissed or evicted meanwhile: nothing was queued, so this chunk is simply done.
            if (failure instanceof PreviewAiClientError && (failure.code === 'ai_no_more_proposals' || failure.code === 'ai_job_not_found')) return null;
            throw failure;
          }
          if (response.job.characterId !== scope || response.job.entryId !== entryId || response.job.chunkId !== chunk.id) throw new Error('AI submission scope mismatch; remaining submissions stopped.');
          return response.job;
        },
        poll: async (job) => {
          const response = await previewAiClient.jobs(job.characterId, publication.signal);
          const updated = response.jobs.find((item) => item.id === job.id && item.characterId === job.characterId && item.entryId === job.entryId && item.chunkId === job.chunkId);
          if (!updated) throw new Error('AI job status unavailable; remaining submissions stopped.');
          return updated;
        },
        publish: (job) => { if (job.characterId === scope && job.entryId === entryId) setJobs((value) => [job, ...value.filter((item) => item.id !== job.id)]); },
      });
    } finally {
      if (batch.current === publication) { batch.current = null; setSubmitting(false); }
    }
    if (!publication.current()) return;
    for (const job of jobs.filter((item) => activeJob(item) && item.entryId === entryId)) {
      if (!publication.current()) return;
      if (!chunks.some((chunk) => chunk.id === job.chunkId)) await previewAiClient.action(scope, job.id, 'cancel', publication.signal);
    }
  }
  const analyzeEvent = useEffectEvent(analyzeSaved);
  const savedNotes = sheet.lastSavedCharacter?.notes;
  const savedState = sheet.saveStatus.state;
  useEffect(() => {
    const publication = lifecycle.begin();
    const timer = window.setTimeout(() => { void analyzeEvent(false, publication).catch((failure: unknown) => { if (publication.current()) report(failure); }).finally(publication.finish); }, 1300);
    return () => { clearTimeout(timer); publication.finish(); };
  }, [scope, entryId, savedNotes, savedState, enabled, active, lifecycle]);

  async function accept(job: PreviewAiJob, publication: AiPublication) {
    if (job.entryId !== entryId || job.characterId !== scope) return;
    if (sheet.saveStatus.state !== 'saved' || !sheet.lastSavedCharacter || !sourceIsSaved(sheet.character.notes, sheet.lastSavedCharacter.notes, job.entryId)) throw new Error('Save the current notes before reviewing this suggestion.');
    const chunks = await entryChunks(sheet.lastSavedCharacter.notes, scope, job.entryId);
    if (!publication.current()) return;
    const chunk = chunks.find((item) => item.id === job.chunkId);
    if (!chunk) throw new Error('Source changed. Analyze the saved entry again.');
    const response = await previewAiClient.accept(scope, job.id, chunk.fingerprint, publication.signal);
    if (!publication.current()) return;
    if (response.delta.characterId !== scope || response.delta.acceptedJobId !== job.id || response.delta.source.entryId !== job.entryId || response.delta.source.chunkId !== job.chunkId || response.delta.source.fingerprint !== chunk.fingerprint) throw new Error('Suggestion scope mismatch. Nothing applied.');
    setPending(response.delta);
  }
  /**
   * One review for every part of this note: accept each newest reviewable job
   * first (accepting changes nothing; applying does, and would make the other
   * parts stale), then merge them so they are applied and saved together.
   */
  async function acceptAll(publication: AiPublication) {
    if (sheet.saveStatus.state !== 'saved' || !sheet.lastSavedCharacter || !sourceIsSaved(sheet.character.notes, sheet.lastSavedCharacter.notes, entryId)) throw new Error('Save the current notes before reviewing suggestions.');
    const chunks = await entryChunks(sheet.lastSavedCharacter.notes, scope, entryId);
    if (!publication.current()) return;
    const targets = sessionReviewJobs(jobs, entryId, chunks.map((chunk) => chunk.id));
    if (!targets.length) throw new Error('No suggestions are waiting for review.');
    const parts: Array<{ jobId: string; delta: PreviewAiAcceptedDelta }> = [];
    let outdated = 0;
    for (const job of targets) {
      const chunk = chunks.find((item) => item.id === job.chunkId)!;
      let response: Awaited<ReturnType<typeof previewAiClient.accept>>;
      try { response = await previewAiClient.accept(scope, job.id, chunk.fingerprint, publication.signal); }
      catch (failure) {
        if (failure instanceof PreviewAiClientError && (failure.code === 'ai_source_stale' || failure.code === 'ai_job_not_reviewable' || failure.code === 'ai_job_not_found')) { outdated++; continue; }
        throw failure;
      }
      if (!publication.current()) return;
      if (response.delta.characterId !== scope || response.delta.acceptedJobId !== job.id || response.delta.source.entryId !== entryId || response.delta.source.chunkId !== job.chunkId || response.delta.source.fingerprint !== chunk.fingerprint) throw new Error('Suggestion scope mismatch. Nothing applied.');
      parts.push({ jobId: job.id, delta: response.delta });
    }
    if (!parts.length) throw new Error('These suggestions are out of date. Analyze the saved note again.');
    setPending(combineDeltas(parts));
    if (outdated) setError(`${outdated === 1 ? 'One part' : `${outdated} parts`} changed since analysis and ${outdated === 1 ? 'was' : 'were'} left out. Analyze again to include ${outdated === 1 ? 'it' : 'them'}.`);
  }
  async function apply(chosen: Set<string>, edits: Map<string, Partial<NoteEntry>>, links: Set<number>, updates: Map<number, string>, publication: AiPublication) {
    const delta = pending;
    if (!delta || delta.characterId !== scope || sheet.saveStatus.state !== 'saved' || !sheet.lastSavedCharacter || !sourceIsSaved(sheet.character.notes, sheet.lastSavedCharacter.notes, delta.source.entryId)) throw new Error('Notes changed during review. Save and review the source again.');
    const chunks = await entryChunks(sheet.lastSavedCharacter.notes, scope, delta.source.entryId);
    if (!publication.current()) return;
    if (!reviewSources(delta).every((source) => source.entryId === delta.source.entryId && chunks.some((chunk) => chunk.id === source.chunkId && chunk.fingerprint === source.fingerprint))) throw new Error('This source is stale. Nothing applied.');
    const current = latest.current;
    if (current.saveStatus.state !== 'saved' || current.savedId !== delta.characterId || current.saveStatus.revision !== sheet.saveStatus.revision) throw new Error('Save or character changed. Nothing applied.');
    const names = [...chosen].map((id) => (edits.get(id)?.name ?? delta.newEntries.find((entry) => entry.id === id)?.name ?? '').trim().toLocaleLowerCase());
    if (names.some((name) => !name) || new Set(names).size !== names.length) throw new Error('Names must be nonempty and unique.');
    const existingNames = new Set(current.character.notes.entries.filter((entry) => !chosen.has(entry.id)).flatMap((entry) => [entry.name, ...entityAliases(entry)]).map(normalizeEntityTerm));
    if (names.some((name) => existingNames.has(normalizeEntityTerm(name)))) throw new Error('An existing note already uses that name or alias. Nothing applied.');
    const chosenUpdates = (delta.updates ?? []).flatMap((update, index) => updates.has(index) ? [{ ...update, fact: updates.get(index)!.trim() }] : []).filter((update) => update.fact);
    if (chosenUpdates.some((update) => !current.character.notes.entries.some((entry) => entry.id === update.entryId))) throw new Error('An entry to update no longer exists. Nothing applied.');
    current.update({ notes: mergeReviewedDelta(current.character.notes, { ...delta, links: delta.links.filter((_, index) => links.has(index)), updates: chosenUpdates }, chosen, edits) });
    setPending(null);
    await load(publication);
  }
  async function run(action: (publication: AiPublication) => Promise<unknown>) {
    batch.current?.finish(); batch.current = null; setSubmitting(false);
    manual.current?.finish();
    const publication = lifecycle.begin();
    manual.current = publication;
    setBusy(true); setError('');
    try { await action(publication); }
    catch (failure) { if (publication.current()) report(failure); }
    finally { if (publication.current()) setBusy(false); publication.finish(); }
  }
  return { status, jobs, error, busy, submitting, pending, preview, enabled,
    stopSubmissions: () => { batch.current?.finish(); batch.current = null; manual.current?.finish(); setSubmitting(false); setBusy(false); },
    refresh: () => run(async (publication) => { setPollEpoch((value) => value + 1); await load(publication); }),
    consent: (value: boolean) => run(async (publication) => { const response = await previewAiClient.consent(scope, value, publication.signal); if (!publication.current()) return; setStatus(response.status); setPending(null); await load(publication); }),
    analyze: () => run((publication) => analyzeSaved(true, publication)),
    action: (job: PreviewAiJob, action: 'cancel' | 'dismiss') => run(async (publication) => { await previewAiClient.action(scope, job.id, action, publication.signal); if (publication.current()) await load(publication); }),
    accept: (job: PreviewAiJob) => run((publication) => accept(job, publication)),
    acceptAll: () => run((publication) => acceptAll(publication)),
    apply: (chosen: Set<string>, edits: Map<string, Partial<NoteEntry>>, links: Set<number>, updates: Map<number, string>) => run((publication) => apply(chosen, edits, links, updates, publication)),
    closeReview: () => { manual.current?.finish(); setBusy(false); setPending(null); },
  };
}
