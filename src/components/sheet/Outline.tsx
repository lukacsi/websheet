import { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import {
  Group, ActionIcon, Checkbox, TextInput, Badge, Menu, Tooltip, Stack, Select, Text,
} from '@mantine/core';
import {
  IconChevronRight, IconChevronDown, IconPlus, IconDots, IconLink, IconGripVertical,
} from '@tabler/icons-react';
import type { NoteEntry, NoteEntryType } from '@/types/character';
import { RadialMenu } from './RadialMenu';
import { NOTE_TYPE_CONFIG as TYPE_CONFIG } from './notes-types';
import { deleteNote, moveOutlineEntry, reorderOutlineRoot, wouldCreateNoteCycle } from '@/utils/notes-parity';
import styles from './Outline.module.css';

const CONTAINS = 'contains';

const INDENT_PX = 18;
const nowIso = () => new Date().toISOString();

interface OutlineProps {
  entries: NoteEntry[];
  onChange: (entries: NoteEntry[]) => void;
  onOpenEntry: (id: string) => void;
  focusRequest?: { id: string | 'root' } | null;
  onFocusHandled?: () => void;
  visibleIds?: Set<string>;
  collapsedPaths?: string[];
  onCollapsedChange?: (paths: string[]) => void;
  compact?: boolean;
  selectedPath?: string | null;
  onPathChange?: (path: string) => void;
}

export function Outline({ entries, onChange, onOpenEntry, focusRequest, onFocusHandled, visibleIds, collapsedPaths, onCollapsedChange, compact, selectedPath, onPathChange }: OutlineProps) {
  const [localCollapsed, setLocalCollapsed] = useState<Set<string>>(new Set());
  const collapsed = useMemo(() => collapsedPaths ? new Set(collapsedPaths) : localCollapsed, [collapsedPaths, localCollapsed]);
  function setCollapsed(change: (previous: Set<string>) => Set<string>) {
    const next = change(collapsed);
    if (onCollapsedChange) onCollapsedChange([...next]);
    else setLocalCollapsed(next);
  }
  const [focusId, setFocusId] = useState<string | null>(null);
  const [radial, setRadial] = useState<{ x: number; y: number; entryId: string } | null>(null);
  const [dragPath, setDragPath] = useState<string[] | null>(null);
  const [dropTarget, setDropTarget] = useState<{ path: string[]; zone: 'before' | 'after' | 'child' } | null>(null);

  const byId = useMemo(() => {
    const m = new Map<string, NoteEntry>();
    for (const e of entries) m.set(e.id, e);
    return m;
  }, [entries]);

  const rootIds = useMemo(() => {
    const childrenSet = new Set<string>();
    for (const e of entries) {
      for (const l of e.links ?? []) {
        if (l.kind === CONTAINS) childrenSet.add(l.targetId);
      }
    }
    return entries.filter((e) => !childrenSet.has(e.id)).map((e) => e.id);
  }, [entries]);

  function getContainsLinks(parentId: string) {
    const parent = byId.get(parentId);
    if (!parent) return [];
    return (parent.links ?? [])
      .map((l, i) => ({ targetId: l.targetId, idx: i }))
      .filter((l) => parent.links![l.idx].kind === CONTAINS);
  }

  const updateEntry = useCallback((id: string, patch: Partial<NoteEntry>) => {
    onChange(entries.map((e) => e.id === id ? { ...e, ...patch, updatedAt: nowIso() } : e));
  }, [entries, onChange]);

  const deleteEntry = useCallback((id: string) => {
    if (!window.confirm('Delete this entry and its manual references? This cannot be undone.')) return;
    onChange(deleteNote(entries, id, true));
  }, [entries, onChange]);

  const addEntry = useCallback((type: NoteEntryType, name: string, parentId?: string, afterSiblingId?: string): string => {
    const id = crypto.randomUUID();
    const now = nowIso();
    const newEntry: NoteEntry = {
      id, type, name: name || 'Untitled', detail: '',
      createdAt: now, updatedAt: now,
    };
    let next = [...entries, newEntry];
    if (parentId) {
      next = next.map((e) => {
        if (e.id !== parentId) return e;
        const links = [...(e.links ?? [])];
        if (afterSiblingId) {
          const refIdx = links.findIndex((l) => l.kind === CONTAINS && l.targetId === afterSiblingId);
          links.splice(refIdx + 1, 0, { targetId: id, kind: CONTAINS });
        } else {
          links.push({ targetId: id, kind: CONTAINS });
        }
        return { ...e, links, updatedAt: now };
      });
    }
    onChange(next);
    return id;
  }, [entries, onChange]);

  function addRootSibling(afterSiblingId?: string): string {
    const id = crypto.randomUUID();
    const now = nowIso();
    const newEntry: NoteEntry = {
      id, type: 'note', name: '', detail: '',
      createdAt: now, updatedAt: now,
    };
    if (!afterSiblingId) {
      onChange([...entries, newEntry]);
      return id;
    }
    const siblingEntriesIdx = entries.findIndex((e) => e.id === afterSiblingId);
    const next = [...entries];
    next.splice(siblingEntriesIdx + 1, 0, newEntry);
    onChange(next);
    return id;
  }

  function addSibling(path: string[]): string {
    const id = path[path.length - 1];
    const parentId = path.length > 1 ? path[path.length - 2] : undefined;
    if (parentId) {
      return addEntry(byId.get(id)?.type ?? 'note', '', parentId, id);
    }
    return addRootSibling(id);
  }

  function addChild(parentId: string): string {
    return addEntry(byId.get(parentId)?.type ?? 'note', '', parentId);
  }

  function addContainsAt(parentId: string, childId: string, insertIdx: number): void {
    onChange(entries.map((e) => {
      if (e.id !== parentId) return e;
      const links = [...(e.links ?? [])];
      const existingIdx = links.findIndex((l) => l.kind === CONTAINS && l.targetId === childId);
      if (existingIdx !== -1) {
        links.splice(existingIdx, 1);
        if (existingIdx < insertIdx) insertIdx--;
      }
      links.splice(insertIdx, 0, { targetId: childId, kind: CONTAINS });
      return { ...e, links, updatedAt: nowIso() };
    }));
  }

  function removeContains(parentId: string, childId: string): void {
    onChange(entries.map((e) => {
      if (e.id !== parentId) return e;
      return {
        ...e,
        links: (e.links ?? []).filter((l) => !(l.kind === CONTAINS && l.targetId === childId)),
        updatedAt: nowIso(),
      };
    }));
  }

  function moveContains(oldParentId: string | undefined, newParentId: string | undefined, childId: string): void {
    if (oldParentId === newParentId) return;
    onChange(moveOutlineEntry(entries, childId, oldParentId, newParentId));
  }

  function wouldCreateCycle(newParentId: string, childId: string): boolean {
    return wouldCreateNoteCycle(entries, newParentId, childId);
  }

  function reorderSibling(parentId: string | undefined, childId: string, direction: -1 | 1): void {
    if (!parentId) {
      onChange(reorderOutlineRoot(entries, childId, direction));
      return;
    }
    onChange(entries.map((e) => {
      if (e.id !== parentId) return e;
      const links = [...(e.links ?? [])];
      const containsIdxs = links.reduce<number[]>((acc, l, i) => {
        if (l.kind === CONTAINS) acc.push(i);
        return acc;
      }, []);
      const childLinkIdx = links.findIndex((l) => l.kind === CONTAINS && l.targetId === childId);
      if (childLinkIdx === -1) return e;
      const siblingPos = containsIdxs.indexOf(childLinkIdx);
      const swapPos = siblingPos + direction;
      if (swapPos < 0 || swapPos >= containsIdxs.length) return e;
      const swapIdx = containsIdxs[swapPos];
      [links[childLinkIdx], links[swapIdx]] = [links[swapIdx], links[childLinkIdx]];
      return { ...e, links, updatedAt: nowIso() };
    }));
  }

  function indent(path: string[]): string | null {
    if (path.length === 0) return null;
    const id = path[path.length - 1];
    const parentId = path.length > 1 ? path[path.length - 2] : undefined;
    const siblings = parentId ? getContainsLinks(parentId).map((c) => c.targetId) : rootIds;
    const idx = siblings.findIndex((s) => s === id);
    if (idx <= 0) return null;
    const prevSibling = siblings[idx - 1];
    moveContains(parentId, prevSibling, id);
    setCollapsed((c) => { const n = new Set(c); n.delete(path.slice(0, -1).concat(prevSibling).join('>')); return n; });
    return id;
  }

  function outdent(path: string[]): string | null {
    if (path.length < 2) return null;
    const id = path[path.length - 1];
    const parentId = path[path.length - 2];
    const grandparentId = path.length > 2 ? path[path.length - 3] : undefined;
    moveContains(parentId, grandparentId, id);
    return id;
  }

  function toggleCollapse(pathKey: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(pathKey)) next.delete(pathKey); else next.add(pathKey);
      return next;
    });
  }

  function handleDrop(target: { path: string[]; zone: 'before' | 'after' | 'child' }, dragged: string[]) {
    if (!dragged || dragged.length === 0) return;
    const draggedId = dragged[dragged.length - 1];
    const draggedParent = dragged.length > 1 ? dragged[dragged.length - 2] : undefined;
    const targetId = target.path[target.path.length - 1];
    if (draggedId === targetId) return;
    const targetParent = target.path.length > 1 ? target.path[target.path.length - 2] : undefined;

    if (target.zone === 'child') {
      if (wouldCreateCycle(targetId, draggedId)) return;
      moveContains(draggedParent, targetId, draggedId);
      setCollapsed((c) => { const n = new Set(c); n.delete(target.path.join('>')); return n; });
      return;
    }
    const siblings = targetParent ? getContainsLinks(targetParent).map((link) => link.targetId) : rootIds;
    const nextSibling = siblings[siblings.indexOf(targetId) + 1];
    onChange(moveOutlineEntry(entries, draggedId, draggedParent, targetParent, target.zone === 'before' ? targetId : nextSibling));
  }

  // Effect re-runs only on focusRequest; setState-in-effect is intentional for cross-component focus.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!focusRequest) return;
    if (focusRequest.id === 'root') {
      const newId = addRootSibling();
      setFocusId(newId);
    } else {
      setFocusId(focusRequest.id);
    }
    onFocusHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // entries omitted: derived via byId/rootIds already in deps.
  const flatRows = useMemo(() => {
    const out: { entry: NoteEntry; path: string[]; depth: number }[] = [];
    const walk = (entryId: string, path: string[], depth: number) => {
      const entry = byId.get(entryId);
      if (!entry || path.includes(entryId) || (visibleIds && !visibleIds.has(entryId))) return;
      const pathKey = [...path, entryId].join('>');
      out.push({ entry, path: [...path, entryId], depth });
      if (!visibleIds && collapsed.has(pathKey)) return;
      for (const cl of getContainsLinks(entryId)) {
        walk(cl.targetId, [...path, entryId], depth + 1);
      }
    };
    for (const rid of rootIds) walk(rid, [], 0);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
   }, [rootIds, byId, collapsed, visibleIds]);

  // === Rendering ===

  function renderSubtree(entry: NoteEntry, path: string[], depth: number): React.ReactNode {
    const pathKey = path.join('>');
    const childLinks = getContainsLinks(entry.id);
    const hasChildren = childLinks.length > 0;
    const isCollapsed = !visibleIds && collapsed.has(pathKey);
    return (
      <OutlineRow
        key={pathKey}
        entry={entry}
        compact={compact}
        selected={selectedPath === pathKey}
        onSelect={() => onPathChange?.(pathKey)}
        depth={depth}
        hasChildren={hasChildren}
        isCollapsed={isCollapsed}
        isFocused={focusId === entry.id}
        clearFocus={() => setFocusId(null)}
        flatRows={flatRows}
        onFocusAdjacent={(direction) => {
          const idx = flatRows.findIndex((r) => r.entry.id === entry.id);
          const target = flatRows[idx + direction];
          if (target) setFocusId(target.entry.id);
        }}
        onToggleCollapse={() => toggleCollapse(pathKey)}
        onUpdate={updateEntry}
        onDelete={(unlinkOnly) => {
          if (unlinkOnly && path.length > 1) {
            const parentId = path[path.length - 2];
            const totalRefs = entries.reduce((n, e) =>
              n + (e.links ?? []).filter((l) => l.kind === CONTAINS && l.targetId === entry.id).length, 0);
            if (totalRefs > 1) {
              removeContains(parentId, entry.id);
              return;
            }
          }
          deleteEntry(entry.id);
        }}
        onIndent={() => { const id = indent(path); if (id) setFocusId(id); }}
        onOutdent={() => { const id = outdent(path); if (id) setFocusId(id); }}
        onMoveUp={() => {
          const parentId = path.length > 1 ? path[path.length - 2] : undefined;
          reorderSibling(parentId, entry.id, -1);
        }}
        onMoveDown={() => {
          const parentId = path.length > 1 ? path[path.length - 2] : undefined;
          reorderSibling(parentId, entry.id, 1);
        }}
        onAddSibling={() => { const newId = addSibling(path); setFocusId(newId); }}
        onAddChild={() => {
          setCollapsed((c) => { const n = new Set(c); n.delete(pathKey); return n; });
          const newId = addChild(entry.id);
          setFocusId(newId);
        }}
        onOpenEntry={() => { onPathChange?.(pathKey); onOpenEntry(entry.id); }}
        onMoveTo={(parentId) => moveContains(path.length > 1 ? path[path.length - 2] : undefined, parentId, entry.id)}
        onUnlink={path.length > 1 ? () => removeContains(path[path.length - 2], entry.id) : undefined}
        onLinkExisting={(existingId) => {
          if (wouldCreateCycle(entry.id, existingId)) return;
          addContainsAt(entry.id, existingId, (byId.get(entry.id)?.links?.length ?? 0));
        }}
        onContextMenu={(x, y) => setRadial({ x, y, entryId: entry.id })}
        existingEntries={entries}
        isDragging={dragPath?.join('>') === pathKey}
        dropZone={dropTarget?.path.join('>') === pathKey ? dropTarget.zone : null}
        onDragStart={() => setDragPath(path)}
        onDragEnd={() => { setDragPath(null); setDropTarget(null); }}
        onDragOverRow={(zone) => setDropTarget({ path, zone })}
        onDropRow={() => {
          if (dragPath && dropTarget) handleDrop(dropTarget, dragPath);
          setDragPath(null);
          setDropTarget(null);
        }}
        onDragLeave={() => {
          if (dropTarget?.path.join('>') === pathKey) setDropTarget(null);
        }}
      >
        {!isCollapsed && childLinks.map((cl) => {
          const child = byId.get(cl.targetId);
          if (!child || path.includes(child.id) || (visibleIds && !visibleIds.has(child.id))) return null;
          return renderSubtree(child, [...path, child.id], depth + 1);
        })}
      </OutlineRow>
    );
  }

  return (
    <Stack gap={0} onContextMenu={(e) => {
      // Background right-click → add root entry
      if (e.target === e.currentTarget) {
        e.preventDefault();
        const newId = addRootSibling();
        setFocusId(newId);
      }
    }}>
      {rootIds.length === 0 && (
        <Group gap="xs" py="md" justify="center">
          <Text c="parchment.6" size="sm" fs="italic">
            Empty outline. Press <Text component="span" c="gold" fw={600}>/</Text> or click + to start.
          </Text>
        </Group>
      )}

      {rootIds.map((id) => {
        const entry = byId.get(id);
        if (!entry || (visibleIds && !visibleIds.has(id))) return null;
        return renderSubtree(entry, [id], 0);
      })}

      <Group gap="xs" mt="xs" px="xs">
        <ActionIcon variant="light" color="gold" size="sm" onClick={() => {
          const newId = addRootSibling();
          setFocusId(newId);
        }} aria-label="Add entry">
          <IconPlus size={14} />
        </ActionIcon>
        <Text size="xs" c="parchment.5">
          Enter: sibling · Tab: indent · Shift+Enter: child. Open an entry to write.
        </Text>
      </Group>

      {radial && (
        <RadialMenu
          x={radial.x}
          y={radial.y}
          entryId={radial.entryId}
          entry={byId.get(radial.entryId)}
          onClose={() => setRadial(null)}
          onTypeChange={(t) => { updateEntry(radial.entryId, { type: t }); setRadial(null); }}
          onDelete={() => { deleteEntry(radial.entryId); setRadial(null); }}
          onAddChild={() => {
            const newId = addChild(radial.entryId);
            setFocusId(newId);
            setRadial(null);
          }}
          onOpenDetail={() => { onOpenEntry(radial.entryId); setRadial(null); }}
        />
      )}
    </Stack>
  );
}

