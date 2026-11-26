import {
  IconUsers, IconFlag, IconMapPin, IconCoin, IconNotes, IconBook,
} from '@tabler/icons-react';
import type { NoteEntryType } from '@/types/character';

export interface NoteTypeConfig {
  icon: typeof IconNotes;
  color: string;
  label: string;
  plural: string;
}

export const NOTE_TYPE_CONFIG: Record<NoteEntryType, NoteTypeConfig> = {
  note:     { icon: IconNotes,  color: 'parchment', label: 'Note',     plural: 'Notes' },
  npc:      { icon: IconUsers,  color: 'inkBrown',   label: 'NPC',      plural: 'NPCs' },
  quest:    { icon: IconFlag,   color: 'gold',       label: 'Quest',    plural: 'Quests' },
  location: { icon: IconMapPin, color: 'moss',       label: 'Location', plural: 'Places' },
  loot:     { icon: IconCoin,   color: 'amber',      label: 'Loot',     plural: 'Loot' },
  session:  { icon: IconBook,   color: 'bloodRed',   label: 'Session',  plural: 'Sessions' },
};

export const ALL_NOTE_TYPES: NoteEntryType[] = ['npc', 'quest', 'location', 'loot', 'note', 'session'];
