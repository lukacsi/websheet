import { useState } from 'react';
import { Button, Group, NumberInput, Popover, Stack, Text, TextInput } from '@mantine/core';
import type { Character } from '@/types';
import { applyDamage, applyHealing, HpValidationError, undoHpAdjustment, type HpAdjustment } from '@/utils/combat';
import { parseHpAmount } from '@/utils/play-controls';
import styles from './PlayDock.module.css';

export function HpControls({ character, onChange }: { character: Character; onChange: (patch: Partial<Character>) => void }) {
  const [input, setInput] = useState('');
  const [last, setLast] = useState<HpAdjustment | null>(null);
  const [error, setError] = useState('');
  const validState = [character.hp, character.maxHp, character.tempHp].every((value) => Number.isSafeInteger(value) && value >= 0);
  const hpPercent = validState && character.maxHp > 0 ? Math.min(100, 100 * character.hp / character.maxHp) : null;
  const amount = parseHpAmount(input);
  const undo = validState && last ? undoHpAdjustment(last, character) : null;
  if (last && (!validState || character.hp !== last.after.hp || character.maxHp !== last.after.maxHp || character.tempHp !== last.after.tempHp)) setLast(null);

  function adjust(kind: 'damage' | 'healing') {
    if (amount === null) { setError('Enter a positive safe whole-number amount.'); return; }
    try {
      const result = kind === 'damage' ? applyDamage(character, amount) : applyHealing(character, amount);
      onChange(result.patch);
      setLast(result);
      setError('');
    } catch (cause) {
      if (!(cause instanceof HpValidationError)) throw cause;
      setError('HP values must be non-negative safe whole numbers. Use Edit HP to repair them.');
    }
  }
  return <section aria-label="Hit points" className={styles.hp}>
    <Group gap="xs" justify="space-between" wrap="nowrap">
      <div>
        <Text fw={700} c="parchment.1" className={styles.hpValue}>HP {String(character.hp)} / {String(character.maxHp)} <Text span size="sm" c="parchment.3">· Temp {String(character.tempHp)}</Text></Text>
        {hpPercent !== null && <div className={styles.hpTrack} role="meter" aria-label="Current hit points" aria-valuemin={0} aria-valuemax={character.maxHp} aria-valuenow={Math.min(character.hp, character.maxHp)} aria-valuetext={`${character.hp} of ${character.maxHp} hit points`}>
          <span data-health={hpPercent <= 25 ? 'critical' : hpPercent <= 50 ? 'low' : 'healthy'} style={{ width: `${hpPercent}%` }} />
        </div>}
      </div>
      <Popover position="bottom-start" withArrow trapFocus>
        <Popover.Target><Button variant="subtle" size="compact-sm">Edit HP</Button></Popover.Target>
        <Popover.Dropdown maw="calc(100vw - 1rem)"><Stack gap="sm">
          <Text fw={600}>Damage & healing</Text>
          <Group gap="xs" wrap="nowrap" className={styles.hpActions}>
            <TextInput aria-label="HP adjustment amount" placeholder="Amount" inputMode="numeric" value={input} onChange={(event) => setInput(event.currentTarget.value)} error={input !== '' && amount === null} className={styles.amount} />
            <Button variant="light" color="bloodRed" disabled={!validState || amount === null} onClick={() => adjust('damage')}>Damage</Button>
            <Button variant="light" color="gold" disabled={!validState || amount === null} onClick={() => adjust('healing')}>Heal</Button>
            <Button variant="subtle" disabled={!undo} onClick={() => { if (undo) { onChange(undo); setLast(null); setError('HP adjustment undone. Notes and resources unchanged.'); } }}>Undo</Button>
          </Group>
          <details><summary>Set HP values · ends Undo</summary><Stack gap="xs" mt="xs">
            {(['hp', 'maxHp', 'tempHp'] as const).map((field) => <NumberInput key={field} label={{ hp: 'Current HP', maxHp: 'Maximum HP', tempHp: 'Temporary HP' }[field]}
              value={Number.isFinite(character[field]) ? character[field] : ''} min={0} max={Number.MAX_SAFE_INTEGER} allowDecimal={false}
              onChange={(value) => { setLast(null); if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) onChange({ [field]: value }); }} />)}
          </Stack></details>
        </Stack></Popover.Dropdown>
      </Popover>
    </Group>
    <Text size="xs" c="parchment.2" role="status" className={styles.adjustment} hidden={validState && !last && !error && (input === '' || amount !== null)}>
      {!validState ? 'Invalid legacy HP values. Use Edit HP to repair before adjusting.' : input !== '' && amount === null ? 'Amount must be a positive safe whole number.' : error || (last
        ? `${last.kind === 'damage' ? 'Damage' : 'Heal'} requested ${last.requested}: ${last.actualHP} HP ${last.kind === 'damage' ? 'lost' : 'restored'}, ${-last.tempDelta} Temp spent.`
        : 'Temp absorbs damage first · healing caps at maximum.')}
    </Text>
  </section>;
}
