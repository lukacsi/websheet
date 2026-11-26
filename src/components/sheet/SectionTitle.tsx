import { Title } from '@mantine/core';
import type { ReactNode } from 'react';

export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <Title
      order={5}
      size="sm"
      c="parchment.2"
      mt="md"
      mb="sm"
      style={{ paddingBottom: 'var(--mantine-spacing-xs)', borderBottom: '1px solid var(--journal-rule)', letterSpacing: '0.03em' }}
    >
      {children}
    </Title>
  );
}
