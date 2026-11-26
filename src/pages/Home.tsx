import { useEffect, useState } from 'react';
import { Anchor, Container, Title, Text, SimpleGrid, Card, Button, Stack, Group } from '@mantine/core';
import { IconFeather } from '@tabler/icons-react';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import pb from '@/api/pocketbase';
import { readPreviewRuntimeConfig } from '@/api/preview';
import { cardStyle } from '@/theme/styles';
import { getRecentCharacters, type RecentEntry } from '@/utils/recent-characters';
import styles from './JournalPages.module.css';

const previewEntriesSchema = z.array(z.object({
  id: z.string(), name: z.string(), level: z.number(),
  classes: z.array(z.object({ className: z.string(), level: z.number() })),
}));
type Summary = Pick<RecentEntry, 'id' | 'name' | 'level' | 'classes'>;
const classLabel = (char: Summary) => {
  const parts = char.classes?.map((c) => `${c.className} ${c.level}`).join(' / ');
  return parts ? `Lv ${char.level} — ${parts}` : `Lv ${char.level}`;
};

export function Home() {
  const [recent] = useState(() => getRecentCharacters());
  const [fixtures, setFixtures] = useState<Summary[]>([]);
  const [fixtureError, setFixtureError] = useState(false);
  const preview = import.meta.env.VITE_WEBSHEET_PREVIEW === '1' && !!readPreviewRuntimeConfig();
  useEffect(() => {
    if (!preview) return;
    let active = true;
    void pb.collection('characters').getList(1, 50, { fields: 'id,name,level,classes', requestKey: null }).then((result) => {
      const entries = previewEntriesSchema.parse(result.items);
      if (active) setFixtures(entries);
    }).catch(() => { if (active) setFixtureError(true); });
    return () => { active = false; };
  }, [preview]);
  const resume = recent[0];
  return (
    <Container size="md" className={styles.page}>
      <header className={styles.intro}>
        <Text className={styles.overline}>Dungeons & Dragons · Fifth edition</Text>
        <Title order={1} size="h2">Your adventures, kept close.</Title>
        <Text className={styles.description}>A character sheet and a place for the story. Keep your notes, prepare for the next encounter, and pick up where you left off.</Text>
      </header>
      <section className={styles.hero}>
        <Stack gap="sm">
          <Title order={3}>{resume ? 'Resume your adventure' : 'Your next adventure'}</Title>
          <Text c="parchment.3">{resume ? `${resume.name || 'Unnamed'} · ${classLabel(resume)}` : 'Start with a blank sheet. Fill in only what you need.'}</Text>
          <Group gap="sm">
          <Button component={Link} to={resume ? `/character/${resume.id}` : '/character/new'} color="gold" size="md">
            {resume ? 'Continue character' : 'Blank Sheet'}
          </Button>
          <Button component={Link} to="/load" variant="subtle" color="parchment" size="md">Load Character</Button>
          </Group>
          <Text size="sm" c="parchment.4">Prefer step-by-step help? <Anchor component={Link} to="/create" c="gold.3">Guided Create (optional wizard)</Anchor></Text>
        </Stack>
        <IconFeather size={84} stroke={1} className={styles.seal} aria-hidden />
      </section>
      <Stack>
        <Title order={4} className={styles.sectionHeading}>Recent characters</Title>
        {!recent.length && <Text c="parchment.4" size="sm">No characters yet — <Anchor component={Link} to="/character/new" c="gold.3" inherit>create your first one</Anchor>.</Text>}
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          {recent.map((char) => <Card key={char.id} component={Link} to={`/character/${char.id}`} padding="md" className={styles.record} style={cardStyle}>
            <Text fw={600}>{char.name || 'Unnamed'}</Text><Text size="sm" c="parchment.3">{classLabel(char)}</Text>
          </Card>)}
        </SimpleGrid>
        {preview && <>
          <Title order={4} className={styles.sectionHeading}>Test journals · private preview</Title>
          <Text size="sm" c="parchment.3">Authorized isolated test data · passphrase: preview</Text>
          {fixtureError && <Text role="status">Test character list unavailable. Use Load Character or recent links.</Text>}
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            {fixtures.map((char) => <Card key={char.id} component={Link} to={`/character/${char.id}`} padding="md" className={styles.record} style={cardStyle}>
              <Text fw={600}>{char.name || 'Unnamed'}</Text><Text size="sm" c="parchment.3">{classLabel(char)}</Text>
            </Card>)}
          </SimpleGrid>
        </>}
      </Stack>
    </Container>
  );
}
