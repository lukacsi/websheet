import { useEffect, type ReactNode } from 'react';
import {
  AppShell as MantineAppShell,
} from '@mantine/core';
import { Link, NavLink } from 'react-router-dom';
import { IconBook2 } from '@tabler/icons-react';
import { readPreviewRuntimeConfig } from '@/api/preview';
import { hasWorkspaceCapture } from '@/utils/notes-workspace';
import styles from './AppShell.module.css';

export function AppShell({ children }: { children: ReactNode }) {
  const preview = readPreviewRuntimeConfig();
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!hasWorkspaceCapture()) return;
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  return (
    <MantineAppShell
      header={{ height: 56 }}
      classNames={{ header: styles.header, main: styles.main }}
    >
      <MantineAppShell.Header>
        <div className={styles.bar}>
          <Link to="/" className={styles.brand}><IconBook2 size={21} aria-hidden />WebSheet</Link>
          {preview && <span className={styles.preview} title="ISOLATED PREVIEW · TEST DATA · AI opt-in only"><span className={styles.previewLong}>Test preview · AI opt-in only</span><span className={styles.previewShort}>Test preview</span></span>}
          <nav className={styles.navigation} aria-label="Main navigation">
            <NavLink to="/character/new" className={styles.link} aria-label="New Character">New</NavLink>
            <NavLink to="/load" className={styles.link}>Characters</NavLink>
            <NavLink to="/lookup" className={styles.link}>Reference</NavLink>
          </nav>
        </div>
      </MantineAppShell.Header>

      <MantineAppShell.Main>
        {children}
      </MantineAppShell.Main>
    </MantineAppShell>
  );
}
