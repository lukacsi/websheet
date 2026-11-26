import { BrowserRouter, Routes, Route, Link } from 'react-router-dom';
import { MantineProvider, Container, Title, Text, Group, Button } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { ModalsProvider } from '@mantine/modals';
import { theme } from './theme';
import { AppShell } from './components/AppShell';
import { Home } from './pages/Home';
import { CreateCharacter } from './pages/CreateCharacter';
import { LoadCharacter } from './pages/LoadCharacter';
import { CharacterSheet } from './pages/CharacterSheet';
import { Lookup } from './pages/Lookup';
import { WikiDrawerProvider } from './components/wiki/WikiDrawerContext';
import { EntityDrawer } from './components/wiki/EntityDrawer';

import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import './theme/global.css';

export default function App() {
  return (
    <MantineProvider theme={theme} defaultColorScheme="dark">
      <Notifications position="bottom-right" limit={1} styles={{ root: { pointerEvents: 'none' }, notification: { pointerEvents: 'auto' } }} />
      <ModalsProvider>
        <WikiDrawerProvider>
          <BrowserRouter>
            <AppShell>
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/create" element={<CreateCharacter />} />
                <Route path="/load" element={<LoadCharacter />} />
                <Route path="/character/:id" element={<CharacterSheet />} />
                <Route path="/lookup" element={<Lookup />} />
                <Route path="*" element={<Container size="md" py="xl"><Title order={1}>Page not found</Title><Text my="md">That page does not exist. Your character journals are still in the collection.</Text><Group><Button component={Link} to="/">Home</Button><Button component={Link} to="/load" variant="light">Characters</Button></Group></Container>} />
              </Routes>
            </AppShell>
          </BrowserRouter>
          <EntityDrawer />
        </WikiDrawerProvider>
      </ModalsProvider>
    </MantineProvider>
  );
}
