import assert from 'node:assert/strict';
import { createSubmissionLane, submitSerially, waitForSubmission } from '../src/utils/notes-ai-submission';
import type { PreviewAiJob } from '../src/types/preview-ai';

const job = (state: PreviewAiJob['state'] = 'queued'): PreviewAiJob => ({ id: 'synthetic', characterId: 'fake', entryId: null, chunkId: 'chunk', state, createdAt: '', updatedAt: '', cacheHit: false, accepted: false });
let checks = 0;
async function check(name: string, test: () => Promise<void>) { await test(); checks++; console.log(`✓ ${name}`); }
function fixture() {
  let now = 0;
  const lane = createSubmissionLane();
  const controller = new AbortController();
  const attempts: number[] = [];
  const published: PreviewAiJob[] = [];
  let valid = true;
  const options = {
    characterId: 'fake', entryId: null,
    signal: controller.signal, current: () => valid && !controller.signal.aborted,
    now: () => now, wait: async (ms: number) => { now += ms; },
    submit: async (item: number) => { void item; attempts.push(now); return job(); },
    poll: async (pending: PreviewAiJob) => { void pending; return job('review'); }, publish: (value: PreviewAiJob) => { published.push(value); },
  };
  return { lane, controller, attempts, published, options, invalidate: () => { valid = false; } };
}
await check('queue backpressure and rolling rate survive multiple manual batches', async () => {
  const f = fixture();
  let polls = 0;
  f.options.poll = async () => { polls++; return job(polls % 3 ? 'running' : 'review'); };
  await submitSerially(f.lane, [1, 2, 3, 4, 5, 6], f.options);
  await submitSerially(f.lane, [7, 8, 9, 10, 11, 12], f.options);
  assert.equal(polls, 36);
  assert.equal(f.attempts.length, 12);
  for (let i = 1; i < f.attempts.length; i++) assert.ok(f.attempts[i] - f.attempts[i - 1] >= 6100);
  for (const at of f.attempts) assert.ok(f.attempts.filter((t) => t > at - 60000 && t <= at).length <= 10);
});
await check('a full answer is asked again for the same item until one comes back short', async () => {
  const f = fixture();
  const more: Array<[number, string]> = [];
  let round = 0;
  f.options.submit = async () => { f.attempts.push(0); return job('queued'); };
  f.options.poll = async () => ({ ...job('review'), id: `round${round}`, moreAvailable: round < 2 });
  const options = { ...f.options, submitMore: async (item: number, previous: PreviewAiJob) => { more.push([item, previous.id]); round++; return job('queued'); } };
  await submitSerially(f.lane, [7], options);
  assert.deepEqual(more, [[7, 'round0'], [7, 'round1']]);
  round = 0;
  await submitSerially(f.lane, [8], f.options);
  assert.equal(f.attempts.length, 2, 'without submitMore a full answer just moves on');
});
await check('a refused follow-up ends that chain only; an uncertain one fails closed', async () => {
  const f = fixture();
  f.options.submit = async () => { f.attempts.push(0); return job('queued'); };
  f.options.poll = async () => ({ ...job('review'), moreAvailable: true });
  let asked = 0;
  await submitSerially(f.lane, [1, 2], { ...f.options, submitMore: async () => { asked++; return null; } });
  assert.equal(asked, 2, 'each item asks once, and a refusal moves on to the next item');
  assert.equal(f.attempts.length, 2);
  assert.equal(f.lane.uncertain, false);
  await assert.rejects(submitSerially(f.lane, [3, 4], { ...f.options, submitMore: async () => { throw new Error('network'); } }));
  assert.equal(f.lane.uncertain, true);
  assert.equal(f.attempts.length, 3, 'nothing is sent after an uncertain follow-up');
});
await check('abort during completion wait stops future submissions', async () => {
  const f = fixture();
  f.options.wait = async () => { f.controller.abort(); };
  await assert.rejects(submitSerially(f.lane, [1, 2, 3], f.options));
  assert.equal(f.attempts.length, 1);
  assert.equal(f.published.length, 1);
});
await check('scope or saved source changes after a wait prevent dispatch/publication', async () => {
  for (const stage of ['poll', 'rate'] as const) {
    const f = fixture();
    if (stage === 'poll') f.options.poll = async () => { f.invalidate(); return job('review'); };
    else { f.options.submit = async () => { f.attempts.push(0); return job('review'); }; f.options.wait = async () => { f.invalidate(); }; }
    await assert.rejects(submitSerially(f.lane, [1, 2], f.options));
    assert.equal(f.attempts.length, 1);
    assert.equal(f.published.length, 1);
  }
});
await check('cached/terminal success does not poll or resubmit', async () => {
  const f = fixture();
  f.options.submit = async () => { f.attempts.push(0); return { ...job('review'), cacheHit: true }; };
  f.options.poll = async () => { throw new Error('must not poll'); };
  await submitSerially(f.lane, [1, 2], f.options);
  assert.equal(f.attempts.length, 2);
});
await check('abort during rate wait prevents the next POST', async () => {
  const f = fixture();
  f.options.submit = async () => { f.attempts.push(0); return job('review'); };
  f.options.wait = async () => { f.controller.abort(); };
  await assert.rejects(submitSerially(f.lane, [1, 2], f.options));
  assert.equal(f.attempts.length, 1);
});
await check('a stopped batch retains its pending job before a later manual batch', async () => {
  const f = fixture();
  f.options.wait = async () => { f.controller.abort(); };
  await assert.rejects(submitSerially(f.lane, [1, 2], f.options));
  assert.equal(f.lane.pending?.state, 'queued');
  const later = fixture();
  let previousCompleted = false;
  later.options.poll = async () => { previousCompleted = true; return job('review'); };
  later.options.submit = async () => { assert.equal(previousCompleted, true); return job('review'); };
  await submitSerially(f.lane, [3], later.options);
});
await check('a missing job from another character or entry cannot block new submissions', async () => {
  for (const scope of [{ characterId: 'other', entryId: null }, { characterId: 'fake', entryId: 'other-entry' }]) {
    const f = fixture();
    f.options.wait = async () => { f.controller.abort(); };
    await assert.rejects(submitSerially(f.lane, [1, 2], f.options));
    assert.equal(f.lane.pending?.state, 'queued');
    const later = fixture();
    await submitSerially(f.lane, [3], {
      ...later.options, ...scope,
      submit: async (item) => ({ ...await later.options.submit(item), ...scope, state: 'review' }),
      poll: async () => { throw new Error('AI job status unavailable'); },
    });
    assert.deepEqual(later.attempts, [6100], 'scope changes preserve the previous rate limit');
    assert.equal(later.published.length, 1);
    assert.equal(later.published[0].characterId, scope.characterId);
    assert.equal(later.published[0].entryId, scope.entryId);
    assert.equal(f.lane.pending, null);
  }
});
await check('HTTP/uncertain POST fails closed without retries, including later batches', async () => {
  const f = fixture();
  f.options.submit = async () => { f.attempts.push(0); throw new Error('HTTP refusal or uncertain POST'); };
  await assert.rejects(submitSerially(f.lane, [1, 2], f.options));
  await assert.rejects(submitSerially(f.lane, [1, 2], f.options));
  await assert.rejects(submitSerially(f.lane, [1, 2], { ...f.options, characterId: 'other' }));
  await assert.rejects(submitSerially(f.lane, [1, 2], { ...f.options, entryId: 'other-entry' }));
  assert.equal(f.attempts.length, 1);
});
await check('every unsuccessful terminal state stops the batch without retries', async () => {
  for (const state of ['failed', 'budget_blocked', 'cancelled', 'stale', 'dismissed'] as const) {
    const f = fixture();
    f.options.poll = async () => job(state);
    await assert.rejects(submitSerially(f.lane, [1, 2], f.options));
    assert.equal(f.attempts.length, 1);
  }
  for (const code of ['accounting_error', 'provider_overrun', 'provider_unauthorized', 'internal_error']) {
    const f = fixture();
    f.options.poll = async () => ({ ...job('failed'), error: { code, message: 'x' } });
    await assert.rejects(submitSerially(f.lane, [1, 2], f.options));
    assert.equal(f.attempts.length, 1, `${code} stops the batch`);
  }
});
await check('a part the provider could not answer is skipped, the rest still run, and the batch reports it', async () => {
  const f = fixture();
  let polls = 0;
  const failing = new Set([2]);
  f.options.poll = async () => { polls++; return failing.has(polls) ? { ...job('failed'), error: { code: 'provider_rate_limited', message: 'busy' } } : job('review'); };
  await assert.rejects(submitSerially(f.lane, [1, 2, 3, 4], f.options), /One part of this note could not be analyzed \(provider_rate_limited\)/);
  assert.equal(f.attempts.length, 4, 'parts after the failed one are still sent, none twice');
  assert.equal(f.lane.uncertain, false, 'a reported failure is not an uncertain POST');
  const flaky = fixture();
  let flakyPolls = 0;
  flaky.options.poll = async () => (++flakyPolls % 2 ? { ...job('failed'), error: { code: 'provider_timeout', message: 'slow' } } : job('review'));
  await assert.rejects(submitSerially(flaky.lane, [1, 2, 3, 4, 5], flaky.options), /2 parts of this note could not be analyzed \(provider_timeout\), so the remaining parts were not sent/);
  assert.equal(flaky.attempts.length, 3, 'a second failed part stops the batch even after a success in between');
});
await check('overlapping manual/automatic batches cannot dispatch or publish stale results', async () => {
  const f = fixture();
  let release!: (value: PreviewAiJob) => void;
  f.options.submit = () => new Promise((resolve) => { f.attempts.push(0); release = resolve; });
  const first = submitSerially(f.lane, [1, 2], f.options);
  await submitSerially(f.lane, [3], f.options);
  f.invalidate(); release(job());
  await assert.rejects(first);
  assert.equal(f.attempts.length, 1);
  assert.equal(f.published.length, 0);
  assert.equal(f.lane.pending?.state, 'queued');
});
await check('native wait is abortable without real time passing', async () => {
  const controller = new AbortController();
  const waiting = waitForSubmission(60000, controller.signal);
  controller.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
});
console.log(`${checks} synthetic submission checks passed; provider/record/accept calls: 0.`);
