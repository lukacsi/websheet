/**
 * Stop only the preview instance recorded by this worktree's launcher.
 * Never touches containers/processes outside the owned `websheet-preview-*`
 * namespace, and never touches the store, `.preview-ai/`, or `.env.ai`.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { previewStorePaths, resolvePreviewWorktreeRoot } from '../server/preview/store';
import { stopRecordedPreview } from './preview-instance';

const ROOT = resolvePreviewWorktreeRoot(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const STORE = previewStorePaths(ROOT);

const result = await stopRecordedPreview({ statePath: STORE.statePath, root: ROOT });
if (!result.stopped) {
  console.log('[preview] no owned preview instance recorded');
} else {
  console.log(
    `[preview] stopped owned instance (container=${result.containerStopped ? 'stopped-or-absent' : 'not-found'}, processes=${result.processesStopped})`,
  );
  console.log('[preview] store data, .preview-ai ledger, and .env.ai key were not touched');
}
