import { useState } from 'react';
import { Button, Checkbox, Group, Modal, Stack, Text } from '@mantine/core';
import type { Character, PlayPin } from '@/types/character';
import { legacyAttackPins, legacyResourcePins, movePin, pinIndices, togglePin } from '@/utils/play-controls';
import styles from './PlayDock.module.css';

function PinList<T extends PlayPin & { name: string }>({ title, items, legacy, onChange }: {
  title: string; items: T[]; legacy: number[]; onChange: (items: T[]) => void;
}) {
  const selected = pinIndices(items, legacy);
  const indices = [...selected, ...items.map((_, i) => i).filter((i) => !selected.includes(i))];
  return <Stack gap="xs"><Text fw={700}>{title}</Text>
    {!items.length && <Text size="sm">No {title.toLowerCase()} yet. Add them in Combat.</Text>}
    {indices.map((index) => {
      const item = items[index];
      const position = selected.indexOf(index);
      const name = item.name || `Unnamed ${title.toLowerCase()} ${index + 1}`;
      return <Group key={item.playId ?? index} justify="space-between" wrap="nowrap" gap="xs">
        <Checkbox label={name} checked={position >= 0} onChange={() => onChange(togglePin(items, index, legacy))} />
        {position >= 0 && <Group gap="xs" wrap="nowrap">
          <Button size="compact-sm" variant="default" aria-label={`Move ${name} earlier`} disabled={position === 0} onClick={() => onChange(movePin(items, index, -1, legacy))}>Earlier</Button>
          <Button size="compact-sm" variant="default" aria-label={`Move ${name} later`} disabled={position === selected.length - 1} onClick={() => onChange(movePin(items, index, 1, legacy))}>Later</Button>
        </Group>}
      </Group>;
    })}
  </Stack>;
}

export function ManagePlayPins({ character, onChange }: { character: Character; onChange: (patch: Partial<Character>) => void }) {
  const [opened, setOpened] = useState(false);
  return <>
    <Button size="compact-sm" variant="subtle" onClick={() => setOpened(true)}>Manage pins</Button>
    <Modal title="Manage play pins" opened={opened} onClose={() => setOpened(false)} centered classNames={{ content: styles.pinManager }} closeButtonProps={{ 'aria-label': 'Close play pins' }}>
      <Stack gap="md">
        <Text size="sm">Choose and order your dock. Changes save with your sheet. Unchecking everything keeps the dock empty.</Text>
        <PinList title="Attacks" items={character.attacks} legacy={legacyAttackPins(character.attacks)} onChange={(attacks) => onChange({ attacks })} />
        <PinList title="Resources" items={character.resources} legacy={legacyResourcePins(character.resources)} onChange={(resources) => onChange({ resources })} />
        <Button variant="light" color="gold" onClick={() => setOpened(false)}>Done</Button>
      </Stack>
    </Modal>
  </>;
}
