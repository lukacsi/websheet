import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { notifications } from '@mantine/notifications';
import { ClientResponseError } from 'pocketbase';
import {
  adoptCharacterWriteBase,
  createRecord,
  fetchCharacterRecord,
  fetchOne,
  updateRecord,
} from '@/api/pocketbase';
import { lookupEntity } from '@/api/wiki';
import type { Character, CharacterFeat, Skill } from '@/types';
import { abilityModifier } from '@/types';
import { proficiencyBonus as calcProfBonus, calculateArmoredAc } from '@/utils/derived-stats';
import { useClasses, useSubclasses } from '@/hooks/useClasses';
import { useRaces } from '@/hooks/useRaces';
import { useBackgrounds } from '@/hooks/useBackgrounds';
import { useItems } from '@/hooks/useItems';
import { editClassRows, replaceClass, restSpellSlots } from '@/utils/multiclass-sheet';
import { addRecentCharacter } from '@/utils/recent-characters';
import {
  deserializeCharacter,
  downloadJson,
  exportCharacter,
} from '@/utils/character-import';
import {
  CharacterPersistenceController,
  mergeExplicitPassphrase,
  type SaveStatus,
} from '@/utils/character-persistence';
import {
  characterDraftScope,
  characterFingerprint,
  clearDraft,
  clearDraftAtKey,
  createNewDraftScope,
  draftFingerprint,
  draftKey,
  draftScopeLabel,
  getDraftWriterId,
  isDraftBaseChanged,
  migrateDraft,
  readDraft,
  resolveDraftStorages,
  sanitizeDraftCharacter,
  writeDraft,
  type DraftEnvelope,
  type DraftScope,
  type DraftStorageKind,
  type DraftStorages,
} from '@/utils/character-draft';
import { listCharacterDrafts } from '@/utils/character-draft-discovery';

const DEFAULT_CHARACTER: Character = {
  name: '',
  edition: 'one',
  raceId: '',
  raceName: '',
  backgroundId: '',
  backgroundName: '',
  classes: [],
  alignment: '',
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  hp: 10,
  maxHp: 10,
  tempHp: 0,
  ac: 10,
  speed: { walk: 30 },
  initiative: 0,
  proficiencyBonus: 2,
  deathSaves: { successes: 0, failures: 0 },
  hitDice: [],
  conditions: [],
  exhaustionLevel: 0,
  savingThrowProficiencies: [],
  skillProficiencies: [],
  skillExpertise: [],
  armorProficiencies: [],
  weaponProficiencies: [],
  toolProficiencies: [],
  languages: ['Common'],
  spellcastingAbility: undefined,
  spellSlots: { max: [], used: [] },
  spells: [],
  items: [],
  currency: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 },
  attunementSlots: 3,
  attacks: [],
  actionUsed: false,
  bonusActionUsed: false,
  reactionUsed: false,
  movementUsed: 0,
  pinnedCombatFeatures: [],
  pinnedCombatSpells: [],
  featureIds: [],
  featureChoices: {},
  feats: [],
  resources: [],
  personalityTraits: '',
  ideals: '',
  bonds: '',
  flaws: '',
  appearance: { age: '', height: '', weight: '', eyes: '', skin: '', hair: '' },
  backstory: '',
  alliesAndOrganizations: '',
  additionalFeaturesAndTraits: '',
  level: 1,
  xp: 0,
  inspiration: false,
  notes: { entries: [], general: '' },
};

function saveFailureMessage(err: unknown): { title: string; message: string } {
  if (err instanceof ClientResponseError && (err.status === 409 || err.status === 428)) {
    const data = err.data as { message?: unknown } | null;
    return {
      title: 'Save conflict',
      message:
        typeof data?.message === 'string'
          ? data.message
          : 'This character changed since it was loaded. Local edits in this tab are preserved; reload after copying anything you need to keep.',
    };
  }
  return {
    title: 'Save failed',
    message: err instanceof Error ? err.message : 'Unknown error',
  };
}

function characterFromRecord(raw: Character): Character {
  const clean = Object.fromEntries(Object.entries(raw).filter(([, value]) => value != null));
  return deserializeCharacter({
    ...DEFAULT_CHARACTER,
    ...clean,
  } as unknown as Record<string, unknown>);
}

