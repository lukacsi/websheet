import { useRef, useState } from 'react';
import { Badge, Button, Checkbox, Group, Modal, Select, Stack, TagsInput, Text, Textarea, TextInput } from '@mantine/core';
import type { useCharacterSheet } from '@/hooks/useCharacterSheet';
import { useNotesAi } from '@/hooks/useNotesAi';
import type { NoteEntry } from '@/types/character';
import type { PreviewAiAcceptedDelta, PreviewAiEntityRef, PreviewAiJob, PreviewAiStatus } from '@/types/preview-ai';
import { entityAliases, normalizeEntityTerm } from '@/utils/notes-analysis';
import { newestPerPart } from '@/utils/notes-ai-review';
import { ALL_NOTE_TYPES, NOTE_TYPE_CONFIG } from './notes-types';
import styles from './NotesAiPanel.module.css';

const statusLabels = {
  not_configured: 'Not configured', ready: 'Ready', budget_exhausted: 'Monthly allowance used',
  provider_overrun_blocked: 'Paused after provider overrun', accounting_error: 'Allowance check unavailable',
} satisfies Record<PreviewAiStatus['status'], string>;
const jobLabels = {
  queued: 'Waiting to analyze', running: 'Analyzing saved text', review: 'Ready to review',
  failed: 'Analysis failed', cancelled: 'Analysis cancelled', stale: 'Source changed — analyze again',
  budget_blocked: 'Blocked by allowance', dismissed: 'Dismissed',
} satisfies Record<PreviewAiJob['state'], string>;

const droppedReasons: Record<string, string> = {
  evidence_not_exact: 'quote not found in your notes', evidence_chunk_mismatch: 'quote not found in your notes', evidence_empty: 'no quote',
  duplicate_existing_entity: 'already in your Codex', already_proposed: 'already suggested from another part of this session', duplicate_proposed_entity: 'suggested twice', duplicate_relation: 'suggested twice',
  relation_unknown_endpoint: 'pointed at something unknown', self_relation: 'pointed at itself', invalid_proposal_schema: 'malformed',
  invalid_entity_name: 'no name', duplicate_temporary_id: 'malformed', too_many_entities: 'over the limit', too_many_relations: 'over the limit',
  update_unknown_entry: 'pointed at something unknown', duplicate_update: 'suggested twice', already_known: 'already in that entry', too_many_updates: 'over the limit',
};
function droppedSummary(dropped: NonNullable<PreviewAiJob['dropped']>): string {
  const reasons = [...new Set(dropped.map((item) => droppedReasons[item.code] ?? 'failed a check'))];
  return `${dropped.length} ${dropped.length === 1 ? 'suggestion was' : 'suggestions were'} left out (${reasons.join(', ')}).`;
}

