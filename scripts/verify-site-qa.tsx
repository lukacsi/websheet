import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWizardSchema, WIZARD_DEFAULTS } from '../src/types/wizard';
import { theme } from '../src/theme';

const schema = createWizardSchema([
  { id: 'fighter', skillChoices: { count: 2, from: ['athletics', 'history', 'perception'] } },
  { id: 'custom' },
]);
const valid = { ...WIZARD_DEFAULTS, name: 'QA Hero', classId: 'fighter', backgroundId: 'background', raceId: 'human' };
for (const chosenSkills of [[], ['athletics'], ['athletics', 'athletics'], ['athletics', 'arcana'], ['athletics', 'history', 'perception']]) {
  const result = schema.safeParse({ ...valid, chosenSkills });
  assert.ok(!result.success && result.error.issues.some((issue) => issue.path[0] === 'chosenSkills'), 'Guided selection must match its class count and allowed skills');
}
assert.ok(schema.safeParse({ ...valid, chosenSkills: ['athletics', 'history'] }).success);
assert.ok(schema.safeParse({ ...valid, classId: 'custom', chosenSkills: [] }).success, 'A class with no skill choices must not require one');
assert.ok(!schema.safeParse({ ...valid, classId: 'missing', chosenSkills: [] }).success);
assert.ok(!schema.safeParse({ ...valid, chosenSkills: ['athletics', 'history'], passphrase: 'short', passphraseConfirm: 'different' }).success);

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const creator = source('src/pages/CreateCharacter.tsx');
assert.ok(creator.includes("mode: 'onChange'"), 'Blur must not shift Next while a click is in progress');
assert.ok(creator.includes('visibleFrom="sm"') && creator.includes('Step {active + 1} of'), 'Phones need a bounded progress indicator');
assert.ok(source('src/components/create/StepClass.tsx').includes('errors.chosenSkills.message'), 'Skill errors must be visible beside the picker');
for (const file of ['AbilityScoreAllocator', 'StepReview']) assert.ok(source(`src/components/create/${file}.tsx`).includes('<Table.ScrollContainer'), `${file} must contain its own table overflow`);
const sheet = source('src/pages/CharacterSheet.tsx');
assert.ok(sheet.indexOf('if (sheet.loadError)') < sheet.indexOf('data-writing-focus'), 'A failed character load must not render the editable sheet');
assert.ok(sheet.includes('Download recovery copy') && sheet.includes('sheet.retryLoad'), 'Failed loads retain recovery and retry access');
assert.ok(sheet.includes('Exit writing focus') && sheet.includes("savedId ? 'Save' : 'Create'"), 'Focus mode must retain an exit and the real save/create action');
assert.ok(source('src/pages/LoadCharacter.tsx').includes('!loadError && allChars.length'), 'Load failure must not masquerade as an empty collection');
const app = source('src/App.tsx');
assert.ok(app.includes('<Route path="*"') && app.includes('Page not found'));
assert.ok(app.includes('position="bottom-right" limit={1}'), 'Notifications must not stack over the primary header controls');
assert.ok(source('src/components/wiki/EntityDrawer.tsx').includes('<Drawer.Title>'), 'Reference heading must register as the native dialog title');
for (const file of ['InventorySection', 'ResourcesSection']) assert.ok(source(`src/components/sheet/${file}.tsx`).includes('aria-label='));

const fill = theme.colors?.gold?.[6];
assert.ok(fill);
const channels = [1, 3, 5].map((offset) => Number.parseInt(fill.slice(offset, offset + 2), 16) / 255)
  .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const luminance = channels.reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
const foreground = luminance > (theme.luminanceThreshold ?? 0.3) ? 0 : 1;
assert.ok((Math.max(luminance, foreground) + 0.05) / (Math.min(luminance, foreground) + 0.05) >= 4.5, 'Filled gold foreground must meet normal-text AA');
console.log('✓ site QA: class-specific wizard validation, layout/feedback safeguards, load errors, focus exit/save, labels, notifications, not-found route and gold contrast');
