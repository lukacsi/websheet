import { useState } from 'react';
import { TextInput } from '@mantine/core';
import { classLevelText, parseClassLevelInput } from '@/utils/multiclass-sheet-analysis';

export function ClassLevelInput({ value, index, onChange }: {
  value: unknown; index: number; onChange: (level: number) => void;
}) {
  const [draft, setDraft] = useState(() => ({ level: value, text: classLevelText(value) }));
  const text = Object.is(draft.level, value) ? draft.text : classLevelText(value);
  const importedInvalid = typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1;
  return <TextInput label={`Class ${index + 1} level`} inputMode="numeric" value={text}
    error={importedInvalid ? `Imported level ${String(value)} needs repair. Enter a positive whole number.` : text === '' || parseClassLevelInput(text) === null ? 'Stored level unchanged until a positive whole number is entered.' : undefined}
    onChange={(event) => {
      const next = event.currentTarget.value;
      const level = parseClassLevelInput(next);
      setDraft({ level: level ?? value, text: next });
      if (level !== null) onChange(level);
    }} />;
}
