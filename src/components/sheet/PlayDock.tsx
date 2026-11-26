import { useState } from 'react';
import { Button, Drawer, Group, Paper } from '@mantine/core';
import { IconUser, IconWand, IconPin } from '@tabler/icons-react';
import { surfaceStyle } from '@/theme/styles';
import { HpControls } from './HpControls';
import { QuickReference } from './QuickReference';
import { CharacterDetails, type CharacterDetailsProps } from './CharacterDetails';
import { QuickCasting } from './QuickCasting';
import styles from './PlayDock.module.css';

function CharacterDrawer(details: CharacterDetailsProps) {
  const [opened, setOpened] = useState(false);
  return <>
    <Button variant="subtle" color="parchment" aria-label="Character details" title={`Character · AC ${details.character.ac}`} aria-haspopup="dialog" onClick={() => setOpened(true)}><IconUser size={17} aria-hidden /><span className={styles.toolLabel}>Character · AC {details.character.ac}</span></Button>
    <Drawer opened={opened} onClose={() => setOpened(false)} position="right" size="md" classNames={{ content: styles.panel }} closeButtonProps={{ 'aria-label': 'Close play panel' }} title="Character">
      <CharacterDetails {...details} placement="drawer" onEditClasses={() => { setOpened(false); details.onEditClasses(); }} />
    </Drawer>
  </>;
}

export function PlayDock({ inlineDetails, onTabChange, ...details }: CharacterDetailsProps & { inlineDetails: boolean; onTabChange: (tab: string) => void }) {
  const { character, onChange, onEditClasses } = details;
  const [panel, setPanel] = useState<'casting' | 'pins' | null>(null);
  function editClasses() { setPanel(null); onEditClasses(); }
  return <Paper component="aside" aria-label="Play dock" radius={0} className={styles.dock} style={surfaceStyle}>
    <HpControls key={character.id ?? 'new'} character={character} onChange={onChange} />
    <Group gap="xs" className={styles.tools} wrap="nowrap">
      {!inlineDetails && <CharacterDrawer {...details} />}
      <Button variant="subtle" color="parchment" aria-label="Casting & slots" title="Casting & slots" aria-haspopup="dialog" onClick={() => setPanel('casting')}><IconWand size={17} aria-hidden /><span className={styles.toolLabel}>Casting & slots</span></Button>
      <Button variant="subtle" aria-label="Pinned references" title="Pinned references" aria-haspopup="dialog" onClick={() => setPanel('pins')}><IconPin size={17} aria-hidden /><span className={styles.toolLabel}>Pins</span></Button>
    </Group>
    <Drawer opened={panel !== null} onClose={() => setPanel(null)} position="right" size="md" classNames={{ content: styles.panel }} closeButtonProps={{ 'aria-label': 'Close play panel' }} title={panel === 'casting' ? 'Casting & slots' : 'Pinned play references'}>
      {panel === 'casting' && <QuickCasting character={character} onChange={onChange} onEditClasses={editClasses} />}
      {panel === 'pins' && <QuickReference character={character} onChange={onChange} onTabChange={(tab) => { setPanel(null); onTabChange(tab); }} />}
    </Drawer>
  </Paper>;
}
