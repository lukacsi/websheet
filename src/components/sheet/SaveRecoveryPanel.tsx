import { useState } from 'react';
import { Button, Group, Paper, Stack, Text } from '@mantine/core';
import type { useCharacterSheet } from '@/hooks/useCharacterSheet';
import { downloadJson, exportCharacter } from '@/utils/character-import';
import { surfaceStyle } from '@/theme/styles';

export function SaveRecoveryPanel({ sheet }: { sheet: ReturnType<typeof useCharacterSheet> }) {
  const [message, setMessage] = useState('');
  const { saveStatus: status, draftRecovery: recovery } = sheet;
  const labels = { dirty: 'Unsaved changes · local draft', saving: 'Saving…', saved: 'Saved to server', error: 'Save failed · draft retained', conflict: 'Save conflict · draft retained' };
  async function reload() {
    if (!window.confirm('Adopt the current server copy? Download your local draft first. This replaces the editor and its write base; no blind conflict retry is performed.')) return;
    const result = await sheet.reloadServer({ apply: true });
    setMessage(result.ok ? result.applied ? 'Server copy loaded. You can now edit on this base.' : 'Newer local edits arrived during reload. Nothing was replaced; review again.' : `Reload not applied: ${result.reason}`);
  }
  return <Paper p="xs" mt="xs" style={surfaceStyle} aria-label="Save and recovery">
    <Group justify="space-between" gap="xs"><Text size="sm" role="status">{!sheet.savedId && status.state === 'saved' ? 'Not saved · local sheet' : labels[status.state]} · revision {status.savedRevision}/{status.revision}</Text>
      <details open={status.state === 'conflict' || status.state === 'error' || !!recovery || !!sheet.draftWarning || undefined}>
        <summary>Save / Recovery</summary>
        <Stack gap="xs" mt="xs">
          {!sheet.savedId && <Text size="sm">New character · use Create above to save to the server. Your draft stays in this tab.</Text>}
          {status.error && <Text role="alert" size="sm">{status.error}</Text>}
          {sheet.draftWarning && <Text role="alert" size="sm">{sheet.draftWarning}</Text>}
          {status.state === 'conflict' && <Text size="sm">The server base changed. Download your work, then explicitly reload the server copy. Retry cannot overwrite a conflict.</Text>}
          {recovery && <>
            <Text size="sm">Recovery copy from {new Date(recovery.savedAt).toLocaleString()} · {recovery.scope} · {recovery.storage} storage · writer {recovery.owner ?? 'legacy/unknown'}.</Text>
            <Text size="sm">This may be another tab’s copy. Recovery is never applied automatically.</Text>
            {recovery.baseChanged && <Text size="sm" c="amber.3">Server base changed. Restore is local only and remains in conflict until you adopt a current server base.</Text>}
            <Group gap="xs"><Button variant="light" onClick={() => { if (window.confirm('Restore this recovery copy into the editor? Existing local edits will be replaced.')) sheet.restoreDraft(); }}>Restore local copy</Button>
              <Button variant="subtle" onClick={sheet.downloadDraft}>Download recovery copy</Button>
              <Button variant="subtle" color="red" onClick={() => { if (window.confirm('Discard only this offered recovery copy?')) sheet.discardDraft(); }}>Discard recovery copy</Button></Group>
          </>}
          <Group gap="xs"><Button variant="subtle" onClick={() => downloadJson(exportCharacter(sheet.character), 'journal-local-draft.json')}>Download current draft</Button>
            {sheet.savedId && <Button variant="subtle" disabled={status.state === 'saving'} onClick={() => void reload()}>Reload server copy…</Button>}
            {status.state === 'error' && <Button variant="light" onClick={() => void sheet.retrySave()}>Retry failed save</Button>}
          </Group>
          {message && <Text role="status" size="sm">{message}</Text>}
        </Stack>
      </details>
    </Group>
  </Paper>;
}