function referenceName(reference: PreviewAiEntityRef, entries: NoteEntry[], proposals: { tempId: string; name: string }[]): string {
  switch (reference.ref) {
    case 'source': return 'Source entry';
    case 'existing': return entries.find((entry) => entry.id === reference.id)?.name ?? reference.id;
    case 'new': return proposals.find((entry) => entry.tempId === reference.tempId)?.name ?? reference.tempId;
  }
}
export function NotesAiPanel({ sheet, entryId, active, variant = 'entry' }: { sheet: ReturnType<typeof useCharacterSheet>; entryId: string | null; active: boolean; variant?: 'entry' | 'session' }) {
  const ai = useNotesAi(sheet, entryId, active);
  const reviewTrigger = useRef<HTMLButtonElement>(null);
  const jobs = newestPerPart(ai.jobs, entryId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const reviewable = jobs.filter((job) => job.state === 'review');
  const failedParts = jobs.filter((job) => job.state === 'failed').length;
  const cardCount = reviewable.reduce((sum, job) => sum + (job.proposals?.newEntities.length ?? 0), 0);
  const factCount = reviewable.reduce((sum, job) => sum + (job.proposals?.updates?.length ?? 0), 0);
  return <section aria-label="AI suggestions" className={styles.panel}>
    <Group gap="xs" justify="space-between"><Text component="h3" className={styles.heading}>AI suggestions</Text><Badge variant="light">{ai.status?.status === 'not_configured' ? 'Off' : ai.status?.characterConsent ? 'Opted in' : 'Off'}</Badge></Group>
    <Text size="sm" c="ash.3" mt="xs">{!ai.preview ? 'AI is available only in the isolated preview.' : !sheet.savedId ? 'Create this character before enabling AI.' : ai.status?.status === 'not_configured' ? 'Not configured — AI is off. Writing, saving and automatic name links work without it. No browser key is needed.' : 'Optional extraction from saved chunks. Suggestions are evidence-backed, not canonical facts. Review every addition.'}</Text>
    {ai.preview && sheet.savedId && !ai.status && !ai.error && <Text size="sm" role="status">Checking AI availability…</Text>}
    {ai.status?.configured && <div className={styles.controls}>
      <Checkbox label="Allow AI for this character" checked={ai.status.characterConsent ?? false} disabled={ai.busy} onChange={(event) => ai.consent(event.currentTarget.checked)} />
      {ai.status.budget && <Text size="sm" mt="xs">App allowance: ${(ai.status.budget.remainingMicros / 1e6).toFixed(2)} remaining · $1 / UTC month. Reservations are conservative, not a provider invoice.</Text>}
      <Text size="sm" role="status">{statusLabels[ai.status.status]}</Text>
      {sheet.saveStatus.state !== 'saved' && <Text size="sm">Save your notes before analyzing or reviewing additions.</Text>}
      <Button className={styles.button} variant="light" disabled={!ai.enabled || ai.busy || ai.submitting || sheet.saveStatus.state !== 'saved'} onClick={ai.analyze}>{variant === 'session' ? 'Analyze this session' : 'Analyze saved entry'}</Button>
      {ai.submitting && <><Button mt="sm" variant="subtle" onClick={ai.stopSubmissions}>Stop future submissions</Button><Text size="xs">Already-started requests may still finish and be billed. Stopping does not refund them.</Text></>}
    </div>}
    {ai.error && <Text role="alert" c="red.3" size="sm">{ai.error}</Text>}
    {ai.preview && sheet.savedId && <Button variant="subtle" onClick={ai.refresh} disabled={ai.busy}>Refresh AI status</Button>}
    <Text size="sm" c="ash.3" className={styles.warning}>AI suggestions are not verified facts. Check names and saved-source evidence before applying; exact quotes do not prove the interpretation.</Text>
    {!jobs.length && ai.status?.configured && !ai.error && <Text size="sm" c="ash.3">{variant === 'session' ? 'No AI suggestions for this session yet.' : 'No analysis results for this entry yet.'}</Text>}
    {(reviewable.length > 1 || (reviewable.length && failedParts)) && <div className={styles.proposal} role="status">
      <Text fw={600}>{variant === 'session' ? 'This session' : 'This entry'}: {cardCount} new {cardCount === 1 ? 'card' : 'cards'}{factCount ? ` · ${factCount} new ${factCount === 1 ? 'fact' : 'facts'} for existing entries` : ''}</Text>
      <Text size="xs" c="ash.3">From {reviewable.length} analyzed {reviewable.length === 1 ? 'part' : 'parts'}{failedParts ? ` · ${failedParts} ${failedParts === 1 ? 'part' : 'parts'} failed; analyze again to retry` : ''}. Repeated cards are merged.</Text>
      {reviewable.length > 1 && <Button mt="xs" disabled={ai.busy || sheet.saveStatus.state !== 'saved'} onClick={(event) => { reviewTrigger.current = event.currentTarget; ai.acceptAll(); }}>Review all suggestions</Button>}
    </div>}
    <Stack gap="sm">{jobs.map((job) => <details className={styles.job} key={job.id} open={job.state === 'review' && !job.accepted}>
      <summary className={styles.summary}>{jobLabels[job.state]}{job.accepted ? ' · opened for review' : ''}{job.cacheHit ? ' · reused result' : ''}</summary>
      {job.error && <Text role="alert" c="red.3" size="sm">{job.error.code}: {job.error.message}</Text>}
      {job.state === 'review' && !job.error && job.proposals && !job.proposals.newEntities.length && !job.proposals.relations.length && !job.proposals.updates?.length && <Text size="sm">{job.dropped?.length ? 'Analysis completed, but no suggestion passed the checks.' : 'Analysis completed. No additions suggested for this saved text.'}</Text>}
      {job.state === 'review' && !!job.dropped?.length && <Text size="xs" c="ash.4" mt={4}>{droppedSummary(job.dropped)}</Text>}
      {job.proposals && <Stack gap="xs">
        {job.proposals.newEntities.map((entity) => <div className={styles.proposal} key={entity.tempId}><Text fw={600}>{entity.name}</Text><Text size="xs" c="gold.2">{NOTE_TYPE_CONFIG[entity.type].label}</Text><Text size="sm">{entity.detail}</Text>{entity.evidence.length > 0 && <Text size="xs" c="ash.3" mt="xs">Exact saved-source quotes</Text>}{entity.evidence.map((evidence, index) => <blockquote className={styles.quote} key={index}>{evidence.quote}</blockquote>)}</div>)}
        {job.proposals.updates?.map((update) => <div className={styles.proposal} key={`update-${update.entryId}`}><Text fw={600}>{sheet.character.notes.entries.find((entry) => entry.id === update.entryId)?.name ?? 'Unknown entry'}</Text><Text size="xs" c="gold.2">New fact for an existing entry</Text><Text size="sm">{update.fact}</Text>{update.evidence.length > 0 && <Text size="xs" c="ash.3" mt="xs">Exact saved-source quotes</Text>}{update.evidence.map((evidence, index) => <blockquote className={styles.quote} key={index}>{evidence.quote}</blockquote>)}</div>)}
        {job.proposals.relations.map((relation, index) => <div className={styles.proposal} key={index}><Text size="sm">{referenceName(relation.from, sheet.character.notes.entries, job.proposals?.newEntities ?? [])} → {relation.kind.replaceAll('_', ' ')} → {referenceName(relation.to, sheet.character.notes.entries, job.proposals?.newEntities ?? [])}</Text>{relation.evidence.length > 0 && <Text size="xs" c="ash.3" mt="xs">Exact saved-source quotes</Text>}{relation.evidence.map((evidence, i) => <blockquote className={styles.quote} key={i}>{evidence.quote}</blockquote>)}</div>)}
      </Stack>}
      <Group gap="xs" mt="sm" className={styles.actions}>
        {job.state === 'review' && <Button disabled={ai.busy || sheet.saveStatus.state !== 'saved'} onClick={(event) => { reviewTrigger.current = event.currentTarget; ai.accept(job); }}>Review / edit additions</Button>}
        {(job.state === 'queued' || job.state === 'running') ? <Button variant="subtle" onClick={() => ai.action(job, 'cancel')}>Cancel</Button>
          : job.state !== 'dismissed' && <Button variant="subtle" onClick={() => ai.action(job, 'dismiss')}>Dismiss</Button>}
      </Group>
    </details>)}</Stack>
    <Modal opened={!!ai.pending} onClose={ai.closeReview} returnFocus={false} onExitTransitionEnd={() => reviewTrigger.current?.focus()} title="Review additions · nothing is saved yet" size="lg" classNames={{ body: styles.reviewBody, title: styles.modalTitle }}>
      {ai.pending && <DeltaReview key={ai.pending.acceptedJobId} delta={ai.pending} busy={ai.busy} onApply={ai.apply} existing={sheet.character.notes.entries} />}
      <Button variant="subtle" fullWidth mt="sm" className={styles.button} onClick={ai.closeReview}>Close without applying</Button>
      {ai.error && <Text role="alert" c="red.3">{ai.error}</Text>}
    </Modal>
  </section>;
}

function DeltaReview({ delta, busy, onApply, existing }: { delta: PreviewAiAcceptedDelta; busy: boolean; onApply: (chosen: Set<string>, edits: Map<string, Partial<NoteEntry>>, links: Set<number>, updates: Map<number, string>) => void; existing: NoteEntry[] }) {
  // Another part of the session (or an earlier review) may already have added a card with this name.
  const taken = new Set(existing.filter((entry) => !delta.newEntries.some((added) => added.id === entry.id)).flatMap((entry) => [entry.name, ...entityAliases(entry)]).map(normalizeEntityTerm));
  const isTaken = (entry: NoteEntry) => [entry.name, ...(entry.aliases ?? [])].some((surface) => taken.has(normalizeEntityTerm(surface)));
  const [chosen, setChosen] = useState(new Set(delta.newEntries.filter((entry) => !isTaken(entry)).map((entry) => entry.id)));
  const [edits, setEdits] = useState(new Map<string, Partial<NoteEntry>>());
  const [links, setLinks] = useState(new Set(delta.links.map((_, index) => index)));
  const deltaUpdates = delta.updates ?? [];
  // Index -> fact to append; an unticked update is absent.
  const [updates, setUpdates] = useState(new Map(deltaUpdates.map((update, index) => [index, update.fact])));
  const [updateText, setUpdateText] = useState(deltaUpdates.map((update) => update.fact));
  const entryName = (id: string) => existing.find((entry) => entry.id === id)?.name ?? 'Unknown entry';
  function toggleUpdate(index: number, on: boolean) { const next = new Map(updates); if (on) next.set(index, updateText[index]); else next.delete(index); setUpdates(next); }
  function editUpdate(index: number, text: string) { setUpdateText((current) => current.map((value, i) => i === index ? text : value)); if (updates.has(index)) setUpdates((current) => new Map(current).set(index, text)); }
  function edit(id: string, patch: Partial<NoteEntry>) { setEdits((current) => new Map(current).set(id, { ...current.get(id), ...patch })); }
  return <Stack>
    <Text size="sm">Choose and edit proposed entries. Only these additions are merged into your latest notes. Existing facts, prose and hierarchy are never replaced.</Text>
    {delta.newEntries.map((entry) => <fieldset key={entry.id} className={styles.reviewEntry}><legend>{entry.name}</legend><Stack gap="sm">
      {isTaken(entry) && <Text size="xs" c="amber.4">Already in your Codex. Left out so nothing is duplicated.</Text>}
      <Checkbox label={`Include ${entry.name}`} checked={chosen.has(entry.id)} disabled={isTaken(entry)} onChange={(event) => { const next = new Set(chosen); if (event.currentTarget.checked) next.add(entry.id); else next.delete(entry.id); setChosen(next); }} />
      <TextInput label="Suggested name" value={edits.get(entry.id)?.name ?? entry.name} onChange={(event) => edit(entry.id, { name: event.currentTarget.value })} />
      <Select label="Suggested type" value={edits.get(entry.id)?.type ?? entry.type} data={ALL_NOTE_TYPES.map((type) => ({ value: type, label: NOTE_TYPE_CONFIG[type].label }))} onChange={(value) => { const type = ALL_NOTE_TYPES.find((candidate) => candidate === value); if (type) edit(entry.id, { type }); }} />
      <Textarea label="Suggested detail" autosize minRows={4} maxRows={12} value={edits.get(entry.id)?.detail ?? entry.detail} onChange={(event) => edit(entry.id, { detail: event.currentTarget.value })} />
      <TagsInput label="Suggested aliases" value={edits.get(entry.id)?.aliases ?? entry.aliases ?? []} onChange={(aliases) => edit(entry.id, { aliases })} />
      <TagsInput label="Suggested tags" value={edits.get(entry.id)?.tags ?? entry.tags ?? []} onChange={(tags) => edit(entry.id, { tags })} />
    </Stack></fieldset>)}
    {deltaUpdates.map((update, index) => <fieldset key={`update-${index}`} className={styles.reviewEntry}><legend>{entryName(update.entryId)} · new fact</legend><Stack gap="sm">
      <Checkbox label={`Add to ${entryName(update.entryId)}`} checked={updates.has(index)} onChange={(event) => toggleUpdate(index, event.currentTarget.checked)} />
      <Textarea label="Fact to append (existing text is kept)" autosize minRows={2} maxRows={6} value={updateText[index]} onChange={(event) => editUpdate(index, event.currentTarget.value)} />
      {update.quote && <blockquote className={styles.quote}>{update.quote}</blockquote>}
    </Stack></fieldset>)}
    {delta.links.map((link, index) => <Checkbox key={index} label={`Include relation: ${delta.newEntries.find((entry) => entry.id === link.sourceId)?.name ?? 'Existing source'} → ${link.kind} → ${delta.newEntries.find((entry) => entry.id === link.targetId)?.name ?? 'Existing target'}`} checked={links.has(index)} onChange={(event) => { const next = new Set(links); if (event.currentTarget.checked) next.add(index); else next.delete(index); setLinks(next); }} />)}
    <Text size="sm" c="ash.3">Selected: {chosen.size} entries{deltaUpdates.length ? ` · ${updates.size} facts for existing entries` : ''} · {links.size} relations. Relations to excluded entries are skipped.</Text>
    <Button className={styles.button} disabled={busy} onClick={() => onApply(chosen, edits, links, updates)}>Apply chosen additions to latest notes</Button>
  </Stack>;
}
