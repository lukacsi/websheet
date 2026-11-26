import { useState } from 'react';
import { useMediaQuery } from '@mantine/hooks';
import { useParams } from 'react-router-dom';
import {
  Container, Text, TextInput, Group, Stack, Paper,
  LoadingOverlay, Button, Checkbox, Select, NumberInput, Tabs, ActionIcon,
  Modal, PasswordInput, Image, Tooltip, Title, SegmentedControl, Drawer, SimpleGrid,
} from '@mantine/core';
import { Link } from 'react-router-dom';
import { IconMoon, IconCampfire, IconPencil, IconCheck, IconDownload, IconUser, IconNotebook, IconSwords, IconWand, IconBackpack, IconListDetails, IconPlus } from '@tabler/icons-react';
import { hashPassphrase } from '@/utils/passphrase';
import { exportCharacter, downloadJson } from '@/utils/character-import';
import { numOrDefault } from '@/utils/form-helpers';
import { surfaceStyle } from '@/theme/styles';
import { WikiLink } from '@/components/wiki/WikiLink';
import { useCharacterSheet } from '@/hooks/useCharacterSheet';
import styles from './CharacterSheet.module.css';

const RAIL_KEY = 'websheet:right-rail:v1';
type RailView = 'vitals' | 'journal';
function readRailView(): RailView {
  try { return localStorage.getItem(RAIL_KEY) === 'journal' ? 'journal' : 'vitals'; } catch { return 'vitals'; }
}
import { ProficienciesSection } from '@/components/sheet/ProficienciesSection';
import { NotesSection, type NotesOpenRequest } from '@/components/sheet/NotesSection';
import { JournalRail } from '@/components/sheet/JournalRail';
import { SpellcastingSection } from '@/components/sheet/SpellcastingSection';
import { SpellsSection } from '@/components/sheet/SpellsSection';
import { CurrencySection } from '@/components/sheet/CurrencySection';
import { InventorySection } from '@/components/sheet/InventorySection';
import { ResourcesSection } from '@/components/sheet/ResourcesSection';
import { AttacksSection } from '@/components/sheet/AttacksSection';
import { FeaturesSection } from '@/components/sheet/FeaturesSection';
import { PersonalitySection } from '@/components/sheet/PersonalitySection';
import { AppearanceSection } from '@/components/sheet/AppearanceSection';
import { BackstorySection } from '@/components/sheet/BackstorySection';
import { SectionTitle } from '@/components/sheet/SectionTitle';
import { PlayDock } from '@/components/sheet/PlayDock';
import { CharacterDetails } from '@/components/sheet/CharacterDetails';
import { SheetActions } from '@/components/sheet/SheetActions';
import { QuickSearch } from '@/components/sheet/QuickSearch';
import { ActionEconomySection } from '@/components/sheet/ActionEconomySection';
import { StandardActionsSection } from '@/components/sheet/StandardActionsSection';
import { CombatFeaturesSection } from '@/components/sheet/CombatFeaturesSection';
import { SaveRecoveryPanel } from '@/components/sheet/SaveRecoveryPanel';
import { ClassesEditor } from '@/components/sheet/ClassesEditor';
import { MulticlassCasting } from '@/components/sheet/MulticlassCasting';
import { analyzeMulticlassForSheet } from '@/utils/multiclass-sheet-analysis';

