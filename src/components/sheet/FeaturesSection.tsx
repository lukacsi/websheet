import { useMemo, useEffect, useState } from 'react';
import { Stack, Text, Loader, TextInput, Divider, Checkbox } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import type { CharacterClass, CharacterFeat, Entry } from '@/types';
import { fetchOne } from '@/api/pocketbase';
import { useOwnClassFeatures } from '@/hooks/useMulticlassCatalog';
import { selectedOptionalFeatures } from '@/utils/multiclass-sheet';
import { useFeats } from '@/hooks/useFeats';
import {
  isSubclassPlaceholder,
  collectOptionFeatureNames,
  extractEntryText,
} from '@/utils/features';
import type { RaceTraits, BackgroundFeature } from './features/types';
import { RaceTraitsAccordion } from './features/RaceTraitsAccordion';
import { BackgroundFeatureAccordion } from './features/BackgroundFeatureAccordion';
import { ClassFeaturesAccordion } from './features/ClassFeaturesAccordion';
import { FeatListAccordion } from './features/FeatListAccordion';

interface Props {
  classes: CharacterClass[];
  level: number;
  raceId: string;
  raceName: string;
  backgroundId: string;
  feats: CharacterFeat[];
  onFeatsChange: (feats: CharacterFeat[]) => void;
  featureChoices: Record<string, string[]>;
  onFeatureChoicesChange: (choices: Record<string, string[]>) => void;
}

export function FeaturesSection({
  classes,
  raceId,
  raceName,
  backgroundId,
  feats,
  onFeatsChange,
  featureChoices,
  onFeatureChoicesChange,
}: Props) {
  const chosen = selectedOptionalFeatures(featureChoices);
  const { features: classFeatures, optional, loading, error } = useOwnClassFeatures(classes, chosen);
  const [raceTraits, setRaceTraits] = useState<RaceTraits | null>(null);
  const [bgFeature, setBgFeature] = useState<BackgroundFeature | null>(null);
  const [search, setSearch] = useState('');

  const { feats: allFeats, loading: featsLoading } = useFeats();

  // Fetch race traits
  useEffect(() => {
    let cancelled = false;

    (raceId ? fetchOne<{ name: string; traits: Entry[] }>('races', raceId) : Promise.resolve(null))
      .then((data) => {
        if (!cancelled) setRaceTraits(data?.traits?.length ? { name: data.name, traits: data.traits } : null);
      })
      .catch(() => { if (!cancelled) setRaceTraits(null); });

    return () => { cancelled = true; };
  }, [raceId]);

  // Fetch background feature
  useEffect(() => {
    let cancelled = false;

    (backgroundId ? fetchOne<{ name: string; feature: { name: string; entries: Entry[] } }>('backgrounds', backgroundId) : Promise.resolve(null))
      .then((data) => {
        if (cancelled) return;
        setBgFeature(data ? {
          name: data.name,
          featureName: data.feature?.name ?? '',
          featureEntries: data.feature?.entries ?? [],
        } : null);
      })
      .catch(() => { if (!cancelled) setBgFeature(null); });

    return () => { cancelled = true; };
  }, [backgroundId]);

  // Filter out sub-features referenced in parent options blocks
  const optionFeatureNames = useMemo(
    () => collectOptionFeatureNames(classFeatures),
    [classFeatures],
  );

  const visibleFeatures = useMemo(
    () => classFeatures.filter((f) => !isSubclassPlaceholder(f) && !optionFeatureNames.has(f.name)),
    [classFeatures, optionFeatureNames],
  );

  // Search filtering
  const q = search.toLowerCase();
  const filteredFeatures = useMemo(
    () => q ? visibleFeatures.filter((f) =>
      f.name.toLowerCase().includes(q) || extractEntryText(f.entries).toLowerCase().includes(q)
    ) : visibleFeatures,
    [visibleFeatures, q],
  );
  const showRace = !q || (raceTraits?.name ?? '').toLowerCase().includes(q)
    || (raceTraits ? extractEntryText(raceTraits.traits).toLowerCase().includes(q) : false);
  const showBg = !q || (bgFeature?.featureName ?? '').toLowerCase().includes(q)
    || (bgFeature ? extractEntryText(bgFeature.featureEntries).toLowerCase().includes(q) : false);

  const hasContent = visibleFeatures.length > 0 || raceTraits || bgFeature || feats.length > 0;

  return (
    <Stack gap="xs">
      {hasContent && (
        <TextInput
          placeholder="Search features..."
          size="xs"
          leftSection={<IconSearch size={14} />}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
        />
      )}

      {loading && <Loader size="sm" />}
      {error && <Text c="bloodRed">{error}</Text>}
      {optional.length > 0 && <details><summary>Optional / supplemental features — not granted unless selected</summary><Text size="xs">The legacy catalogue omits variant flags. Base features from another source are conservatively advisory too; select only the options your table uses.</Text><Stack gap="xs" mt="xs">
        {optional.map((feature) => <div key={feature.id}><Checkbox label={`${feature.className} ${feature.level}: ${feature.name} (${feature.source})`} checked={chosen.includes(feature.id ?? '')}
          onChange={(event) => onFeatureChoicesChange({ ...featureChoices, 'multiclass:optional-features': event.currentTarget.checked ? [...chosen, feature.id ?? ''] : chosen.filter((id) => id !== feature.id) })} />
          <Text size="xs">{extractEntryText(feature.entries)}</Text></div>)}
      </Stack></details>}

      {!loading && !hasContent && (
        <Text size="sm" c="parchment.6">Select a class, race, or background to see features.</Text>
      )}

      {raceTraits && showRace && (
        <RaceTraitsAccordion
          raceTraits={raceTraits}
          raceName={raceName}
          featureChoices={featureChoices}
          onFeatureChoicesChange={onFeatureChoicesChange}
        />
      )}

      {bgFeature && showBg && bgFeature.featureName && (
        <>
          {raceTraits && showRace && <Divider color="parchment.8" />}
          <BackgroundFeatureAccordion bgFeature={bgFeature} />
        </>
      )}

      {filteredFeatures.length > 0 && (
        <>
          {((raceTraits && showRace) || (bgFeature && showBg && bgFeature.featureName)) && (
            <Divider label="Class Features" labelPosition="left" color="parchment.8" styles={{ label: { color: 'var(--mantine-color-parchment-6)', fontSize: 11 } }} />
          )}
          <ClassFeaturesAccordion
            features={filteredFeatures}
            featureChoices={featureChoices}
            onFeatureChoicesChange={onFeatureChoicesChange}
          />
        </>
      )}

      {((raceTraits && showRace) || (bgFeature && showBg) || filteredFeatures.length > 0) && (
        <Divider label="Feats" labelPosition="left" color="parchment.8" styles={{ label: { color: 'var(--mantine-color-parchment-6)', fontSize: 11 } }} />
      )}
      <FeatListAccordion
        feats={q ? feats.filter((f) => f.name.toLowerCase().includes(q)) : feats}
        onFeatsChange={onFeatsChange}
        allFeats={allFeats}
        featsLoading={featsLoading}
      />
    </Stack>
  );
}