export interface DraftRecoveryView {
  character: Character;
  savedAt: string;
  revision: number;
  scope: string;
  owner: string | null;
  key: string;
  storage: DraftStorageKind;
  recordId: string | null;
  fingerprint: string;
  baseChanged: boolean;
  json: string;
}

function recoveryView(
  draft: DraftEnvelope,
  baseChanged: boolean,
  key: string,
  storage: DraftStorageKind,
  recordId: string | null,
): DraftRecoveryView {
  return {
    character: draft.character,
    savedAt: draft.savedAt,
    revision: draft.revision,
    scope: draft.scope,
    owner: draft.owner || null,
    key,
    storage,
    recordId,
    fingerprint: draftFingerprint(draft),
    baseChanged,
    json: exportCharacter(draft.character),
  };
}

export function useCharacterSheet(id: string | undefined) {
  const navigate = useNavigate();
  const isNew = id === 'new';

  const characterRef = useRef<Character>(DEFAULT_CHARACTER);
  const [character, setCharacter] = useState<Character>(DEFAULT_CHARACTER);
  const [loading, setLoading] = useState(!isNew);
  const [loadError, setLoadError] = useState<'not-found' | 'unavailable' | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [savedId, setSavedId] = useState<string | undefined>(isNew ? undefined : id);
  const savedIdRef = useRef(savedId);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>({
    state: isNew ? 'dirty' : 'saved',
    revision: 0,
    savedRevision: 0,
    savedId: isNew ? null : (id ?? null),
  });
  const [lastSavedCharacter, setLastSavedCharacter] = useState<Character | null>(null);
  const [draftRecovery, setDraftRecovery] = useState<DraftRecoveryView | null>(null);
  const draftScopeRef = useRef<DraftScope | null>(null);
  const [draftScope, setDraftScope] = useState<string | null>(
    isNew || !id ? null : draftScopeLabel(characterDraftScope(id, '')),
  );
  const draftStoragesRef = useRef<DraftStorages>({ local: null, session: null });
  const localCreatedIdRef = useRef<string | null>(null);
  const routeKeyRef = useRef<string | null>(isNew ? 'new' : (id ?? null));
  const controllerRef = useRef<CharacterPersistenceController | null>(null);

  // eslint-disable-next-line react-hooks/refs -- callbacks execute from timers/events, not render
  const [controller] = useState(() => new CharacterPersistenceController(DEFAULT_CHARACTER, {
    save: async (request) => {
      if (request.recordId) {
        await updateRecord('characters', request.recordId, request.payload);
        return { id: request.recordId };
      }
      const created = await createRecord<Character>('characters', request.payload);
      if (!created.id) throw new Error('Created character is missing its id');
      return { id: created.id };
    },
    onStatus: (status) => setSaveStatus(status),
    onFailure: (_kind, error) => {
      const failure = saveFailureMessage(error);
      notifications.hide('character-save-error');
      notifications.show({
        id: 'character-save-error',
        title: failure.title,
        message: failure.message,
        color: 'red',
      });
    },
    onSaved: (snapshot) => {
      setLastSavedCharacter(sanitizeDraftCharacter(snapshot.character));
      addRecentCharacter({
        id: snapshot.id,
        name: snapshot.character.name,
        raceName: snapshot.character.raceName,
        classes: snapshot.character.classes.map((row) => ({
          className: row.className,
          level: row.level,
        })),
        level: snapshot.character.level,
      });
    },
    onCreated: (createdId) => {
      savedIdRef.current = createdId;
      setSavedId(createdId);
      localCreatedIdRef.current = createdId;
      routeKeyRef.current = createdId;
      const latest = { ...characterRef.current, id: createdId };
      characterRef.current = latest;
      setCharacter(latest);
      const scope = draftScopeRef.current;
      const writerId = scope?.kind === 'new'
        ? scope.tabId
        : getDraftWriterId(draftStoragesRef.current).writerId;
      if (scope) {
        const migrated = migrateDraft(scope, createdId, draftStoragesRef.current);
        if (migrated.warning) controllerRef.current?.setDraftWarning(migrated.warning);
      }
      const nextScope = characterDraftScope(createdId, writerId);
      draftScopeRef.current = nextScope;
      setDraftScope(draftScopeLabel(nextScope));
      navigate(`/character/${createdId}`, { replace: true });
    },
    writeDraft: (nextCharacter, meta) => {
      const scope = draftScopeRef.current;
      if (!scope) {
        return { ok: false, warning: 'Draft scope is not ready; changes remain in this tab only.' };
      }
      return writeDraft(scope, nextCharacter, meta, draftStoragesRef.current);
    },
    clearDraft: (revision) => {
      const scope = draftScopeRef.current;
      return scope
        ? clearDraft(scope, revision, draftStoragesRef.current)
        : { ok: true, cleared: false };
    },
    isConflict: (error) =>
      error instanceof ClientResponseError && (error.status === 409 || error.status === 428),
  }));
  // eslint-disable-next-line react-hooks/refs -- same controller is used by callbacks outside render
  controllerRef.current = controller;

  // PB-backed dropdown data
  const { classes } = useClasses();
  const { races } = useRaces();
  const { backgrounds } = useBackgrounds();

  // Subclass dropdown data
  const currentClass = classes.find((c) => c.id === character.classes[0]?.classId);
  const { subclasses } = useSubclasses(currentClass?.name, currentClass?.source);
  const subclassSelectData = subclasses.map((sc) => ({
    value: sc.id,
    label: `${sc.name} (${sc.source})`,
  }));

  // Build race select data including subraces
  const raceSelectData = races.flatMap((r) => {
    const base = { value: r.id, label: `${r.name} (${r.source})` };
    const subs = Array.isArray(r.subraces) ? r.subraces : [];
    if (subs.length > 0) {
      return [
        base,
        ...subs.map((sr) => ({
          value: `${r.id}::${sr.name}`,
          label: `${sr.name} (${r.name})`,
        })),
      ];
    }
    return [base];
  });
  const classSelectData = classes.map((c) => ({ value: c.id, label: `${c.name} (${c.source})` }));
  const bgSelectData = backgrounds.map((b) => ({ value: b.id, label: `${b.name} (${b.source})` }));

  // Load or initialize the active record; old generations are suspended first.
  useEffect(() => {
    const storages = resolveDraftStorages();
    draftStoragesRef.current = storages;
    routeKeyRef.current = isNew ? 'new' : (id ?? null);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- route/retry starts a new server read and clears its prior error
    setLoadError(null);

    if (isNew) {
      controller.suspend();
      const { scope, warning } = createNewDraftScope(storages);
      draftScopeRef.current = scope;
      setDraftScope(draftScopeLabel(scope));
      const stored = readDraft(scope, storages);
      const next = DEFAULT_CHARACTER;
      characterRef.current = next;
      setCharacter(next);
      savedIdRef.current = undefined;
      setSavedId(undefined);
      localCreatedIdRef.current = null;
      setLastSavedCharacter(null);
      setDraftRecovery(null);
      controller.resetLocal(next, 0);
      if (stored.status === 'valid') {
        setDraftRecovery(recoveryView(stored.draft, false, draftKey(scope), 'session', null));
      }
      const draftWarning =
        warning ??
        (stored.status === 'invalid' || stored.status === 'unavailable'
          ? stored.warning
          : undefined);
      if (draftWarning) controller.setDraftWarning(draftWarning);
      setLoading(false);
      return;
    }

    if (localCreatedIdRef.current === id) {
      setDraftRecovery(null);
      setLoading(false);
      return;
    }
    localCreatedIdRef.current = null;
    const writer = getDraftWriterId(storages);
    const scope = characterDraftScope(id!, writer.writerId);
    draftScopeRef.current = scope;
    setDraftScope(draftScopeLabel(scope));
    controller.suspend();
    setDraftRecovery(null);
    let cancelled = false;
    setLoading(true);

    fetchCharacterRecord<Character>(id!)
      .then(({ record, etag }) => {
        if (cancelled) return;
        if (!record.id) throw new Error('Character record is missing its id');
        const recordId = record.id;
        const merged = characterFromRecord(record);
        characterRef.current = merged;
        setCharacter(merged);
        setSavedId(recordId);
        savedIdRef.current = recordId;
        setLastSavedCharacter(sanitizeDraftCharacter(merged));
        controller.acceptServer(recordId, merged);
        adoptCharacterWriteBase(recordId, etag);

        const listing = listCharacterDrafts(recordId, storages);
        const own = listing.drafts.find((candidate) => candidate.owner === scope.writerId);
        const offered =
          own ??
          listing.drafts.find((candidate) => candidate.owner === null) ??
          listing.drafts[0];
        if (offered) {
          const baseChanged = isDraftBaseChanged(offered.draft, merged);
          const differs =
            characterFingerprint(offered.draft.character) !== characterFingerprint(merged);
          if (differs) {
            setDraftRecovery(
              recoveryView(offered.draft, baseChanged, offered.key, 'local', recordId),
            );
          } else if (own && offered.key === draftKey(scope)) {
            const cleared = clearDraft(scope, undefined, storages);
            if (!cleared.ok && cleared.warning) controller.setDraftWarning(cleared.warning);
          }
        }
        const draftWarning = listing.warning ?? writer.warning;
        if (draftWarning) controller.setDraftWarning(draftWarning);

        addRecentCharacter({
          id: recordId,
          name: merged.name,
          raceName: merged.raceName,
          classes: (merged.classes ?? []).map((row) => ({
            className: row.className,
            level: row.level,
          })),
          level: merged.level,
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        characterRef.current = DEFAULT_CHARACTER;
        setCharacter(DEFAULT_CHARACTER);
        savedIdRef.current = undefined;
        setSavedId(undefined);
        setLastSavedCharacter(null);
        controller.resetLocal(DEFAULT_CHARACTER, 0);
        controller.suspend();
        setLoadError(error instanceof ClientResponseError && error.status === 404 ? 'not-found' : 'unavailable');
        const listing = listCharacterDrafts(id!, storages);
        const own = listing.drafts.find((candidate) => candidate.owner === scope.writerId);
        const offered =
          own ??
          listing.drafts.find((candidate) => candidate.owner === null) ??
          listing.drafts[0];
        if (offered) {
          setDraftRecovery(
            recoveryView(
              offered.draft,
              offered.draft.baseFingerprint !== null,
              offered.key,
              'local',
              id!,
            ),
          );
        }
        const draftWarning = listing.warning ?? writer.warning;
        if (draftWarning) controller.setDraftWarning(draftWarning);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [id, isNew, controller, loadAttempt]);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!controller.hasPending()) return;
      event.preventDefault();
      (event as unknown as { returnValue: string }).returnValue = '';
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && controller.hasPending()) {
        void controller.flush();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      controller.suspend();
    };
  }, [controller]);

  const save = useCallback((char?: Character) => {
    const merged = mergeExplicitPassphrase(characterRef.current, char);
    if (merged !== characterRef.current) {
      characterRef.current = merged;
      setCharacter(merged);
      controller.change(merged);
    }
    return controller.saveNow(true);
  }, [controller]);

  const retrySave = useCallback(() => controller.retry(), [controller]);
  const flushSave = useCallback(() => controller.flush(), [controller]);

  function update(partial: Partial<Character>) {
    const routeKey = routeKeyRef.current;
    const currentId = characterRef.current.id;
    if (routeKey === 'new' && currentId) return;
    if (routeKey && routeKey !== 'new' && currentId && currentId !== routeKey) return;
    const next = { ...characterRef.current, ...partial };
    characterRef.current = next;
    setCharacter(next);
    controller.change(next);
  }

  function restoreDraft() {
    if (!draftRecovery) return;
    characterRef.current = draftRecovery.character;
    setCharacter(draftRecovery.character);
    controller.restore(draftRecovery.character, draftRecovery.baseChanged);
    setDraftRecovery(null);
  }

  function discardDraft() {
    const recovery = draftRecovery;
    if (!recovery) return;
    const result = clearDraftAtKey(
      recovery.key,
      {
        owner: recovery.owner,
        revision: recovery.revision,
        savedAt: recovery.savedAt,
        fingerprint: recovery.fingerprint,
      },
      recovery.storage,
      draftStoragesRef.current,
    );
    controller.setDraftWarning(result.warning);
    setDraftRecovery(null);
  }

  function downloadDraft() {
    if (!draftRecovery) return;
    const safeName = draftRecovery.character.name.replace(/[^a-zA-Z0-9-_]/g, '_') || 'character';
    downloadJson(draftRecovery.json, `${safeName}-draft.json`);
  }

  async function reloadServer(options: { apply?: boolean } = {}) {
    const currentId = savedIdRef.current;
    if (!currentId) return { ok: false as const, reason: 'unsaved' as const };
    const startRevision = controller.getStatus().revision;
    const startSavedRevision = controller.getStatus().savedRevision;
    const startedWhileSaving = controller.isSaving();
    try {
      const { record, etag } = await fetchCharacterRecord<Character>(currentId);
      const remote = characterFromRecord(record);
      const scope = draftScopeRef.current ?? characterDraftScope(
        currentId,
        getDraftWriterId(draftStoragesRef.current).writerId,
      );
      const stored = readDraft(scope, draftStoragesRef.current);
      const changedDuringRead =
        controller.getStatus().revision !== startRevision ||
        controller.getStatus().savedRevision !== startSavedRevision ||
        startedWhileSaving ||
        controller.isSaving();
      if (savedIdRef.current !== currentId) {
        return { ok: false as const, reason: 'stale' as const };
      }
      if (
        changedDuringRead ||
        ((controller.hasPending() || draftRecovery) && !options.apply)
      ) {
        if (stored.status === 'valid') {
          setDraftRecovery(
            recoveryView(
              stored.draft,
              isDraftBaseChanged(stored.draft, remote),
              draftKey(scope),
              'local',
              currentId,
            ),
          );
        }
        return { ok: true as const, applied: false as const, reason: 'local_changes' as const, remote };
      }

      characterRef.current = remote;
      setCharacter(remote);
      controller.acceptServer(currentId, remote);
      setLastSavedCharacter(sanitizeDraftCharacter(remote));
      adoptCharacterWriteBase(currentId, etag);
      if (stored.status === 'valid' || stored.status === 'invalid') {
        const cleared = clearDraft(scope, undefined, draftStoragesRef.current);
        if (!cleared.ok && cleared.warning) controller.setDraftWarning(cleared.warning);
      }
      setDraftRecovery(null);
      return { ok: true as const, applied: true as const, remote };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Reload failed';
      notifications.show({ title: 'Reload failed', message, color: 'red' });
      return { ok: false as const, reason: 'error' as const, message };
    }
  }

  // Dropdown change handlers
  function handleRaceChange(value: string | null) {
    if (!value) {
      update({ raceId: '', raceName: '', subraceId: undefined, subraceName: undefined });
      return;
    }
    if (value.includes('::')) {
      const [raceId, subraceName] = value.split('::');
      const race = races.find((r) => r.id === raceId);
      if (!race) return;
      update({
        raceId,
        raceName: race.name,
        subraceId: subraceName,
        subraceName,
        speed: race.speed ?? { walk: 30 },
        languages: [...new Set([...(race.languages ?? [])])],
      });
    } else {
      const race = races.find((r) => r.id === value);
      if (!race) return;
      update({
        raceId: value,
        raceName: race.name,
        subraceId: undefined,
        subraceName: undefined,
        speed: race.speed ?? { walk: 30 },
        languages: [...new Set([...(race.languages ?? [])])],
      });
    }
  }

  function handleClassChange(classId: string | null) {
    const cls = classes.find((c) => c.id === classId);
    const current = characterRef.current;
    const first = current.classes[0] ?? { classId: '', className: '', level: current.level, rowId: crypto.randomUUID() };
    const rows = cls ? [replaceClass(first, cls), ...current.classes.slice(1)] : current.classes.slice(1);
    update(editClassRows(current, rows));
  }

  function handleSubclassChange(subclassId: string | null) {
    const current = characterRef.current;
    const sc = subclasses.find((sub) => sub.id === subclassId);
    update({ classes: current.classes.map((row, index) => index === 0
      ? { ...row, subclassId: sc?.id, subclassName: sc?.name } : row) });
  }

  async function handleBackgroundChange(bgId: string | null) {
    const oldBg = backgrounds.find((b) => b.id === character.backgroundId);
    const oldSkills = new Set((oldBg?.skillProficiencies ?? []).map((s) => s.toLowerCase()));
    const oldTools = new Set(oldBg?.toolProficiencies ?? []);
    const oldLangs = new Set(oldBg?.languages ?? []);

    const baseSkills = character.skillProficiencies.filter((s) => !oldSkills.has(s));
    const baseTools = character.toolProficiencies.filter((t) => !oldTools.has(t));
    const baseLangs = character.languages.filter((l) => !oldLangs.has(l));
    const baseFeats = character.feats.filter((f) => f.source !== 'background');

    const newBg = backgrounds.find((b) => b.id === bgId);
    if (newBg) {
      const bgFeats: CharacterFeat[] = [];
      const bgRecord = await fetchOne<{ feats: string[] }>('backgrounds', bgId!);
      if (bgRecord.feats?.length) {
        for (const featRef of bgRecord.feats) {
          const [nameAndSpec, featSource] = featRef.split('|');
          const baseName = nameAndSpec.split(';')[0].trim();
          const titleName = baseName.replace(/\b\w/g, (c: string) => c.toUpperCase());
          const record = await lookupEntity('feat', titleName, featSource?.toUpperCase() || undefined);
          bgFeats.push({
            featId: record?.id as string ?? '',
            name: record?.name as string ?? titleName,
            source: 'background',
          });
        }
      }

      update({
        backgroundId: bgId ?? '',
        backgroundName: newBg.name,
        skillProficiencies: [
          ...new Set([
            ...baseSkills,
            ...(newBg.skillProficiencies ?? []).map((s) => s.toLowerCase() as Skill),
          ]),
        ],
        toolProficiencies: [
          ...new Set([
            ...baseTools,
            ...(newBg.toolProficiencies ?? []),
          ]),
        ],
        languages: [
          ...new Set([
            ...baseLangs,
            ...(newBg.languages ?? []),
          ]),
        ],
        feats: [...baseFeats, ...bgFeats],
      });
    } else {
      update({
        backgroundId: '',
        backgroundName: '',
        skillProficiencies: baseSkills as Skill[],
        toolProficiencies: baseTools,
        languages: baseLangs,
        feats: baseFeats,
      });
    }
  }

  // Rest actions
  function shortRest() {
    update({
      spellSlots: restSpellSlots(character.spellSlots, 'short'),
      resources: character.resources.map((r) =>
        r.resetsOn === 'short' ? { ...r, used: 0 } : r
      ),
    });
    notifications.show({ title: 'Short Rest', message: 'Pact slots and short-rest resources recovered; shared slots unchanged', color: 'teal' });
  }

  function longRest() {
    const halfHitDice = Math.max(1, Math.floor(character.level / 2));
    update({
      hp: character.maxHp,
      tempHp: 0,
      deathSaves: { successes: 0, failures: 0 },
      exhaustionLevel: Math.max(0, character.exhaustionLevel - 1),
      conditions: character.exhaustionLevel > 1
        ? character.conditions.filter((c) => c === 'exhaustion')
        : [],
      hitDice: character.hitDice.map((hd) => ({
        ...hd,
        used: Math.max(0, hd.used - halfHitDice),
      })),
      spellSlots: restSpellSlots(character.spellSlots, 'long'),
      resources: character.resources.map((r) =>
        r.resetsOn === 'short' || r.resetsOn === 'long' || r.resetsOn === 'dawn'
          ? { ...r, used: 0 }
          : r
      ),
    });
    notifications.show({ title: 'Long Rest', message: 'HP restored, spell slots and resources recovered', color: 'teal' });
  }

  // Calculated values
  const calcInitiative = abilityModifier(character.abilities.dex);
  const calcProfBonusVal = calcProfBonus(character.level);

  // AC calculation from equipped items
  const { items: allItems } = useItems();
  const calcAc = useMemo(() => {
    const equippedWithData = character.items
      .filter((i) => i.equipped)
      .map((i) => {
        const itemData = allItems.find((d) => d.id === i.itemId);
        return {
          ...i,
          itemData: itemData ? { ac: itemData.ac, type: itemData.type } : undefined,
        };
      });
    const className = character.classes?.[0]?.className || currentClass?.name;
    return calculateArmoredAc(equippedWithData, character.abilities, className);
  }, [character.items, character.abilities, character.classes, allItems, currentClass]);

  const dirty = controller.hasPending();
  const lastSavedFingerprint = lastSavedCharacter
    ? characterFingerprint(lastSavedCharacter)
    : null;

  return {
    character,
    update,
    loading,
    loadError,
    retryLoad: () => setLoadAttempt((attempt) => attempt + 1),
    dirty,
    savedId,
    save,
    saveStatus,
    draftWarning: saveStatus.draftWarning,
    lastSavedRevision: saveStatus.savedRevision,
    lastSavedCharacter,
    lastSavedFingerprint,
    draftScope,
    draftRecovery,
    restoreDraft,
    discardDraft,
    downloadDraft,
    reloadServer,
    retrySave,
    flushSave,
    raceSelectData,
    classSelectData,
    bgSelectData,
    subclassSelectData,
    currentClass,
    handleRaceChange,
    handleClassChange,
    handleSubclassChange,
    handleBackgroundChange,
    shortRest,
    longRest,
    calcInitiative,
    calcProfBonusVal,
    calcAc,
  };
}
