import { useEffect, useRef } from 'react';
import {
  IconTrash, IconPlus, IconDots,
} from '@tabler/icons-react';
import type { NoteEntry, NoteEntryType } from '@/types/character';
import { NOTE_TYPE_CONFIG } from './notes-types';
import styles from './RadialMenu.module.css';

const TYPE_TARGETS: { type: NoteEntryType; icon: typeof IconPlus; color: string; label: string }[] =
  (Object.entries(NOTE_TYPE_CONFIG).map(([type, cfg]) => ({
    type: type as NoteEntryType,
    icon: cfg.icon,
    color: `var(--mantine-color-${cfg.color}-5)`,
    label: cfg.label,
  })));

export const RADIAL_TARGETS = TYPE_TARGETS;

interface RadialMenuProps {
  x: number;
  y: number;
  entryId: string;
  entry?: NoteEntry;
  onClose: () => void;
  onTypeChange: (type: NoteEntryType) => void;
  onDelete: () => void;
  onAddChild: () => void;
  onOpenDetail: () => void;
}

const RADIUS = 70;

export function RadialMenu({ x, y, entry, onClose, onTypeChange, onDelete, onAddChild, onOpenDetail }: RadialMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  // Reposition if near viewport edges
  const radius = RADIUS;
  const itemSize = 32;
  const totalSize = radius * 2 + itemSize;
  const left = Math.min(Math.max(x - totalSize / 2, 8), window.innerWidth - totalSize - 8);
  const top = Math.min(Math.max(y - totalSize / 2, 8), window.innerHeight - totalSize - 8);

  // Types occupy upper semicircle (10°..170°), actions occupy lower (190°..350°) — keep the two ranges disjoint or items render on top of each other.
  const typeCount = TYPE_TARGETS.length;
  const typeStartDeg = 10;
  const typeEndDeg = 170;
  const typeStep = typeCount > 1 ? (typeEndDeg - typeStartDeg) / (typeCount - 1) : 0;

  const actions = [
    { id: 'child', icon: IconPlus, label: 'Add child', color: 'var(--mantine-color-gold-5)', onClick: onAddChild },
    { id: 'detail', icon: IconDots, label: 'Open detail', color: 'var(--mantine-color-parchment-5)', onClick: onOpenDetail },
    { id: 'delete', icon: IconTrash, label: 'Delete', color: 'var(--mantine-color-bloodRed-5)', onClick: onDelete },
  ];
  const actionDegrees = [190, 270, 350];

  return (
    <div
      ref={ref}
      className={styles.radial}
      style={{ left, top, width: totalSize, height: totalSize }}
      role="menu"
      aria-label="Entry actions"
      onContextMenu={(e) => { e.preventDefault(); onClose(); }}
    >
      <div className={styles.center} style={{ width: itemSize, height: itemSize }}>
        {entry ? (
          <span className={styles.centerLabel}>{entry.name.slice(0, 12)}</span>
        ) : null}
      </div>
      {TYPE_TARGETS.map((t, i) => {
        const deg = typeStartDeg + i * typeStep;
        const rad = (deg * Math.PI) / 180;
        const tx = Math.cos(rad) * radius + totalSize / 2;
        const ty = -Math.sin(rad) * radius + totalSize / 2;
        const isActive = entry?.type === t.type;
        const TIcon = t.icon;
        return (
          <button
            key={t.type}
            type="button"
            className={`${styles.item} ${isActive ? styles.itemActive : ''}`}
            style={{
              left: tx,
              top: ty,
              width: itemSize,
              height: itemSize,
              borderColor: t.color,
              color: t.color,
            }}
            onClick={() => onTypeChange(t.type)}
            title={t.label}
            role="menuitemradio"
            aria-checked={isActive}
            aria-label={`Set type: ${t.label}`}
          >
            <TIcon size={16} />
            <span className={styles.itemLabel}>{t.label}</span>
          </button>
        );
      })}
      {actions.map((a, i) => {
        const deg = actionDegrees[i] ?? 270;
        const rad = (deg * Math.PI) / 180;
        const tx = Math.cos(rad) * radius + totalSize / 2;
        const ty = -Math.sin(rad) * radius + totalSize / 2;
        const AIcon = a.icon;
        return (
          <button
            key={a.id}
            type="button"
            className={`${styles.item} ${styles.itemAction}`}
            style={{ left: tx, top: ty, width: itemSize, height: itemSize, borderColor: a.color, color: a.color }}
            onClick={a.onClick}
            title={a.label}
            role="menuitem"
            aria-label={a.label}
          >
            <AIcon size={16} />
            <span className={styles.itemLabel}>{a.label}</span>
          </button>
        );
      })}
    </div>
  );
}
