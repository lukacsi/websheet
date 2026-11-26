import { Button, NumberInput, Text, Paper, Stack } from '@mantine/core';
import type { Character } from '@/types';
import { formatModifier } from '@/utils/derived-stats';
import { numOrDefault } from '@/utils/form-helpers';
import {
  elevatedStyle,
  centeredLargeInputStyles,
  centeredCompactInputStyles,
} from '@/theme/styles';

interface Props {
  character: Character;
  calculatedInitiative: number;
  calculatedProfBonus: number;
  calculatedAc: number;
  onChange: (partial: Partial<Character>) => void;
  onEditClasses: () => void;
}

function StatBox({ label, children, extraStyle, labelColor }: {
  label: string;
  children: React.ReactNode;
  extraStyle?: React.CSSProperties;
  labelColor?: string;
}) {
  return (
    <Paper
      p="xs"
      ta="center"
      style={{ ...elevatedStyle, ...extraStyle }}
    >
      <Text size="xs" tt="uppercase" fw={600} c={labelColor ?? 'parchment.5'} mb={2} style={{ letterSpacing: '0.5px' }}>
        {label}
      </Text>
      {children}
    </Paper>
  );
}

export function CombatSidebar({ character, calculatedInitiative, calculatedProfBonus, calculatedAc, onChange, onEditClasses }: Props) {
  return (
    <Stack gap="xs">
      {/* Stats Grid — AC first with distinct styling */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))', gap: 'var(--mantine-spacing-xs)' }}>
        <StatBox
          label="AC"
          labelColor="parchment.3"
        >
          <NumberInput
            aria-label="Armor class"
            value={character.ac}
            onChange={(v) => onChange({ ac: numOrDefault(v, 10) })}
            min={0}
            size="xs"
            styles={centeredLargeInputStyles}
          />
          <Text size="xs" c="parchment.6">auto: {calculatedAc}</Text>
        </StatBox>
        <StatBox label="Speed">
          <NumberInput
            aria-label="Walking speed"
            value={character.speed.walk ?? 30}
            onChange={(v) => onChange({ speed: { ...character.speed, walk: numOrDefault(v, 30) } })}
            min={0}
            step={5}
            size="xs"
            suffix=" ft"
            styles={centeredLargeInputStyles}
          />
        </StatBox>
        <StatBox label="Initiative">
          <NumberInput
            aria-label="Initiative"
            value={character.initiative}
            onChange={(v) => onChange({ initiative: numOrDefault(v, 0) })}
            size="xs"
            prefix="+"
            styles={centeredLargeInputStyles}
          />
          <Text size="xs" c="parchment.6">auto: {formatModifier(calculatedInitiative)}</Text>
        </StatBox>
        <StatBox label="Prof.">
          <NumberInput
            aria-label="Proficiency bonus"
            value={character.proficiencyBonus}
            onChange={(v) => onChange({ proficiencyBonus: numOrDefault(v, 2) })}
            size="xs"
            prefix="+"
            styles={centeredLargeInputStyles}
          />
          <Text size="xs" c="parchment.6">auto: {formatModifier(calculatedProfBonus)}</Text>
        </StatBox>
        <StatBox label="Level" labelColor="gold.4">
          <Button variant="subtle" onClick={onEditClasses} aria-label="Edit total level through class rows">{character.level}</Button>
        </StatBox>
        {(['fly', 'swim', 'climb', 'burrow'] as const).map((type) => {
          const value = character.speed[type];
          if (!value) return null;
          return (
            <StatBox key={type} label={type}>
              <NumberInput
                aria-label={`${type} speed`}
                value={value}
                onChange={(v) => onChange({ speed: { ...character.speed, [type]: numOrDefault(v, 0) } })}
                min={0}
                step={5}
                size="xs"
                suffix=" ft"
                styles={centeredCompactInputStyles}
              />
            </StatBox>
          );
        })}
      </div>
    </Stack>
  );
}
