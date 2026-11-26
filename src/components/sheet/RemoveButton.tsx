import { ActionIcon, Badge } from '@mantine/core';

interface RemoveButtonProps {
  onClick: () => void;
  variant?: 'icon' | 'badge';
  title?: string;
}

export function RemoveButton({ onClick, variant = 'icon', title = 'Remove' }: RemoveButtonProps) {
  if (variant === 'badge') {
    return (
      <Badge
        component="button"
        type="button"
        aria-label={title}
        size="xs"
        variant="light"
        color="bloodRed"
        style={{ cursor: 'pointer' }}
        onClick={onClick}
        title={title}
      >
        &times;
      </Badge>
    );
  }

  return (
    <ActionIcon size="xs" variant="subtle" color="bloodRed" onClick={onClick} title={title} aria-label={title}>
      &times;
    </ActionIcon>
  );
}
