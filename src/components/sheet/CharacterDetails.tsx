import type { ComponentProps } from 'react';
import { Button, Tabs } from '@mantine/core';
import { AbilityBlock } from './AbilityBlock';
import { SkillsSection } from './SkillsSection';
import { CombatSidebar } from './CombatSidebar';
import { ConditionsSection } from './ConditionsSection';
import { SensesSection } from './SensesSection';
import { HitDiceSection } from './HitDiceSection';
import { DeathSavesSection } from './DeathSavesSection';
import { SectionTitle } from './SectionTitle';

export type CharacterDetailsProps = ComponentProps<typeof CombatSidebar>;

export function CharacterDetails({ placement, ...props }: CharacterDetailsProps & { placement: 'left' | 'right' | 'drawer' }) {
  const { character, onChange, onEditClasses } = props;
  const abilities = <AbilityBlock abilities={character.abilities} savingThrowProficiencies={character.savingThrowProficiencies} level={character.level}
    onAbilitiesChange={(abilities) => onChange({ abilities })} onSavesChange={(savingThrowProficiencies) => onChange({ savingThrowProficiencies })} />;
  const skills = <SkillsSection abilities={character.abilities} proficiencies={character.skillProficiencies} expertise={character.skillExpertise} level={character.level}
    onProfChange={(skillProficiencies) => onChange({ skillProficiencies })} onExpertiseChange={(skillExpertise) => onChange({ skillExpertise })} />;
  if (placement === 'left') return <><SectionTitle>Abilities &amp; saves</SectionTitle>{abilities}<SectionTitle>Skills</SectionTitle>{skills}</>;

  const vitals = <>
    <CombatSidebar {...props} />
    <SectionTitle>Conditions &amp; exhaustion</SectionTitle>
    <ConditionsSection conditions={character.conditions} edition={character.edition} exhaustionLevel={character.exhaustionLevel} onChange={(conditions) => onChange({ conditions })} onExhaustionChange={(exhaustionLevel) => onChange({ exhaustionLevel })} />
    <SectionTitle>Senses</SectionTitle><SensesSection abilities={character.abilities} skillProficiencies={character.skillProficiencies} level={character.level} />
    <SectionTitle>Hit dice</SectionTitle><HitDiceSection hitDice={character.hitDice} onChange={(hitDice) => onChange({ hitDice })} />
    <SectionTitle>Death saves</SectionTitle><DeathSavesSection deathSaves={character.deathSaves} onChange={(deathSaves) => onChange({ deathSaves })} />
    <Button mt="sm" variant="light" onClick={onEditClasses}>Edit / repair classes &amp; levels</Button>
  </>;
  if (placement === 'right') return <><SectionTitle>Vitals</SectionTitle>{vitals}</>;
  return <Tabs defaultValue="vitals" keepMounted>
    <Tabs.List mb="md" aria-label="Character details"><Tabs.Tab value="vitals">Vitals</Tabs.Tab><Tabs.Tab value="abilities">Abilities &amp; saves</Tabs.Tab><Tabs.Tab value="skills">Skills</Tabs.Tab></Tabs.List>
    <Tabs.Panel value="vitals">{vitals}</Tabs.Panel>
    <Tabs.Panel value="abilities">{abilities}</Tabs.Panel>
    <Tabs.Panel value="skills">{skills}</Tabs.Panel>
  </Tabs>;
}
