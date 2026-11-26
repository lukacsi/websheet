import type { PreviewAiJob } from '../types/preview-ai';

// service.ts defaults: 10 admissions / 60 s. Space ALL POST attempts, even cache
// hits, by 6.1 s (100 ms margin); the server remains authoritative across clients.
const ATTEMPT_INTERVAL_MS = 6100;
const POLL_MS = 2000;
/**
 * A part that failed for a provider- or content-side reason (busy, timeout,
 * unusable answer): the remaining parts are still worth sending. Anything else
 * (allowance, accounting, overrun, stale source, cancellation) stops the batch.
 */
export const PART_FAILURE_CODES: ReadonlySet<string> = new Set([
  'provider_timeout', 'provider_rate_limited', 'provider_unreachable', 'provider_http_error',
  'provider_invalid_content', 'provider_empty_content', 'provider_truncated', 'provider_invalid_envelope',
  'invalid_proposal_schema', 'ai_source_too_large',
]);
/**
 * A second failed part in one batch stops it: the provider is unreliable for
 * now, and a timeout is still billed up to its request bound.
 */
const MAX_PART_FAILURES = 2;
export const createSubmissionLane = () => ({ running: false, uncertain: false, lastAttempt: Number.NEGATIVE_INFINITY, pending: null as PreviewAiJob | null });
type SubmissionLane = ReturnType<typeof createSubmissionLane>;
export function waitForSubmission(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => { clearTimeout(timer); reject(new DOMException('Submission stopped', 'AbortError')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}
interface SubmissionOptions<T> {
  characterId: string;
  entryId: string | null;
  signal: AbortSignal;
  current: () => boolean;
  now?: () => number;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  submit: (item: T) => Promise<PreviewAiJob>;
  /**
   * Ask the same item again after a full answer (`moreAvailable`); the server bounds the rounds.
   * Resolve null when the server definitely refused (nothing queued) to end that item's chain.
   */
  submitMore?: (item: T, previous: PreviewAiJob) => Promise<PreviewAiJob | null>;
  poll: (job: PreviewAiJob) => Promise<PreviewAiJob>;
  publish: (job: PreviewAiJob) => void;
}
export async function submitSerially<T>(lane: SubmissionLane, items: Iterable<T>, options: SubmissionOptions<T>): Promise<void> {
  if (lane.running) return;
  if (lane.uncertain) throw new Error('A previous AI submission was refused or uncertain. No further submissions will be sent in this session.');
  if (lane.pending && (lane.pending.characterId !== options.characterId || lane.pending.entryId !== options.entryId)) lane.pending = null;
  lane.running = true;
  const now = options.now ?? Date.now;
  const wait = options.wait ?? waitForSubmission;
  const guard = () => {
    options.signal.throwIfAborted();
    if (!options.current()) throw new Error('AI submission stopped: source or scope changed.');
  };
  const failedParts: PreviewAiJob[] = [];
  const failureSummary = () => [...new Set(failedParts.map((part) => part.error!.code))].join(', ');
  async function complete(): Promise<PreviewAiJob | null> {
    while (lane.pending) {
      guard();
      if (lane.pending.state !== 'queued' && lane.pending.state !== 'running') {
        const terminal = lane.pending;
        lane.pending = null;
        if (terminal.state === 'failed' && terminal.error && PART_FAILURE_CODES.has(terminal.error.code)) {
          failedParts.push(terminal);
          if (failedParts.length < MAX_PART_FAILURES) return null;
          throw new Error(`${failedParts.length} parts of this note could not be analyzed (${failureSummary()}), so the remaining parts were not sent. Analyze again later to retry.`);
        }
        if (terminal.state !== 'review') throw new Error(terminal.error ? `${terminal.error.code}: ${terminal.error.message}` : `AI job ${terminal.state}; remaining submissions stopped.`);
        return terminal;
      }
      await wait(POLL_MS, options.signal);
      guard();
      lane.pending = await options.poll(lane.pending);
      guard();
      options.publish(lane.pending);
    }
    return null;
  }
  async function attempt(send: () => Promise<PreviewAiJob | null>) {
    const delay = lane.lastAttempt + ATTEMPT_INTERVAL_MS - now();
    if (delay > 0) await wait(delay, options.signal);
    guard();
    lane.lastAttempt = now();
    try { lane.pending = await send(); }
    catch (error) { lane.uncertain = true; throw error; }
    guard();
    if (lane.pending) options.publish(lane.pending);
  }
  try {
    await complete();
    for (const item of items) {
      guard();
      await attempt(() => options.submit(item));
      // Dense text: keep asking the same item while answers come back full.
      for (let done = await complete(); done?.moreAvailable && options.submitMore; done = await complete()) {
        const previous = done;
        await attempt(() => options.submitMore!(item, previous));
      }
    }
    if (failedParts.length) throw new Error(`One part of this note could not be analyzed (${failureSummary()}); the rest finished. Analyze again to retry.`);
  } finally { lane.running = false; }
}
