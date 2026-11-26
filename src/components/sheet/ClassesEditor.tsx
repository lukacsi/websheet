import { Button, Divider, Group, Modal, Stack, Text } from '@mantine/core';
import type { Character } from '@/types';
import { useMulticlassCatalog } from '@/hooks/useMulticlassCatalog';
import { applyMulticlassDerived, classRowKey } from '@/utils/multiclass';
import { analyzeMulticlassForSheet, parseClassLevelInput } from '@/utils/multiclass-sheet-analysis';
import { editClassRows } from '@/utils/multiclass-sheet';
import { ClassRowEditor } from './ClassRowEditor';

export function ClassesEditor({ character, onChange, opened, onClose }: {
  character: Character; onChange: (patch: Partial<Character>) => void; opened: boolean; onClose: () => void;
}) {
  const catalog = useMulticlassCatalog(character.classes);
  const result = analyzeMulticlassForSheet(character, catalog);
  const analysis = result.status === 'valid' ? result.analysis : undefined;
  function rows(classes: Character['classes']) { onChange(editClassRows(character, classes)); }
  const hitDice = analysis?.hitDice.byDie.map((pool) => `${pool.total}d${pool.die}`).join(' + ') || 'none';
  return <Modal opened={opened} onClose={onClose} title="Classes & levels" size="lg">
    <Stack gap="md">
      <Text>{character.classes.length === 0 ? `No class rows · Manual level ${character.level} · PB +${character.proficiencyBonus}` : analysis ? `Total class level ${analysis.totalLevel} · PB +${analysis.proficiencyBonus} · Hit dice suggestion: ${hitDice}` : `Stored total level ${character.level} · PB +${character.proficiencyBonus} · Derived suggestions paused`}</Text>
      <Text size="sm" c="ash.5">Class edits update total level on your action only. HP, gear, proficiencies, resources, notes, choices and pins remain manual. Starting proficiencies belong to the first row.</Text>
      {catalog.error && <Text c="bloodRed">{catalog.error}</Text>}
      {result.status === 'invalid' && <Text role="alert" c="amber.4">{result.error.message}. Repair each invalid row below. Stored total/PB and manual data stay unchanged until every row is valid.</Text>}
      {result.status === 'invalid' && character.classes.length === 1 && <Button variant="light" disabled={parseClassLevelInput(String(character.level)) === null} onClick={() => rows([{ ...character.classes[0], level: character.level }])}>Use stored total for this class</Button>}
      {character.classes.length > 0 && analysis?.levelMismatch && <Stack gap="xs"><Text c="amber.4">Stored total {character.level} differs from class total {analysis.totalLevel}. Nothing was repaired on load.</Text>
        <Group><Button onClick={() => rows(character.classes)}>Use class total</Button>
          {character.classes.length === 1 && <Button variant="light" onClick={() => rows([{ ...character.classes[0], level: character.level }])}>Use stored total for this class</Button>}
        </Group><Text size="xs">Or edit individual row levels below to allocate the stored total.</Text></Stack>}
      {character.classes.map((row, index) => <div key={classRowKey(row)}><ClassRowEditor row={row} index={index} classes={catalog.classes} subclasses={catalog.subclasses} defaultEdition={character.edition}
        onChange={(next) => rows(character.classes.map((current, i) => i === index ? { ...next, rowId: classRowKey(row) } : current))}
        onRemove={() => rows(character.classes.filter((_, i) => i !== index))} /><Divider my="sm" /></div>)}
      <Button variant="light" onClick={() => rows([...character.classes, { classId: '', className: 'Custom class', level: character.classes.length ? 1 : parseClassLevelInput(String(character.level)) ?? 1, rowId: crypto.randomUUID(), edition: character.edition }])}>Add class</Button>
      <Text fw={600}>Advisory prerequisites & gained proficiencies</Text>
      {analysis?.prerequisites.map((advice) => <Text size="sm" key={advice.rowId}>{advice.className}: {advice.summary} {advice.satisfied === false ? '— not met (advisory only)' : ''}</Text>)}
      {analysis?.gainedProficiencies.gained.map((gain) => <Text size="xs" key={gain.rowId}>{gain.className}: {[...gain.armor, ...gain.weapons, ...gain.tools].join(', ') || 'Review catalogue choices'}; skills: {gain.skills.map((choice) => `choose ${choice.count} from ${choice.from.join(', ')}`).join('; ') || 'none'}. Not automatically added.</Text>)}
      <Button variant="light" disabled={!analysis || character.classes.length === 0} onClick={() => { if (analysis && window.confirm(`Apply hit dice suggestion ${hitDice}? Spent dice are retained; HP stays unchanged.`)) onChange(applyMulticlassDerived(character, analysis, { spellSlots: false }).patch); }}>Apply hit dice suggestion</Button>
      {[...new Set(analysis?.warnings ?? [])].map((warning) => <Text size="xs" c="amber.4" key={warning}>{warning}</Text>)}
      <Button onClick={onClose}>Done</Button>
    </Stack>
  </Modal>;
}
