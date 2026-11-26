import type { ReactNode } from 'react';
import { Button, Popover } from '@mantine/core';

export function SheetActions({ children }: { children: ReactNode }) {
  return <Popover position="bottom-end" trapFocus withArrow>
    <Popover.Target><Button variant="subtle" color="parchment" size="sm" aria-label="Sheet actions">Actions</Button></Popover.Target>
    <Popover.Dropdown w={320} maw="calc(100vw - var(--mantine-spacing-md))">{children}</Popover.Dropdown>
  </Popover>;
}
