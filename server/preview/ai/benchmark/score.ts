/**
 * Deterministic, pure benchmark metrics.
 *
 * Identity matching is one-to-one and type-strict: a predicted primary name is
 * looked up only among a gold entity's canonical name plus declared aliases and
 * must carry the same entry type. Predicted aliases never invent matches.
 * Invalid attempted outputs are scored as an empty usable prediction (all gold
 * FNs), never excluded from the headline. Unattempted pairs are excluded
 * entirely and reported with a partial `n/total` coverage label.
 *
 * `zero_division = 0`: a metric whose denominator is zero reports 0.
 */

import { normalizeEntityTerm } from '../../../../src/utils/notes-analysis/entities';
import type { PreviewAiProposalSet } from '../../../../src/types/preview-ai';
import {
  GOLD_RESOLUTION_PREFIX,
  assertNeverEntityRef,
  goldRelationEndpointKey,
  relationIdentityKey,
  type BenchmarkCategory,
} from './schema';

const EMPTY_PROPOSAL: PreviewAiProposalSet = { newEntities: [], relations: [] };

export interface ScoreCase {
  caseId: string;
  category: BenchmarkCategory;
  entryId: string | null;
  gold: PreviewAiProposalSet;
}

export interface CaseOutcome {
  attempted: boolean;
  valid?: boolean;
  prediction?: PreviewAiProposalSet | null;
  errorCode?: string;
  costMicros?: number;
  usageReconciled?: boolean;
}

export interface MetricCounts {
  tp: number;
  fp: number;
  fn: number;
}

export interface Metrics extends MetricCounts {
  precision: number;
  recall: number;
  f1: number;
}

export interface CaseScore {
  caseId: string;
  category: BenchmarkCategory;
  attempted: boolean;
  valid: boolean;
  goldEmpty: boolean;
  predictionEmpty: boolean;
  correctNegative: boolean | null;
  entity: MetricCounts;
  aliasLink: MetricCounts;
  relation: MetricCounts;
  typeErrors: number;
  casePass: boolean;
}

export interface CategoryScore {
  cases: number;
  attempted: number;
  entity: Metrics;
  aliasLink: Metrics;
  relation: Metrics;
  casePasses: number;
  typeErrors: number;
}

export interface ModelScore {
  model: string;
  attempted: number;
  totalCases: number;
  coverageLabel: string;
  coverage: { attempted: number; unattempted: number; total: number };
  /** End-to-end app-admissible entity metric; valid empty output is a measured miss. */
  headline: Metrics;
  entity: Metrics;
  aliasLink: Metrics;
  relation: Metrics;
  typeErrors: number;
  casePasses: number;
  /** `casePasses / attempted`; unattempted pairs never enter the denominator. */
  casePassRate: number;
  casePassRateDenominator: 'attempted';
  validity: { attempted: number; valid: number; invalid: number };
  emptyControl: { attempted: number; correct: number; total: number };
  perCategory: Record<string, CategoryScore>;
  errors: Record<string, number>;
  cost: { micros: number; reconciledCalls: number; unresolvedUsage: number };
}

