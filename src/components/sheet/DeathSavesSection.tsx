import { Group, Text, Checkbox, Stack, Paper } from '@mantine/core';
import type { DeathSaves } from '@/types';
import { elevatedStyle } from '@/theme/styles';

interface Props {
  deathSaves: DeathSaves;
  onChange: (deathSaves: DeathSaves) => void;
}

export function DeathSavesSection({ deathSaves, onChange }: Props) {
  const criticalStyle = deathSaves.successes === 3
    ? { ...elevatedStyle, backgroundColor: 'var(--mantine-color-moss-9)' }
    : deathSaves.failures === 3
      ? { ...elevatedStyle, backgroundColor: 'var(--mantine-color-bloodRed-9)' }
      : elevatedStyle;

  return (
    <Paper p="xs" style={criticalStyle}>
    <Stack gap={4}>
      <Group gap="xs">
        <Text size="sm" fw={500} w={70} c="moss.3">Successes</Text>
        {[0, 1, 2].map((i) => (
          <Checkbox
            key={`s${i}`}
            aria-label={`Death save success ${i + 1}`}
            size="sm"
            color="moss"
            checked={deathSaves.successes > i}
            onChange={() => {
              const next = deathSaves.successes > i ? i : i + 1;
              onChange({ ...deathSaves, successes: next });
            }}
          />
        ))}
      </Group>
      <Group gap="xs">
        <Text size="sm" fw={500} w={70} c="bloodRed.4">Failures</Text>
        {[0, 1, 2].map((i) => (
          <Checkbox
            key={`f${i}`}
            aria-label={`Death save failure ${i + 1}`}
            size="sm"
            color="bloodRed"
            checked={deathSaves.failures > i}
            onChange={() => {
              const next = deathSaves.failures > i ? i : i + 1;
              onChange({ ...deathSaves, failures: next });
            }}
          />
        ))}
      </Group>
    </Stack>
    </Paper>
  );
}