// --- Row ---

interface RowProps {
  entry: NoteEntry;
  compact?: boolean;
  selected: boolean;
  onSelect: () => void;
  onMoveTo: (parentId: string | undefined) => void;
  onUnlink?: () => void;
  depth: number;
  hasChildren: boolean;
  isCollapsed: boolean;
  isFocused: boolean;
  clearFocus: () => void;
  flatRows: { entry: NoteEntry; path: string[]; depth: number }[];
  onFocusAdjacent: (direction: -1 | 1) => void;
  onToggleCollapse: () => void;
  onUpdate: (id: string, patch: Partial<NoteEntry>) => void;
  onDelete: (unlinkOnly: boolean) => void;
  onIndent: () => void;
  onOutdent: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onAddSibling: () => void;
  onAddChild: () => void;
  onOpenEntry: () => void;
  onLinkExisting: (existingId: string) => void;
  onContextMenu: (x: number, y: number) => void;
  existingEntries: NoteEntry[];
  isDragging: boolean;
  dropZone: 'before' | 'after' | 'child' | null;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOverRow: (zone: 'before' | 'after' | 'child') => void;
  onDropRow: () => void;
  onDragLeave: () => void;
  children?: React.ReactNode;
}

function OutlineRow(props: RowProps) {
  const {
    entry, depth, hasChildren, isCollapsed, isFocused, clearFocus,
    onFocusAdjacent, onToggleCollapse, onUpdate, onDelete, onIndent, onOutdent, onAddSibling, onAddChild,
    onOpenEntry, onLinkExisting, onContextMenu, existingEntries,
    isDragging, dropZone, onDragStart, onDragEnd, onDragOverRow, onDropRow, onDragLeave,
    children,
  } = props;

  const inputRef = useRef<HTMLInputElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const conf = TYPE_CONFIG[entry.type];
  const Icon = conf.icon;

  useEffect(() => {
    if (isFocused) {
      inputRef.current?.focus();
      inputRef.current?.select();
      clearFocus();
      rowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [isFocused, clearFocus]);

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      onAddSibling();
    } else if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      onAddChild();
    } else if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      onIndent();
    } else if (e.key === 'Tab' && e.shiftKey) {
      e.preventDefault();
      onOutdent();
    } else if (e.key === 'ArrowUp' && e.altKey) {
      e.preventDefault();
      props.onMoveUp();
    } else if (e.key === 'ArrowDown' && e.altKey) {
      e.preventDefault();
      props.onMoveDown();
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      onFocusAdjacent(e.key === 'ArrowUp' ? -1 : 1);
    } else if (e.key === 'Backspace' && entry.name === '') {
      e.preventDefault();
      onDelete(false);
    } else if (e.key === 'Escape') {
      inputRef.current?.blur();
    }
  }

  return (
    <>
      <div
        ref={rowRef}
        className={`${styles.row} ${isDragging ? styles.dragging : ''} ${dropZone ? styles[`drop_${dropZone}`] : ''}`}
        style={{ paddingLeft: depth * INDENT_PX }}
        role="treeitem"
        aria-selected={props.selected}
        onFocusCapture={props.onSelect}
        tabIndex={-1}
        aria-expanded={hasChildren ? !isCollapsed : undefined}
        onContextMenu={(e) => {
          e.preventDefault();
          onContextMenu(e.clientX, e.clientY);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          const rect = rowRef.current?.getBoundingClientRect();
          if (!rect) return;
          const y = e.clientY - rect.top;
          const third = rect.height / 3;
          const zone: 'before' | 'after' | 'child' = y < third ? 'before' : y > third * 2 ? 'after' : 'child';
          onDragOverRow(zone);
        }}
        onDrop={(e) => { e.preventDefault(); onDropRow(); }}
        onDragLeave={onDragLeave}
      >
        {depth > 0 && (
          <div className={styles.guides} aria-hidden="true">
            {Array.from({ length: depth }).map((_, i) => (
              <div key={`guide-${i}`} className={styles.guideLine} style={{ left: i * INDENT_PX + INDENT_PX / 2 }} />
            ))}
          </div>
        )}

        <Group gap={4} wrap="nowrap" style={{ flex: 1, minHeight: 28, alignItems: 'center' }}>
          {!props.compact && <button
            type="button"
            className={styles.dragHandle}
            draggable
            onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', entry.id); onDragStart(); }}
            onDragEnd={onDragEnd}
            aria-label="Drag to reparent"
          >
            <IconGripVertical size={12} />
          </button>}

          {!props.compact && <button
            type="button"
            className={styles.typeBadge}
            onClick={(e) => { e.stopPropagation(); onContextMenu(e.clientX, e.clientY); }}
            aria-label={`Type: ${conf.label} — open radial menu`}
            style={{ color: `var(--mantine-color-${conf.color}-5)` }}
          >
            <Icon size={13} />
          </button>}

          <button
            type="button"
            className={`${styles.chevron} ${hasChildren ? styles.chevronVisible : ''}`}
            onClick={onToggleCollapse}
            aria-label={isCollapsed ? 'Expand' : 'Collapse'}
          >
            {hasChildren ? (isCollapsed ? <IconChevronRight size={12} /> : <IconChevronDown size={12} />) : null}
          </button>

          {entry.type === 'quest' && (
            <Checkbox
              size="xs"
              checked={entry.checked ?? false}
              onChange={(e) => onUpdate(entry.id, { checked: e.currentTarget.checked })}
              aria-label="Quest complete"
            />
          )}

          <TextInput
            ref={inputRef}
            value={entry.name}
            onChange={(e) => onUpdate(entry.id, { name: e.currentTarget.value })}
            onKeyDown={handleKeyDown}
            onDoubleClick={onOpenEntry}
            size="xs"
            variant="unstyled"
            placeholder="Type to capture…"
            aria-label={`Outline name: ${entry.name || 'Untitled'}`}
            title={entry.name || 'Untitled'}
            style={{ flex: 1, minWidth: 0 }}
            classNames={{ input: styles.input }}
            styles={{
              input: {
                fontSize: props.compact ? 'var(--mantine-font-size-md)' : undefined,
                textDecoration: entry.checked ? 'line-through' : undefined,
                opacity: entry.checked ? 0.5 : 1,
              },
            }}
          />
          <ActionIcon variant="subtle" size="md" aria-label={`Open ${entry.name || 'Untitled'}`} onClick={onOpenEntry}><IconChevronRight size={16} /></ActionIcon>

          {!props.compact && (entry.tags ?? []).slice(0, 2).map((t) => (
            <Badge key={t} size="xs" variant="light" color="parchment">{t}</Badge>
          ))}
          {!props.compact && (entry.links ?? []).filter((l) => l.kind !== CONTAINS).length > 0 && (
            <Badge size="xs" variant="light" color="gold">↔{(entry.links ?? []).filter((l) => l.kind !== CONTAINS).length}</Badge>
          )}

          {!props.compact && <div className={styles.actions}>
            <Tooltip label="Menu (type, delete, etc.)" openDelay={300}>
              <ActionIcon variant="subtle" size="md" aria-label={`Type and actions for ${entry.name || 'Untitled'}`} c="parchment.3" onClick={(e) => onContextMenu(e.clientX, e.clientY)}>
                <IconDots size={12} />
              </ActionIcon>
            </Tooltip>
            <Menu position="bottom-end" withinPortal width={220}>
              <Menu.Target>
                <Tooltip label="Link existing entry" openDelay={300}>
                  <ActionIcon variant="subtle" size="md" aria-label={`Move or nest ${entry.name || 'Untitled'}`} c="parchment.3">
                    <IconLink size={12} />
                  </ActionIcon>
                </Tooltip>
              </Menu.Target>
               <Menu.Dropdown>
                 <Menu.Item onClick={props.onMoveUp}>Move up</Menu.Item>
                 <Menu.Item onClick={props.onMoveDown}>Move down</Menu.Item>
                 <Menu.Item onClick={onIndent}>Indent under previous</Menu.Item>
                 <Menu.Item disabled={depth === 0} onClick={onOutdent}>Outdent</Menu.Item>
                 <Menu.Item disabled={depth === 0} onClick={() => props.onMoveTo(undefined)}>Move to root</Menu.Item>
                 {props.onUnlink && <Menu.Item onClick={props.onUnlink}>Unlink from this parent</Menu.Item>}
                 <Menu.Label>Move under another entry</Menu.Label>
                 <Select aria-label="Move under" placeholder="Choose parent…" searchable value={null} size="xs"
                   data={existingEntries.filter((other) => !wouldCreateNoteCycle(existingEntries, other.id, entry.id)).map((other) => ({ value: other.id, label: other.name || 'Untitled' }))}
                   onChange={(id) => { if (id) props.onMoveTo(id); }} />
                 <Menu.Label>Nest existing entry</Menu.Label>
                <div style={{ padding: 6 }}>
                   <Select
                     aria-label="Nest existing entry"
                    placeholder="Search entries…"
                    data={existingEntries
                      .filter((e) => !wouldCreateNoteCycle(existingEntries, entry.id, e.id) && !entry.links?.some((link) => link.kind === CONTAINS && link.targetId === e.id))
                      .map((e) => ({ value: e.id, label: `${e.name} [${TYPE_CONFIG[e.type].label}]` }))}
                    searchable
                    clearable
                    onChange={(v) => v && onLinkExisting(v)}
                    size="xs"
                  />
                </div>
              </Menu.Dropdown>
            </Menu>
          </div>}
        </Group>
      </div>

      {children}
    </>
  );
}