export function finalizeMetrics(counts: MetricCounts): Metrics {
  const precision = counts.tp + counts.fp === 0 ? 0 : counts.tp / (counts.tp + counts.fp);
  const recall = counts.tp + counts.fn === 0 ? 0 : counts.tp / (counts.tp + counts.fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { ...counts, precision, recall, f1 };
}

function addCounts(target: MetricCounts, value: MetricCounts): void {
  target.tp += value.tp;
  target.fp += value.fp;
  target.fn += value.fn;
}

function normalizedSurfaces(entity: { name: string; aliases: string[] }): string[] {
  const seen = new Set<string>();
  for (const surface of [entity.name, ...entity.aliases]) {
    const normalized = normalizeEntityTerm(surface);
    if (normalized) seen.add(normalized);
  }
  return [...seen];
}

function pairKeys(surfaces: readonly string[]): string[] {
  const keys: string[] = [];
  for (let left = 0; left < surfaces.length; left += 1) {
    for (let right = left + 1; right < surfaces.length; right += 1) {
      const a = surfaces[left] as string;
      const b = surfaces[right] as string;
      keys.push(a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);
    }
  }
  return keys;
}

function scoreEntities(
  gold: PreviewAiProposalSet,
  prediction: PreviewAiProposalSet,
): { counts: MetricCounts; typeErrors: number; resolution: Map<string, string | null> } {
  const goldBySurface = new Map<string, { tempId: string; type: string }>();
  for (const entity of gold.newEntities) {
    for (const surface of normalizedSurfaces(entity)) {
      if (!goldBySurface.has(surface)) goldBySurface.set(surface, { tempId: entity.tempId, type: entity.type });
    }
  }

  const matched = new Set<string>();
  const resolution = new Map<string, string | null>();
  let extra = 0;
  let typeErrors = 0;

  for (const entity of prediction.newEntities) {
    const target = goldBySurface.get(normalizeEntityTerm(entity.name));
    if (!target) {
      resolution.set(entity.tempId, null);
      extra += 1;
      continue;
    }
    if (target.type !== entity.type) {
      resolution.set(entity.tempId, null);
      typeErrors += 1;
      extra += 1;
      continue;
    }
    if (matched.has(target.tempId)) {
      // A duplicate of an already matched gold entity is an extra cluster: it
      // must not resolve to the gold entity nor borrow its graded surfaces.
      resolution.set(entity.tempId, null);
      extra += 1;
      continue;
    }
    resolution.set(entity.tempId, `${GOLD_RESOLUTION_PREFIX}${target.tempId}`);
    matched.add(target.tempId);
  }

  return {
    counts: { tp: matched.size, fp: extra, fn: gold.newEntities.length - matched.size },
    typeErrors,
    resolution,
  };
}

function scoreAliasLink(
  gold: PreviewAiProposalSet,
  prediction: PreviewAiProposalSet,
  resolution: ReadonlyMap<string, string | null>,
): MetricCounts {
  const expectedByGold = new Map<string, Set<string>>();
  const expected = new Set<string>();
  for (const entity of gold.newEntities) {
    const keys = new Set(pairKeys(normalizedSurfaces(entity)));
    expectedByGold.set(entity.tempId, keys);
    for (const key of keys) expected.add(key);
  }

  let tp = 0;
  let fp = 0;
  for (const entity of prediction.newEntities) {
    const resolved = resolution.get(entity.tempId) ?? null;
    const goldKeys =
      resolved !== null && resolved.startsWith(GOLD_RESOLUTION_PREFIX)
        ? expectedByGold.get(resolved.slice(GOLD_RESOLUTION_PREFIX.length)) ?? null
        : null;
    for (const key of pairKeys(normalizedSurfaces(entity))) {
      if (goldKeys?.has(key)) tp += 1;
      else fp += 1;
    }
  }
  return { tp, fp, fn: expected.size - tp };
}

function predictedEndpointKey(
  ref: PreviewAiProposalSet['relations'][number]['from'],
  entryId: string | null,
  resolution: ReadonlyMap<string, string | null>,
): string | null {
  switch (ref.ref) {
    case 'source':
      return entryId === null ? null : `id:${entryId}`;
    case 'existing':
      return `id:${ref.id}`;
    case 'new':
      return resolution.get(ref.tempId) ?? null;
    default:
      return assertNeverEntityRef(ref);
  }
}

function scoreRelations(
  gold: PreviewAiProposalSet,
  prediction: PreviewAiProposalSet,
  entryId: string | null,
  resolution: ReadonlyMap<string, string | null>,
): MetricCounts {
  const goldKeys = new Set<string>();
  for (const relation of gold.relations) {
    const from = goldRelationEndpointKey(relation.from, entryId);
    const to = goldRelationEndpointKey(relation.to, entryId);
    if (from !== null && to !== null) goldKeys.add(relationIdentityKey(from, to, relation.kind));
  }

  const predictedCounts = new Map<string, number>();
  let unresolved = 0;
  for (const relation of prediction.relations) {
    const from = predictedEndpointKey(relation.from, entryId, resolution);
    const to = predictedEndpointKey(relation.to, entryId, resolution);
    if (from === null || to === null) {
      unresolved += 1;
      continue;
    }
    const key = relationIdentityKey(from, to, relation.kind);
    predictedCounts.set(key, (predictedCounts.get(key) ?? 0) + 1);
  }

  let tp = 0;
  let fp = unresolved;
  for (const [key, count] of predictedCounts) {
    if (goldKeys.has(key)) {
      tp += 1;
      fp += count - 1;
    } else {
      fp += count;
    }
  }
  let fn = 0;
  for (const key of goldKeys) if (!predictedCounts.has(key)) fn += 1;
  return { tp, fp, fn };
}

export function scoreCase(scoreCaseInput: ScoreCase, outcome: CaseOutcome): CaseScore {
  const gold = scoreCaseInput.gold;
  const goldEmpty = gold.newEntities.length === 0 && gold.relations.length === 0;
  if (!outcome.attempted) {
    return {
      caseId: scoreCaseInput.caseId,
      category: scoreCaseInput.category,
      attempted: false,
      valid: false,
      goldEmpty,
      predictionEmpty: false,
      correctNegative: null,
      entity: { tp: 0, fp: 0, fn: 0 },
      aliasLink: { tp: 0, fp: 0, fn: 0 },
      relation: { tp: 0, fp: 0, fn: 0 },
      typeErrors: 0,
      casePass: false,
    };
  }

  const valid = outcome.valid === true;
  // Invalid attempted output has no usable prediction: it must not escape the
  // headline, so it is scored exactly like an empty output.
  const prediction = valid ? (outcome.prediction ?? EMPTY_PROPOSAL) : EMPTY_PROPOSAL;
  const entity = scoreEntities(gold, prediction);
  const aliasLink = scoreAliasLink(gold, prediction, entity.resolution);
  const relation = scoreRelations(gold, prediction, scoreCaseInput.entryId, entity.resolution);
  const predictionEmpty = prediction.newEntities.length === 0 && prediction.relations.length === 0;
  const casePass =
    valid &&
    entity.counts.fp === 0 &&
    entity.counts.fn === 0 &&
    entity.typeErrors === 0 &&
    aliasLink.fp === 0 &&
    aliasLink.fn === 0 &&
    relation.fp === 0 &&
    relation.fn === 0;

  return {
    caseId: scoreCaseInput.caseId,
    category: scoreCaseInput.category,
    attempted: true,
    valid,
    goldEmpty,
    predictionEmpty,
    correctNegative: goldEmpty ? valid && predictionEmpty : null,
    entity: entity.counts,
    aliasLink,
    relation,
    typeErrors: entity.typeErrors,
    casePass,
  };
}

export interface ModelSample {
  case: ScoreCase;
  outcome: CaseOutcome;
}

function emptyCategory(): CategoryScore {
  return {
    cases: 0,
    attempted: 0,
    entity: finalizeMetrics({ tp: 0, fp: 0, fn: 0 }),
    aliasLink: finalizeMetrics({ tp: 0, fp: 0, fn: 0 }),
    relation: finalizeMetrics({ tp: 0, fp: 0, fn: 0 }),
    casePasses: 0,
    typeErrors: 0,
  };
}

export function scoreModel(model: string, samples: readonly ModelSample[], totalCases: number): ModelScore {
  const entity: MetricCounts = { tp: 0, fp: 0, fn: 0 };
  const aliasLink: MetricCounts = { tp: 0, fp: 0, fn: 0 };
  const relation: MetricCounts = { tp: 0, fp: 0, fn: 0 };
  const perCategory: Record<string, CategoryScore> = {};
  const errors: Record<string, number> = {};
  let attempted = 0;
  let valid = 0;
  let typeErrors = 0;
  let casePasses = 0;
  let emptyAttempted = 0;
  let emptyCorrect = 0;
  let emptyTotal = 0;
  let costMicros = 0;
  let reconciledCalls = 0;
  let unresolvedUsage = 0;

  for (const sample of samples) {
    const scored = scoreCase(sample.case, sample.outcome);
    const category = (perCategory[sample.case.category] ??= emptyCategory());
    category.cases += 1;
    if (scored.goldEmpty) emptyTotal += 1;
    if (sample.outcome.errorCode) {
      errors[sample.outcome.errorCode] = (errors[sample.outcome.errorCode] ?? 0) + 1;
    }
    if (!scored.attempted) continue;

    attempted += 1;
    category.attempted += 1;
    if (scored.valid) valid += 1;
    if (scored.goldEmpty) {
      emptyAttempted += 1;
      if (scored.correctNegative === true) emptyCorrect += 1;
    }
    addCounts(entity, scored.entity);
    addCounts(aliasLink, scored.aliasLink);
    addCounts(relation, scored.relation);
    addCounts(category.entity, scored.entity);
    addCounts(category.aliasLink, scored.aliasLink);
    addCounts(category.relation, scored.relation);
    typeErrors += scored.typeErrors;
    category.typeErrors += scored.typeErrors;
    if (scored.casePass) {
      casePasses += 1;
      category.casePasses += 1;
    }
    if (typeof sample.outcome.costMicros === 'number') costMicros += sample.outcome.costMicros;
    if (sample.outcome.usageReconciled === true) reconciledCalls += 1;
    if (sample.outcome.usageReconciled === false) unresolvedUsage += 1;
  }

  for (const category of Object.values(perCategory)) {
    category.entity = finalizeMetrics(category.entity);
    category.aliasLink = finalizeMetrics(category.aliasLink);
    category.relation = finalizeMetrics(category.relation);
  }

  return {
    model,
    attempted,
    totalCases,
    coverageLabel: `${attempted}/${totalCases}`,
    coverage: { attempted, unattempted: totalCases - attempted, total: totalCases },
    headline: finalizeMetrics(entity),
    entity: finalizeMetrics(entity),
    aliasLink: finalizeMetrics(aliasLink),
    relation: finalizeMetrics(relation),
    typeErrors,
    casePasses,
    casePassRate: attempted === 0 ? 0 : casePasses / attempted,
    casePassRateDenominator: 'attempted',
    validity: { attempted, valid, invalid: attempted - valid },
    emptyControl: { attempted: emptyAttempted, correct: emptyCorrect, total: emptyTotal },
    perCategory,
    errors,
    cost: { micros: costMicros, reconciledCalls, unresolvedUsage },
  };
}
