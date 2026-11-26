import { useState } from 'react';
import { createRecord } from '@/api/pocketbase';
import { buildCharacter } from '@/utils/character-builder';
import { serializeCharacter } from '@/utils/character-import';
import { getRace } from '@/api/races';
import { getClass, getSubclass } from '@/api/classes';
import { getBackground } from '@/api/backgrounds';
import type { WizardFormData } from '@/types/wizard';
import type { Character } from '@/types';

export function useCreateCharacter() {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function createCharacter(form: WizardFormData): Promise<Character | null> {
    setSaving(true);
    setError(null);
    try {
      const [race, cls, background, subclass] = await Promise.all([
        getRace(form.raceId),
        getClass(form.classId),
        getBackground(form.backgroundId),
        form.subclassId ? getSubclass(form.subclassId) : undefined,
      ]);

      const character = await buildCharacter({ form, race, cls, background, subclass });
      const saved = await createRecord<Character>('characters', serializeCharacter(character));
      return saved;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create character');
      return null;
    } finally {
      setSaving(false);
    }
  }

  return { createCharacter, saving, error };
}
