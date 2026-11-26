/**
 * Caller-supplied evaluation samples. The manifest carries only the fields the
 * provider payload and proposal validation need, so a bounded comparison never
 * requires reading live campaign data inside the evaluator.
 */

import { z } from 'zod';
import type { AnalysisEntity } from '../../../src/utils/notes-analysis/entities';
import { NOTE_ENTRY_TYPES } from '../../../src/types/preview-ai';
import type { ProviderPayloadSource } from './provider-payload';

export class EvalManifestError extends Error {
  readonly code = 'eval_manifest_invalid';

  constructor(message: string) {
    super(message);
    this.name = 'EvalManifestError';
  }
}

const entitySchema = z
  .object({
    id: z.string().min(1).max(128),
    name: z.string().min(1).max(200),
    aliases: z.array(z.string().min(1).max(200)).max(20).default([]),
    type: z.enum(NOTE_ENTRY_TYPES),
  })
  .strict();

const sampleSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    entry: z
      .object({
        id: z.string().min(1).max(128).nullable(),
        name: z.string().min(1).max(200),
        type: z.enum(NOTE_ENTRY_TYPES).nullable(),
      })
      .strict(),
    chunk: z
      .object({
        id: z.string().min(1).max(128),
        fingerprint: z.string().min(1).max(128),
        text: z.string().min(1).max(100_000),
      })
      .strict(),
    context: z
      .object({
        headingPath: z.array(z.string().max(200)).max(20).default([]),
        before: z.string().max(100_000).default(''),
        after: z.string().max(100_000).default(''),
      })
      .strict(),
    knownEntities: z.array(entitySchema).max(50).default([]),
    existingEntities: z.array(entitySchema).max(500).default([]),
  })
  .strict();

const manifestSchema = z
  .object({
    version: z.literal(1),
    samples: z.array(sampleSchema).min(1).max(8),
  })
  .strict();

export interface EvaluationSource {
  sampleId: string;
  payload: ProviderPayloadSource;
  existingEntities: AnalysisEntity[];
}

export function parseEvalManifest(parsed: unknown): EvaluationSource[] {
  const result = manifestSchema.safeParse(parsed);
  if (!result.success) {
    throw new EvalManifestError('Evaluation input manifest does not match the expected shape');
  }
  return result.data.samples.map((sample) => ({
    sampleId: sample.id,
    payload: {
      entryId: sample.entry.id,
      entryName: sample.entry.name,
      entryType: sample.entry.type,
      chunk: sample.chunk,
      context: sample.context,
      relevantEntities: sample.knownEntities,
    },
    existingEntities: sample.existingEntities,
  }));
}
