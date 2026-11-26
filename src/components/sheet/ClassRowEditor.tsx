import { Accordion, Button, Group, Select, Stack, Text, TextInput } from '@mantine/core';
import type { CharacterClass, Class, Edition, Subclass } from '@/types';
import { resolveClassMetadata } from '@/utils/multiclass/catalog';
import { replaceClass } from '@/utils/multiclass-sheet';
import { analyzeMulticlassForSheet } from '@/utils/multiclass-sheet-analysis';
import { ClassOverrides } from './ClassOverrides';
import { ClassLevelInput } from './ClassLevelInput';

interface Props {
  row: CharacterClass; index: number; classes: Class[]; subclasses: Subclass[]; defaultEdition: Edition;
  onChange: (row: CharacterClass) => void; onRemove: () => void;
}
export function ClassRowEditor({ row, index, classes, subclasses, defaultEdition, onChange, onRemove }: Props) {
  const metadata = resolveClassMetadata(row, classes, defaultEdition);
  const source = metadata.classDef?.source ?? row.classSource;
  const options = subclasses.filter((sub) => sub.className === row.className && (!source || sub.classSource === source));
  const result = analyzeMulticlassForSheet({ classes: [row], edition: defaultEdition }, { classes, subclasses });
  const profile = result.status === 'valid' ? result.analysis.classProfiles[0] : undefined;
  return <Stack gap="xs">
    <Group grow align="start">
      <Select label={`Class ${index + 1}`} searchable value={metadata.classDef?.id ?? (row.classId || null)}
        data={classes.flatMap((cls) => cls.id ? [{ value: cls.id, label: `${cls.name} · ${cls.source} · ${cls.edition === 'classic' ? '2014' : '2024'}` }] : [])}
        onChange={(id) => { const cls = classes.find((candidate) => candidate.id === id); if (cls) onChange(replaceClass(row, cls)); }} />
      <ClassLevelInput index={index} value={row.level} onChange={(level) => onChange({ ...row, level })} />
    </Group>
    <Group grow align="start">
      <Select label={`Subclass ${index + 1}`} searchable clearable value={row.subclassId ?? null}
        data={options.flatMap((sub) => sub.id ? [{ value: sub.id, label: `${sub.name} · ${sub.source}` }] : [])}
        onChange={(id) => { const sub = options.find((candidate) => candidate.id === id); onChange({ ...row, subclassId: sub?.id, subclassName: sub?.name }); }} />
      {metadata.classDef ? <TextInput label={`Effective edition ${index + 1} (catalogue, read-only)`}
        value={metadata.edition === 'classic' ? '2014' : '2024'} readOnly
        descriptionProps={{ c: 'parchment.5' }}
        description={`Source: ${metadata.classDef.source}. To change rules, use the edition-labelled Class picker above.`} /> :
      <Select label={`Edition ${index + 1} (manual)`} value={row.edition ?? null} placeholder="Inherit catalogue / sheet"
        descriptionProps={{ c: 'parchment.5' }}
        description="Manual / unresolved class: choose 2014 or 2024. Casting rules remain advisory."
        data={[{ value: 'classic', label: '2014' }, { value: 'one', label: '2024' }]} clearable
        onChange={(value) => onChange({ ...row, edition: value === 'one' || value === 'classic' ? value : undefined })} />}
    </Group>
    {metadata.warnings.map((warning) => <Text key={warning} role="alert" size="sm" c="gold">{warning}</Text>)}
    <Accordion variant="separated"><Accordion.Item value="manual"><Accordion.Control>Manual / homebrew identity and casting overrides</Accordion.Control>
      <Accordion.Panel><Stack gap="xs">
        <TextInput label={`Manual class name ${index + 1}`} value={row.className} onChange={(e) => onChange({ ...row, className: e.currentTarget.value, classId: '' })} />
        <TextInput label={`Manual subclass name ${index + 1}`} value={row.subclassName ?? ''} onChange={(e) => onChange({ ...row, subclassName: e.currentTarget.value, subclassId: undefined })} />
        <TextInput label={`Class source ${index + 1}`} value={row.classSource ?? ''} onChange={(e) => onChange({ ...row, classSource: e.currentTarget.value })} />
        <ClassOverrides row={row} onChange={onChange} profile={profile} />
      </Stack></Accordion.Panel></Accordion.Item></Accordion>
    <Button color="bloodRed" variant="subtle" onClick={() => { if (window.confirm(`Remove ${row.className}? Manual HP, spells, notes, gear, resources and proficiencies stay unchanged.`)) onRemove(); }}>Remove class {index + 1}</Button>
  </Stack>;
}
