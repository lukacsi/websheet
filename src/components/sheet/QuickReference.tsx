import { Button, Group, Text } from '@mantine/core';
import type { Character } from '@/types';
import { adjustResource, legacyAttackPins, legacyResourcePins, pinIndices, resourceValid } from '@/utils/play-controls';
import { ManagePlayPins } from './ManagePlayPins';
import styles from './PlayDock.module.css';

export function QuickReference({ character, onChange, onTabChange }: {
  character: Character; onChange: (patch: Partial<Character>) => void; onTabChange: (tab: string) => void;
}) {
  const { attacks, resources } = character;
  const attackPins = pinIndices(attacks, legacyAttackPins(attacks));
  const resourcePins = pinIndices(resources, legacyResourcePins(resources));
  return <section aria-label="Pinned play references" className={styles.pins}>
    <ManagePlayPins character={character} onChange={onChange} />
    <div className={styles.pinStrip}>
      {attackPins.map((index) => {
        const attack = attacks[index];
        return <Button key={attack.playId ?? index} variant="light" color="parchment" onClick={() => onTabChange('combat')}>
          {attack.name || 'Unnamed attack'} · {attack.attackBonus} · {attack.damage}
        </Button>;
      })}
      {resourcePins.map((index) => {
        const resource = resources[index];
        const valid = resourceValid(resource);
        return <div key={resource.playId ?? index} className={styles.pin}>
          <Text size="sm" c="parchment.1">{resource.name || 'Unnamed resource'} · {valid ? `${Math.max(0, resource.max - resource.used)}/${resource.max} left · ${resource.used} spent` : 'Invalid counts; edit in Combat'}</Text>
          <Group gap="xs" wrap="nowrap">
            <Button size="compact-sm" variant="subtle" aria-label={`Spend ${resource.name}`} disabled={!valid || resource.used >= resource.max}
              onClick={() => onChange({ resources: resources.map((item, i) => i === index ? adjustResource(item, 'spend') : item) })}>Spend</Button>
            <Button size="compact-sm" variant="subtle" aria-label={`Recover ${resource.name}`} disabled={!valid || resource.used === 0}
              onClick={() => onChange({ resources: resources.map((item, i) => i === index ? adjustResource(item, 'recover') : item) })}>Recover</Button>
          </Group>
        </div>;
      })}
      {!attackPins.length && !resourcePins.length && <Text size="sm" c="parchment.3">No pins selected</Text>}
    </div>
  </section>;
}