export function CharacterSheet() {
  const { id } = useParams<{ id: string }>();
  const sheet = useCharacterSheet(id);
  const { character, update, loading, dirty, savedId, save } = sheet;
  const classAnalysis = analyzeMulticlassForSheet(character, { classes: [] });
  const [activeTab, setActiveTab] = useState<string | null>('notes');
  const wide = useMediaQuery('(min-width: 75em)');
  const inlineDetails = !!wide && activeTab !== 'notes';
  const [writingFocus, setWritingFocus] = useState(false);
  const [railView, setRailViewState] = useState<RailView>(readRailView);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState<NotesOpenRequest | null>(null);
  function setRailView(next: RailView) {
    setRailViewState(next);
    try { localStorage.setItem(RAIL_KEY, next); } catch { /* storage may be blocked; the choice still applies to this tab */ }
  }
  function openInNotes(entryId: string) {
    setCaptureOpen(false);
    setNotesOpen({ id: entryId, nonce: Date.now() });
    setActiveTab('notes');
  }
  const focused = activeTab === 'notes' && writingFocus;
  const [editIdentity, setEditIdentity] = useState(false);
  const [editClasses, setEditClasses] = useState(false);
  const [passphraseOpen, setPassphraseOpen] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [passphraseConfirm, setPassphraseConfirm] = useState('');
  const [passphraseError, setPassphraseError] = useState('');
  const details = { character, onChange: update, calculatedAc: sheet.calcAc, calculatedInitiative: sheet.calcInitiative,
    calculatedProfBonus: sheet.calcProfBonusVal, onEditClasses: () => setEditClasses(true) };

  async function handleCreateWithPassphrase(skip = false) {
    setPassphraseError('');
    if (!skip && passphrase) {
      if (passphrase.length < 4) {
        setPassphraseError('Passphrase must be at least 4 characters');
        return;
      }
      if (passphrase !== passphraseConfirm) {
        setPassphraseError('Passphrases must match');
        return;
      }
      const hash = await hashPassphrase(passphrase);
      update({ passphraseHash: hash });
      // Need a small delay so update propagates before save
      const charWithHash = { ...character, passphraseHash: hash };
      setPassphraseOpen(false);
      save(charWithHash);
    } else {
      setPassphraseOpen(false);
      save(character);
    }
  }

  if (loading) {
    return (
      <Container size="xl" py="xl" pos="relative" mih={300}>
        <LoadingOverlay visible />
      </Container>
    );
  }

  if (sheet.loadError) {
    return <Container size="md" py="xl"><Stack gap="md">
      <Title order={1}>{sheet.loadError === 'not-found' ? 'Character not found' : 'Unable to load character'}</Title>
      <Text role="alert">{sheet.loadError === 'not-found' ? 'This character is no longer available at this address.' : 'The character service could not be reached. Try again when it is available.'} Your saved data and local drafts have not been replaced.</Text>
      <Group><Button onClick={sheet.retryLoad}>Retry loading</Button><Button component={Link} to="/load" variant="light">Back to characters</Button></Group>
      {sheet.draftRecovery && <Paper p="md"><Text mb="sm">A local recovery copy is available. Download it before leaving; it will not be applied or saved automatically.</Text><Button onClick={sheet.downloadDraft} variant="light">Download recovery copy</Button></Paper>}
    </Stack></Container>;
  }

  return (
    <Container fluid px={0} py={0} className={styles.wrapper} data-writing-focus={focused || undefined}>
      {/* ── Header ── */}
      <Paper radius={0} className={styles.header} style={surfaceStyle}>
        {focused && <Button variant="subtle" className={styles.focusExit} onClick={() => setWritingFocus(false)}>Exit writing focus</Button>}
        {/* Row 1: Identity */}
        <Group gap="sm" align="center" wrap="wrap" className={styles.identityRow}>
          <Tooltip label="Set portrait in About → Appearance" position="bottom" disabled={!!character.portraitUrl}>
            <button type="button" aria-label="Portrait and appearance" className={styles.portrait} onClick={() => setActiveTab('about')}>
              {character.portraitUrl ? (
                <Image src={character.portraitUrl} alt="Portrait" w={44} h={44} fit="cover" fallbackSrc="" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
              ) : (
                <IconUser size={22} style={{ color: 'var(--mantine-color-ash-7)' }} />
              )}
            </button>
          </Tooltip>
          <TextInput
            value={character.name}
            onChange={(e) => update({ name: e.currentTarget.value })}
            size="sm"
            variant="unstyled"
            placeholder="Character Name"
            aria-label="Character name"
            className={styles.characterName}
            classNames={{ input: styles.nameInput }}
          />

          {editIdentity ? (
            <>
              <Select
                data={sheet.raceSelectData}
                value={character.subraceId ? `${character.raceId}::${character.subraceId}` : (character.raceId || null)}
                onChange={sheet.handleRaceChange}
                searchable clearable size="xs" placeholder="Race"
                style={{ flex: '1 1 140px', minWidth: 140 }}
              />
              <Button size="compact-sm" variant="light" onClick={() => setEditClasses(true)}>Edit classes</Button>
              <Select
                data={sheet.bgSelectData}
                value={character.backgroundId || null}
                onChange={sheet.handleBackgroundChange}
                searchable clearable size="xs" placeholder="Background"
                style={{ flex: '1 1 140px', minWidth: 140 }}
              />
              <ActionIcon aria-label="Finish editing identity" variant="subtle" size="sm" color="gold" onClick={() => setEditIdentity(false)}>
                <IconCheck size={14} />
              </ActionIcon>
            </>
          ) : (
            <Group gap="xs" align="center" style={{ flex: 1 }} className={styles.identityMetadata}>
              {character.raceName && (
                <>
                  <WikiLink tagType="race" name={character.raceName} />
                  {character.subraceName && (
                    <Text size="sm" c="ash.6">({character.subraceName})</Text>
                  )}
                </>
              )}
              {character.raceName && character.classes[0]?.className && (
                <Text c="ash.6">&middot;</Text>
              )}
              <Button size="compact-sm" variant="subtle" className={styles.classSummary} onClick={() => setEditClasses(true)} aria-label="Edit classes and levels">
                {character.classes.map((row) => `${row.className} ${row.level}${row.subclassName ? ` (${row.subclassName})` : ''}`).join(' / ') || 'Add classes'}
              </Button>
              {character.backgroundName && (
                <>
                  <Text c="ash.6">&middot;</Text>
                  <WikiLink tagType="background" name={character.backgroundName} />
                </>
              )}
              <ActionIcon aria-label="Edit identity" variant="subtle" size="sm" c="ash.6" onClick={() => setEditIdentity(true)}>
                <IconPencil size={14} />
              </ActionIcon>
            </Group>
          )}
        </Group>

        {/* Row 2: Actions */}
        <div className={styles.headerActions}><SheetActions><Group gap="sm" className={styles.actionGroup}>
          <Checkbox
            label="Inspiration"
            checked={character.inspiration}
            onChange={(e) => update({ inspiration: e.currentTarget.checked })}
            size="xs"
          />
          <Button size="sm" variant="light" color="ash" onClick={() => { if (window.confirm('Take a short rest? Recover Pact slots and short-rest resources only; shared spell slots stay spent.')) sheet.shortRest(); }} leftSection={<IconMoon size={14} />}>
            Short Rest
          </Button>
          <Button size="sm" variant="light" color="ash" onClick={() => { if (window.confirm('Take a long rest? This resets HP, slots, resources, conditions and death saves.')) sheet.longRest(); }} leftSection={<IconCampfire size={14} />}>
            Long Rest
          </Button>
          <QuickSearch edition={character.edition} />
          {savedId && (
            <ActionIcon
              variant="subtle"
              size="md"
              c="ash.6"
              onClick={() => {
                const json = exportCharacter(character);
                const safeName = character.name.replace(/[^a-zA-Z0-9-_]/g, '_') || 'character';
                downloadJson(json, `${safeName}.json`);
              }}
              title="Export JSON"
              aria-label="Export JSON"
            >
              <IconDownload size={16} />
            </ActionIcon>
          )}
          <Button size="sm" variant="subtle" onClick={() => setEditIdentity(!editIdentity)}>Edit identity</Button>
          <Button size="sm" variant="subtle" onClick={() => setEditClasses(true)}>Edit classes & levels</Button>
        </Group></SheetActions>
          <Button
            size="sm"
            disabled={sheet.saveStatus.state === 'conflict'}
            variant={dirty ? 'filled' : 'light'}
            color={dirty ? 'gold' : undefined}
            onClick={() => {
              if (!savedId) {
                setPassphrase('');
                setPassphraseConfirm('');
                setPassphraseError('');
                setPassphraseOpen(true);
              } else {
                save(character);
              }
            }}
          >
            {savedId ? 'Save' : 'Create'}
          </Button>
        </div>
        {classAnalysis.status === 'invalid' ? <Group gap="xs" className={styles.notice}><Text role="alert" size="xs" c="gold">Invalid class levels. Notes and manual data are unchanged.</Text><Button size="compact-sm" variant="light" onClick={() => setEditClasses(true)}>Repair class levels</Button></Group>
          : character.classes.length > 0 && classAnalysis.analysis.levelMismatch && <Button size="compact-sm" variant="light" className={styles.notice} onClick={() => setEditClasses(true)}>Level mismatch · Review classes</Button>}
      </Paper>

      <PlayDock {...details} inlineDetails={inlineDetails} onTabChange={setActiveTab} />

      <div className={styles.body}>
        <div className={styles.center}>
        <Tabs value={activeTab} onChange={setActiveTab} keepMounted classNames={{ root: styles.tabs, panel: styles.tabPanel, tab: styles.tab }}>
          <div className={styles.tabBar}>
          <Tabs.List className={styles.tabList} aria-label="Character sheet sections">
            <Tabs.Tab value="combat" leftSection={<IconSwords size={17} />}>Combat</Tabs.Tab>
            <Tabs.Tab value="spells" leftSection={<IconWand size={17} />}>Spells</Tabs.Tab>
            <Tabs.Tab value="inventory" leftSection={<IconBackpack size={17} />}>Inventory</Tabs.Tab>
            <Tabs.Tab value="features" leftSection={<IconListDetails size={17} />}>Features</Tabs.Tab>
            <Tabs.Tab value="notes" leftSection={<IconNotebook size={17} />}>Notes</Tabs.Tab>
            <Tabs.Tab value="about" leftSection={<IconUser size={17} />}>About</Tabs.Tab>
          </Tabs.List>
          </div>

          <div className={styles.sectionFrame} data-sidebars={inlineDetails || undefined}>
          {inlineDetails && <aside className={styles.rail} aria-label="Abilities, saves and skills"><CharacterDetails {...details} placement="left" /></aside>}
          <div className={styles.sectionPanels}>
          <Tabs.Panel value="combat">
            <Stack gap="md">
              <ActionEconomySection
                actionUsed={character.actionUsed ?? false}
                bonusActionUsed={character.bonusActionUsed ?? false}
                reactionUsed={character.reactionUsed ?? false}
                movementUsed={character.movementUsed ?? 0}
                speed={typeof character.speed === 'object' ? String(character.speed.walk ?? 30) : String(character.speed ?? 30)}
                onChange={(field, value) => update({ [field]: value })}
              />
              <div>
                <SectionTitle>Attacks &amp; Spellcasting</SectionTitle>
                <AttacksSection
                  attacks={character.attacks}
                  items={character.items}
                  abilities={character.abilities}
                  level={character.level}
                  onChange={(attacks) => update({ attacks })}
                />
              </div>
              <CombatFeaturesSection
                classes={character.classes ?? []}
                featureChoices={character.featureChoices}
                level={character.level}
                spells={character.spells ?? []}
                feats={character.feats ?? []}
                raceId={character.raceId}
                backgroundId={character.backgroundId}
                pinnedFeatures={character.pinnedCombatFeatures ?? []}
                pinnedSpells={character.pinnedCombatSpells ?? []}
                onPinFeature={(id) => update({ pinnedCombatFeatures: [...(character.pinnedCombatFeatures ?? []), id] })}
                onUnpinFeature={(id) => update({ pinnedCombatFeatures: (character.pinnedCombatFeatures ?? []).filter((f) => f !== id) })}
                onPinSpell={(id) => update({ pinnedCombatSpells: [...(character.pinnedCombatSpells ?? []), id] })}
                onUnpinSpell={(id) => update({ pinnedCombatSpells: (character.pinnedCombatSpells ?? []).filter((s) => s !== id) })}
              />
              <div>
                <SectionTitle>Resources</SectionTitle>
                <ResourcesSection
                  resources={character.resources}
                  onChange={(resources) => update({ resources })}
                />
              </div>
              <StandardActionsSection />
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="spells">
            <Stack gap="md">
              <div>
                <SectionTitle>Spellcasting</SectionTitle>
                <MulticlassCasting character={character} onChange={update} onEditClasses={() => setEditClasses(true)} />
                <SpellcastingSection
                  spellcastingAbility={character.spellcastingAbility}
                  abilities={character.abilities}
                  level={character.level}
                  spellSlots={character.spellSlots}
                  onAbilityChange={(ability) => update({ spellcastingAbility: ability })}
                  onSlotsChange={(spellSlots) => update({ spellSlots })}
                />
              </div>
              <div>
                <SectionTitle>Spells</SectionTitle>
                <SpellsSection
                  spells={character.spells}
                  classes={character.classes}
                  character={character}
                  onChange={(spells) => update({ spells })}
                />
              </div>
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="inventory">
            <Stack gap="md">
              <div>
                <SectionTitle>Currency</SectionTitle>
                <CurrencySection
                  currency={character.currency}
                  onChange={(currency) => update({ currency })}
                />
              </div>
              <div>
                <SectionTitle>Inventory</SectionTitle>
                <InventorySection
                  items={character.items}
                  attunementSlots={character.attunementSlots}
                  onChange={(items) => update({ items })}
                  onAttunementChange={(attunementSlots) => update({ attunementSlots })}
                />
              </div>
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="features">
            <SectionTitle>Features &amp; Traits</SectionTitle>
            <FeaturesSection
              classes={character.classes}
              level={character.level}
              raceId={character.raceId}
              raceName={character.raceName}
              backgroundId={character.backgroundId}
              feats={character.feats}
              onFeatsChange={(feats) => update({ feats })}
              featureChoices={character.featureChoices}
              onFeatureChoicesChange={(featureChoices) => update({ featureChoices })}
            />
          </Tabs.Panel>

          <Tabs.Panel value="notes">
            {sheet.draftScope && <NotesSection sheet={sheet} active={activeTab === 'notes'} focused={focused} onWritingFocus={() => setWritingFocus(true)} openRequest={notesOpen} />}
          </Tabs.Panel>

          <Tabs.Panel value="about">
            <Stack gap="md">
              <div>
                <SectionTitle>Character Details</SectionTitle>
                <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="md">
                  <Select
                    label="Edition"
                    data={[
                      { value: 'one', label: '2024' },
                      { value: 'classic', label: '2014' },
                    ]}
                    value={character.edition}
                    onChange={(v) => update({ edition: (v ?? 'one') as 'one' | 'classic' })}
                    size="xs"
                  />
                  <NumberInput
                    label="XP"
                    value={character.xp ?? 0}
                    onChange={(v) => update({ xp: numOrDefault(v, 0) })}
                    min={0}
                    size="xs"
                  />
                  <TextInput
                    label="Alignment"
                    value={character.alignment ?? ''}
                    onChange={(e) => update({ alignment: e.currentTarget.value })}
                    size="xs"
                  />
                  <TextInput
                    label="Player"
                    value={character.playerName ?? ''}
                    onChange={(e) => update({ playerName: e.currentTarget.value })}
                    size="xs"
                  />
                </SimpleGrid>
              </div>
              <div>
                <SectionTitle>Personality</SectionTitle>
                <PersonalitySection
                  personalityTraits={character.personalityTraits}
                  ideals={character.ideals}
                  bonds={character.bonds}
                  flaws={character.flaws}
                  onChange={(field, value) => update({ [field]: value })}
                />
              </div>
              <div>
                <SectionTitle>Appearance</SectionTitle>
                <AppearanceSection
                  appearance={character.appearance}
                  portraitUrl={character.portraitUrl}
                  onChange={(appearance) => update({ appearance })}
                  onPortraitChange={(portraitUrl) => update({ portraitUrl })}
                />
              </div>
              <div>
                <SectionTitle>Backstory &amp; Allies</SectionTitle>
                <BackstorySection
                  backstory={character.backstory}
                  alliesAndOrganizations={character.alliesAndOrganizations}
                  onChange={(field, value) => update({ [field]: value })}
                />
              </div>
              <div>
                <SectionTitle>Proficiencies &amp; Languages</SectionTitle>
                <ProficienciesSection
                  armorProficiencies={character.armorProficiencies}
                  weaponProficiencies={character.weaponProficiencies}
                  toolProficiencies={character.toolProficiencies}
                  languages={character.languages}
                  onChange={(field, values) => update({ [field]: values })}
                />
              </div>
            </Stack>
          </Tabs.Panel>
          </div>
          {inlineDetails && <aside className={styles.rail} aria-label={railView === 'journal' ? 'Session journal' : 'Character vitals'}>
            <SegmentedControl
              fullWidth size="xs" className={styles.railSwitch} aria-label="Right panel"
              value={railView} onChange={(value) => setRailView(value as RailView)}
              data={[{ value: 'vitals', label: 'Vitals' }, { value: 'journal', label: 'Journal' }]}
            />
            <div hidden={railView !== 'vitals'}><CharacterDetails {...details} placement="right" /></div>
            {railView === 'journal' && <JournalRail notes={character.notes} scope={sheet.draftScope} onNotesChange={(notes) => update({ notes })} onOpen={openInNotes} />}
          </aside>}
          {!wide && activeTab !== 'notes' && !focused && <Button
            className={styles.captureFab} color="gold" radius="xl" leftSection={<IconPlus size={18} />}
            aria-haspopup="dialog" onClick={() => setCaptureOpen(true)}
          >Note</Button>}
          </div>
          <div className={styles.recovery}><SaveRecoveryPanel sheet={sheet} /></div>
        </Tabs>
        </div>
      </div>

      <Drawer
        opened={captureOpen} onClose={() => setCaptureOpen(false)} position="bottom" size="auto"
        title="Session journal" classNames={{ content: styles.captureSheet }} closeButtonProps={{ 'aria-label': 'Close journal capture' }}
      >
        <JournalRail notes={character.notes} scope={sheet.draftScope} onNotesChange={(notes) => update({ notes })} onOpen={openInNotes} onCaptured={() => setCaptureOpen(false)} autoFocus />
      </Drawer>

      {/* Passphrase modal for new sheets */}
      <ClassesEditor character={character} onChange={update} opened={editClasses} onClose={() => setEditClasses(false)} />
      <Modal
        opened={passphraseOpen}
        onClose={() => setPassphraseOpen(false)}
        title="Set a Passphrase"
        centered
        styles={{
          content: { backgroundColor: 'var(--mantine-color-dark-7)' },
          header: { backgroundColor: 'var(--mantine-color-dark-7)' },
        }}
      >
        <Stack gap="md">
          <Text size="sm" c="ash.5">
            Set a passphrase to protect this character (optional).
          </Text>
          <PasswordInput
            label="Passphrase"
            placeholder="At least 4 characters"
            value={passphrase}
            onChange={(e) => setPassphrase(e.currentTarget.value)}
          />
          <PasswordInput
            label="Confirm Passphrase"
            placeholder="Repeat your passphrase"
            value={passphraseConfirm}
            onChange={(e) => setPassphraseConfirm(e.currentTarget.value)}
          />
          {passphraseError && (
            <Text size="sm" c="bloodRed">{passphraseError}</Text>
          )}
          <Group grow>
            <Button variant="default" onClick={() => handleCreateWithPassphrase(true)}>
              Skip
            </Button>
            <Button color="gold" onClick={() => handleCreateWithPassphrase(false)}>
              Create
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Container>
  );
}
