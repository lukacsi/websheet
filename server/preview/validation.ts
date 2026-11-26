import { z } from 'zod';
import { PreviewHttpError } from './security';

const bootstrapBodySchema = z
  .object({
    cap: z.string().min(16).max(128),
  })
  .strict();

const characterWriteBodySchema = z.record(z.string(), z.unknown());

export function parseBootstrapBody(value: unknown): { cap: string } {
  const parsed = bootstrapBodySchema.safeParse(value);
  if (!parsed.success) {
    throw new PreviewHttpError(401, 'invalid_cap', 'Preview capability is invalid');
  }
  return parsed.data;
}

export function parseCharacterWriteBody(value: unknown): Record<string, unknown> {
  const parsed = characterWriteBodySchema.safeParse(value);
  if (!parsed.success) {
    throw new PreviewHttpError(400, 'invalid_character_body', 'Character body must be a JSON object');
  }
  return parsed.data;
}
