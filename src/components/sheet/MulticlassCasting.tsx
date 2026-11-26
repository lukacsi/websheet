import { useState } from 'react';
import { Button, Checkbox, Group, Modal, Paper, Stack, Text } from '@mantine/core';
import type { Character } from '@/types';
import { useMulticlassCatalog } from '@/hooks/useMulticlassCatalog';
import { applyMulticlassDerived } from '@/utils/multiclass';
import { analyzeMulticlassForSheet } from '@/utils/multiclass-sheet-analysis';
import { cardStyle } from '@/theme/styles';

export function MulticlassCasting({ character, onChange, onEditClasses }: { character: Character; onChange: (patch: Partial<Character>) => void; onEditClasses: () => void }) {
  const catalog = useMulticlassCatalog(character.classes);
  const result = analyzeMulticlassForSheet(character, catalog);
  const [preview, setPreview] = useState(false);
  const [replaceManual, setReplaceManual] = useState(false);
  if (result.status === 'invalid') return <Stack gap="sm">
    <Text role="alert" c="amber.4">Class calculations paused: {result.error.message}. Manual slots, spells and notes remain editable.</Text>
    <Button variant="light" onClick={onEditClasses}>Repair class levels</Button>
    <Button variant="light" disabled>Review slot suggestions…</Button>
  </Stack>;
  const analysis = result.analysis;
  const slots = character.spellSlots;
  const source: Character = replaceManual ? { ...character, spellSlots: { ...slots, manual: undefined } } : character;
  const suggestion = applyMulticlassDerived(source, analysis, { hitDice: false });
  return <Stack gap="sm">
    <Group justify="space-between"><Text fw={600}>Per-class spellcasting · total PB +{analysis.proficiencyBonus}</Text><Button variant="subtle" onClick={onEditClasses}>Edit class casting overrides</Button></Group>
    {catalog.error && <Text c="bloodRed">{catalog.error}</Text>}
    {analysis.classProfiles.filter((profile) => profile.castingActive).map((profile) => <Paper key={profile.rowId} p="sm" style={cardStyle}>
      <Text fw={600}>{profile.className} {profile.classLevel} · {profile.edition === 'classic' ? '2014' : '2024'}</Text>
      <Text size="sm">Ability {profile.castingAbility?.toUpperCase() ?? 'manual needed'} · DC {profile.spellSaveDc ?? '—'} · Attack {profile.spellAttackBonus ?? '—'} ({profile.dcSource})</Text>
      <Text size="xs">Learn / prepare through spell level {profile.maxLearnableSpellLevel} · Prepared / known {profile.preparedSpells ?? 'review class feature'} · Cantrips {profile.cantripsKnown ?? 'review class feature'}</Text>
    </Paper>)}
    <Text size="sm">Computed shared pool: {analysis.spellcasting.shared.max.map((count, index) => `${count} × level ${index + 1}`).join(', ') || 'none'} ({analysis.spellcasting.shared.mode}, caster level {analysis.spellcasting.shared.casterLevel})</Text>
    {analysis.spellcasting.pactPools.map((pool) => <Text size="sm" key={pool.rowId}>Computed {pool.className} Pact: {pool.slotCount} × level {pool.slotLevel}; separate short-rest pool</Text>)}
    <Button variant="light" disabled={catalog.loading} onClick={() => setPreview(true)}>Review slot suggestions…</Button>
    <Modal opened={preview} onClose={() => setPreview(false)} title="Review slot suggestions">
      <Stack gap="sm"><Text>Nothing changes until you choose Apply calculated slots.</Text><Text>Only slot maxima / Pact pools change. All actual spent counts are retained, even over maximum. HP, spells and other resources are untouched.</Text>
        <Checkbox label="Replace explicit shared manual maxima with calculation" checked={replaceManual} onChange={(event) => setReplaceManual(event.currentTarget.checked)} />
        <Text>Shared: {JSON.stringify(slots.max)} → {JSON.stringify(suggestion.patch.spellSlots?.max ?? slots.max)}</Text>
        <Text>Pact: {suggestion.patch.spellSlots?.pactPools?.map((pool) => `${pool.max} × level ${pool.level}, spent ${pool.used}`).join('; ') || 'none'}</Text>
        {[...suggestion.warnings, ...suggestion.skipped].map((warning) => <Text size="xs" c="amber.4" key={warning}>{warning}</Text>)}
        <Button onClick={() => { onChange(suggestion.patch); setPreview(false); }}>Apply calculated slots</Button>
      </Stack>
    </Modal>
    <details><summary>Rules advisories (never hard bans)</summary>{analysis.warnings.map((warning) => <Text key={warning} size="xs" c="amber.4">{warning}</Text>)}<Text size="xs">Class learning limits are independent from combined upcasting slots. Higher-level feature, Arcanum, item and homebrew spells remain usable.</Text></details>
  </Stack>;
}
