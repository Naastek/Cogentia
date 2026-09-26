import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Button, Icons, Input } from '@ds';
import type { AccountUserDto } from '../../api/services/users';
import './UserOrganizationChart.css';

const CARD_WIDTH = 208;
const CARD_HEIGHT = 118;
const HORIZONTAL_GAP = 42;
const VERTICAL_GAP = 70;
const GROUP_GAP = 76;
const CANVAS_PADDING = 28;
const CARD_DRAG_THRESHOLD = 8;

type GroupKind = 'unassigned' | 'invalid';
type Viewport = { x: number; y: number; scale: number };
type TouchPoint = { x: number; y: number };
type RelationDrag = { pointerId: number; userId: string; x: number; y: number; active: boolean };
type ChartNode = { id: string; x: number; y: number; children: string[]; group: GroupKind };
type ChartLayout = {
  nodes: ChartNode[];
  connectors: Array<{ from: ChartNode; to: ChartNode }>;
  groups: Array<{ kind: GroupKind; label: string; y: number }>;
  width: number;
  height: number;
};

export interface UserOrganizationChartProps {
  users: AccountUserDto[];
  onSelectUser: (id: string) => void;
  canManageUser?: (id: string) => boolean;
  onManageUser?: (id: string) => void;
  onMoveUser?: (id: string, managerId: string) => void;
}

function normalize(value: string | undefined | null) { return String(value ?? '').trim().toLocaleLowerCase('zh-CN'); }
function userSort(left: AccountUserDto, right: AccountUserDto) { return left.name.localeCompare(right.name, 'zh-CN') || left.id.localeCompare(right.id, 'en'); }
function clampScale(scale: number) { return Math.min(1.5, Math.max(0.1, Number(scale.toFixed(3)))); }

function buildChart(users: AccountUserDto[], collapsed: Set<string>): ChartLayout {
  const byId = new Map(users.map((user) => [user.id, user]));
  const parents = new Map<string, string>();
  for (const user of users) if (user.managerUserId && user.managerUserId !== user.id && byId.has(user.managerUserId)) parents.set(user.id, user.managerUserId);

  // A relation loop is malformed source data. Break one edge per loop so every user stays visible.
  const brokenRoots = new Set<string>();
  for (const user of users) {
    const trail: string[] = [];
    const positions = new Map<string, number>();
    let cursor: string | undefined = user.id;
    while (cursor && parents.has(cursor) && !positions.has(cursor)) {
      positions.set(cursor, trail.length);
      trail.push(cursor);
      cursor = parents.get(cursor);
    }
    if (cursor && positions.has(cursor)) brokenRoots.add([...trail.slice(positions.get(cursor))].sort()[0]);
  }

  const children = new Map<string, string[]>();
  for (const user of users) children.set(user.id, []);
  for (const [childId, parentId] of parents) if (!brokenRoots.has(childId)) children.get(parentId)?.push(childId);
  for (const childIds of children.values()) childIds.sort((left, right) => userSort(byId.get(left)!, byId.get(right)!));

  const groups = [
    { kind: 'unassigned' as const, label: '未设置上级', roots: users.filter((user) => !parents.has(user.id)).sort(userSort).map((user) => user.id) },
    { kind: 'invalid' as const, label: '关系异常', roots: [...brokenRoots].map((id) => byId.get(id)!).sort(userSort).map((user) => user.id) }
  ].filter((group) => group.roots.length > 0);
  const nodes: ChartNode[] = [];
  const groupLabels: ChartLayout['groups'] = [];
  let nextX = CANVAS_PADDING;
  let nextY = CANVAS_PADDING;
  for (const group of groups) {
    const groupY = nextY;
    groupLabels.push({ kind: group.kind, label: group.label, y: groupY });
    let groupDepth = 0;
    const place = (id: string, depth: number, ancestors: Set<string>): number => {
      groupDepth = Math.max(groupDepth, depth);
      const childIds = collapsed.has(id) ? [] : (children.get(id) ?? []).filter((childId) => !ancestors.has(childId));
      const childXs = childIds.map((childId) => place(childId, depth + 1, new Set(ancestors).add(id)));
      const x = childXs.length ? Math.round((childXs[0] + childXs[childXs.length - 1]) / 2) : nextX;
      if (!childXs.length) nextX += CARD_WIDTH + HORIZONTAL_GAP;
      nodes.push({ id, x, y: groupY + 32 + depth * (CARD_HEIGHT + VERTICAL_GAP), children: children.get(id) ?? [], group: group.kind });
      return x;
    };
    for (const rootId of group.roots) { place(rootId, 0, new Set()); nextX += HORIZONTAL_GAP; }
    nextX = CANVAS_PADDING;
    nextY += 32 + (groupDepth + 1) * (CARD_HEIGHT + VERTICAL_GAP) + GROUP_GAP;
  }
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const connectors = nodes.flatMap((node) => (collapsed.has(node.id) ? [] : node.children.map((childId) => ({ from: node, to: nodesById.get(childId) })).filter((edge): edge is { from: ChartNode; to: ChartNode } => Boolean(edge.to))));
  return {
    nodes,
    connectors,
    groups: groupLabels,
    width: Math.max(CARD_WIDTH + CANVAS_PADDING * 2, ...nodes.map((node) => node.x + CARD_WIDTH + CANVAS_PADDING)),
    height: Math.max(CARD_HEIGHT + CANVAS_PADDING * 2, nextY - GROUP_GAP + CANVAS_PADDING)
  };
}

function ancestryFor(userId: string, usersById: Map<string, AccountUserDto>) {
  const path = new Set<string>();
  let cursor = usersById.get(userId);
  while (cursor?.managerUserId && usersById.has(cursor.managerUserId) && !path.has(cursor.managerUserId)) {
    path.add(cursor.managerUserId);
    cursor = usersById.get(cursor.managerUserId);
  }
  return path;
}

export function UserOrganizationChart({ users, onSelectUser, canManageUser, onManageUser, onMoveUser }: UserOrganizationChartProps) {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [view, setView] = useState<Viewport>({ x: 0, y: 0, scale: 1 });
  const [relationDragUserId, setRelationDragUserId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const panRef = useRef<{ pointerId: number; x: number; y: number } | undefined>(undefined);
  const touchPointsRef = useRef(new Map<number, TouchPoint>());
  const pinchRef = useRef<{ distance: number; x: number; y: number; view: Viewport } | undefined>(undefined);
  const relationDragRef = useRef<RelationDrag | undefined>(undefined);
  const suppressCardClickRef = useRef<string | undefined>(undefined);
  const usersById = useMemo(() => new Map(users.map((user) => [user.id, user])), [users]);
  const matches = useMemo(() => {
    const needle = normalize(query);
    return needle ? users.filter((user) => [user.name, user.id, user.loginAccount, user.role].some((value) => normalize(value).includes(needle))).sort(userSort) : [];
  }, [query, users]);
  const matchedIds = useMemo(() => new Set(matches.map((user) => user.id)), [matches]);
  const pathIds = useMemo(() => new Set(matches.flatMap((user) => [...ancestryFor(user.id, usersById)])), [matches, usersById]);
  const layout = useMemo(() => buildChart(users, collapsed), [users, collapsed]);

  useEffect(() => {
    if (!matches.length) return;
    setCollapsed((current) => {
      const next = new Set(current);
      pathIds.forEach((id) => next.delete(id));
      return next;
    });
  }, [matches, pathIds]);

  const fit = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const availableWidth = viewport.clientWidth - CANVAS_PADDING * 2;
    const availableHeight = viewport.clientHeight - CANVAS_PADDING * 2;
    if (availableWidth <= 0 || availableHeight <= 0) return;
    const scale = Math.min(1, Math.min(availableWidth / layout.width, availableHeight / layout.height));
    setView({ scale, x: Math.max(0, (viewport.clientWidth - layout.width * scale) / 2), y: Math.max(0, (viewport.clientHeight - layout.height * scale) / 2) });
  }, [layout.height, layout.width]);

  useEffect(() => { fit(); }, [fit]);
  useEffect(() => {
    const match = matches[0];
    const viewport = viewportRef.current;
    const node = match ? layout.nodes.find((candidate) => candidate.id === match.id) : undefined;
    if (!node || !viewport) return;
    setView((current) => {
      const scale = Math.max(0.65, current.scale);
      return { scale, x: viewport.clientWidth / 2 - (node.x + CARD_WIDTH / 2) * scale, y: viewport.clientHeight / 2 - (node.y + CARD_HEIGHT / 2) * scale };
    });
  }, [layout, matches]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    let gestureStart: Viewport | undefined;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (!event.ctrlKey) {
        setView((current) => ({ ...current, x: current.x - (event.shiftKey ? event.deltaY : event.deltaX), y: current.y - (event.shiftKey ? 0 : event.deltaY) }));
        return;
      }
      const bounds = viewport.getBoundingClientRect();
      const anchorX = event.clientX - bounds.left;
      const anchorY = event.clientY - bounds.top;
      setView((current) => {
        const scale = clampScale(current.scale * Math.exp(-event.deltaY * 0.002));
        return { scale, x: anchorX - ((anchorX - current.x) / current.scale) * scale, y: anchorY - ((anchorY - current.y) / current.scale) * scale };
      });
    };
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      setView((current) => { gestureStart = current; return current; });
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      const scale = (event as Event & { scale?: number }).scale;
      if (!gestureStart || !scale) return;
      const bounds = viewport.getBoundingClientRect();
      const anchorX = bounds.width / 2;
      const anchorY = bounds.height / 2;
      const nextScale = clampScale(gestureStart.scale * scale);
      setView({ scale: nextScale, x: anchorX - ((anchorX - gestureStart.x) / gestureStart.scale) * nextScale, y: anchorY - ((anchorY - gestureStart.y) / gestureStart.scale) * nextScale });
    };
    viewport.addEventListener('wheel', onWheel, { passive: false });
    viewport.addEventListener('gesturestart', onGestureStart, { passive: false });
    viewport.addEventListener('gesturechange', onGestureChange, { passive: false });
    return () => {
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('gesturestart', onGestureStart);
      viewport.removeEventListener('gesturechange', onGestureChange);
    };
  }, []);

  function changeZoom(delta: number) { setView((current) => ({ ...current, scale: clampScale(current.scale + delta) })); }
  function beginPinch() {
    const [first, second] = [...touchPointsRef.current.values()];
    if (!first || !second) return;
    pinchRef.current = { distance: Math.hypot(second.x - first.x, second.y - first.y), x: (first.x + second.x) / 2, y: (first.y + second.y) / 2, view };
  }
  function updatePinch() {
    const pinch = pinchRef.current;
    const [first, second] = [...touchPointsRef.current.values()];
    if (!pinch || !first || !second || pinch.distance === 0) return;
    const scale = clampScale(pinch.view.scale * (Math.hypot(second.x - first.x, second.y - first.y) / pinch.distance));
    const anchorX = (first.x + second.x) / 2;
    const anchorY = (first.y + second.y) / 2;
    setView({ scale, x: anchorX - ((pinch.x - pinch.view.x) / pinch.view.scale) * scale, y: anchorY - ((pinch.y - pinch.view.y) / pinch.view.scale) * scale });
  }
  function onViewportPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'touch') {
      const bounds = event.currentTarget.getBoundingClientRect();
      touchPointsRef.current.set(event.pointerId, { x: event.clientX - bounds.left, y: event.clientY - bounds.top });
      const isInteractive = Boolean((event.target as HTMLElement).closest('button, input, a, label'));
      if (touchPointsRef.current.size === 2) {
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        panRef.current = undefined;
        beginPinch();
      } else if (!isInteractive) {
        event.currentTarget.setPointerCapture?.(event.pointerId);
        panRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      }
      return;
    }
    if (event.button !== 0 || (event.target as HTMLElement).closest('button, input, a, label')) return;
    panRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }
  function onViewportPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'touch') {
      if (!touchPointsRef.current.has(event.pointerId)) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      touchPointsRef.current.set(event.pointerId, { x: event.clientX - bounds.left, y: event.clientY - bounds.top });
      if (touchPointsRef.current.size >= 2) updatePinch();
      else {
        const pan = panRef.current;
        if (pan?.pointerId === event.pointerId) {
          const deltaX = event.clientX - pan.x;
          const deltaY = event.clientY - pan.y;
          setView((current) => ({ ...current, x: current.x + deltaX, y: current.y + deltaY }));
          pan.x = event.clientX;
          pan.y = event.clientY;
        }
      }
      return;
    }
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - pan.x;
    const deltaY = event.clientY - pan.y;
    setView((current) => ({ ...current, x: current.x + deltaX, y: current.y + deltaY }));
    pan.x = event.clientX;
    pan.y = event.clientY;
  }
  function stopViewportGesture(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'touch') {
      touchPointsRef.current.delete(event.pointerId);
      if (touchPointsRef.current.size < 2) pinchRef.current = undefined;
    }
    if (panRef.current?.pointerId === event.pointerId) panRef.current = undefined;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture?.(event.pointerId);
  }
  function managerAtPoint(x: number, y: number) { return document.elementFromPoint?.(x, y)?.closest<HTMLElement>('[data-org-user-id]')?.dataset.orgUserId; }
  function isValidManagerDrop(userId: string, managerId: string | undefined) {
    const user = usersById.get(userId);
    return Boolean(user && managerId && managerId !== userId && managerId !== user.managerUserId && usersById.has(managerId) && !ancestryFor(managerId, usersById).has(userId));
  }
  function onCardPointerDown(event: ReactPointerEvent<HTMLButtonElement>, userId: string) {
    if (event.pointerType === 'touch' || !canManageUser?.(userId) || !onMoveUser || event.button !== 0) return;
    event.stopPropagation();
    relationDragRef.current = { pointerId: event.pointerId, userId, x: event.clientX, y: event.clientY, active: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }
  function onCardPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = relationDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) >= CARD_DRAG_THRESHOLD) { drag.active = true; setRelationDragUserId(drag.userId); }
    if (drag.active) {
      const managerId = managerAtPoint(event.clientX, event.clientY);
      setDropTargetId(isValidManagerDrop(drag.userId, managerId) ? managerId! : null);
    }
  }
  function stopCardDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = relationDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const managerId = drag.active ? managerAtPoint(event.clientX, event.clientY) : undefined;
    relationDragRef.current = undefined;
    setRelationDragUserId(null);
    setDropTargetId(null);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture?.(event.pointerId);
    if (!drag.active) return;
    suppressCardClickRef.current = drag.userId;
    if (isValidManagerDrop(drag.userId, managerId)) onMoveUser?.(drag.userId, managerId!);
  }
  function cancelCardDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    if (relationDragRef.current?.pointerId !== event.pointerId) return;
    relationDragRef.current = undefined;
    setRelationDragUserId(null);
    setDropTargetId(null);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture?.(event.pointerId);
  }
  function onViewportKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    if (event.key === '+' || event.key === '=') { event.preventDefault(); changeZoom(0.1); return; }
    if (event.key === '-') { event.preventDefault(); changeZoom(-0.1); return; }
    if (event.key === '0') { event.preventDefault(); fit(); return; }
    const movement = { ArrowUp: [0, 32], ArrowDown: [0, -32], ArrowLeft: [32, 0], ArrowRight: [-32, 0] }[event.key];
    if (movement) { event.preventDefault(); setView((current) => ({ ...current, x: current.x + movement[0], y: current.y + movement[1] })); }
  }
  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) { if (event.key === 'Enter' && matches[0]) { event.preventDefault(); cardRefs.current[matches[0].id]?.focus(); } }

  return (
    <section className="user-organization-chart" aria-labelledby="user-organization-chart-title">
      <div className="user-organization-chart__toolbar">
        <Input aria-label="搜索组织架构用户" leadingAdornment={<Icons.Search aria-hidden="true" size={16} />} onChange={(event) => setQuery(event.target.value)} onKeyDown={onSearchKeyDown} placeholder="搜索姓名、账号或角色" type="search" value={query} />
        <div className="user-organization-chart__actions" aria-label="组织架构图操作">
          <Button aria-label="缩小组织架构图" leadingIcon={<Icons.ZoomOut aria-hidden="true" size={16} />} onClick={() => changeZoom(-0.1)} title="缩小" variant="secondary">缩小</Button>
          <Button aria-label="放大组织架构图" leadingIcon={<Icons.ZoomIn aria-hidden="true" size={16} />} onClick={() => changeZoom(0.1)} title="放大" variant="secondary">放大</Button>
          <Button onClick={fit} variant="secondary">适应全图</Button>
        </div>
      </div>
      <div aria-live="polite" className="user-organization-chart__search-status">
        {query ? (matches.length ? `已定位 ${matches.length} 位匹配用户，并展开其汇报路径。` : '没有匹配的用户。') : relationDragUserId ? '将卡片拖到新的直属上级；松开后可继续确认调整。' : '拖动空白处平移；可管理卡片可拖到新的直属上级；触控板双指缩放组织图。'}
      </div>
      <div aria-label="用户组织架构图；可使用方向键平移、加号和减号缩放、0 键适应全图" className="user-organization-chart__viewport ds-scrollarea" onKeyDown={onViewportKeyDown} onLostPointerCapture={stopViewportGesture} onPointerCancel={stopViewportGesture} onPointerDown={onViewportPointerDown} onPointerMove={onViewportPointerMove} onPointerUp={stopViewportGesture} ref={viewportRef} role="region" tabIndex={0}>
        <div className="user-organization-chart__canvas" style={{ height: layout.height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`, width: layout.width }}>
          <svg aria-hidden="true" className="user-organization-chart__connectors" height={layout.height} width={layout.width}>
            {layout.connectors.map(({ from, to }) => {
              const fromX = from.x + CARD_WIDTH / 2;
              const fromY = from.y + CARD_HEIGHT;
              const toX = to.x + CARD_WIDTH / 2;
              const toY = to.y;
              return <path d={`M ${fromX} ${fromY} V ${Math.round((fromY + toY) / 2)} H ${toX} V ${toY}`} key={`${from.id}-${to.id}`} />;
            })}
          </svg>
          {layout.groups.map((group) => <span className={`user-organization-chart__group-label user-organization-chart__group-label--${group.kind}`} key={group.kind} style={{ top: group.y }}>{group.label}</span>)}
          {layout.nodes.map((node) => {
            const user = usersById.get(node.id)!;
            const canManage = Boolean(canManageUser?.(user.id));
            const isCollapsed = collapsed.has(node.id);
            return (
              <article className={`user-organization-chart__node${matchedIds.has(node.id) ? ' user-organization-chart__node--match' : ''}${pathIds.has(node.id) ? ' user-organization-chart__node--path' : ''}${relationDragUserId === user.id ? ' user-organization-chart__node--dragging' : ''}${dropTargetId === user.id ? ' user-organization-chart__node--drop-target' : ''}`} data-org-user-id={user.id} key={node.id} style={{ left: node.x, top: node.y }}>
                <button aria-label={`查看用户 ${user.name}`} className={`user-organization-chart__card${canManage && onMoveUser ? ' user-organization-chart__card--draggable' : ''}`} onClick={() => { if (suppressCardClickRef.current === user.id) { suppressCardClickRef.current = undefined; return; } onSelectUser(user.id); }} onLostPointerCapture={cancelCardDrag} onPointerCancel={cancelCardDrag} onPointerDown={(event) => onCardPointerDown(event, user.id)} onPointerMove={onCardPointerMove} onPointerUp={stopCardDrag} ref={(element) => { cardRefs.current[user.id] = element; }} type="button">
                  <span className="user-organization-chart__identity"><strong>{user.name}</strong><span>{user.loginAccount || user.id}</span></span>
                  <span className="user-organization-chart__meta"><span>{user.role || '未设置角色'}</span></span>
                </button>
                {canManage && onManageUser ? <Button aria-label={`调整 ${user.name} 的直属上级`} className="user-organization-chart__manage" onClick={() => onManageUser(user.id)} variant="ghost">调整上级</Button> : null}
                {node.children.length > 0 ? <button aria-expanded={!isCollapsed} aria-label={`${isCollapsed ? '展开' : '收起'} ${user.name} 的下属`} className="user-organization-chart__disclosure" onClick={() => setCollapsed((current) => { const next = new Set(current); if (next.has(node.id)) next.delete(node.id); else next.add(node.id); return next; })} type="button">{isCollapsed ? <Icons.ChevronDown aria-hidden="true" size={15} /> : <Icons.ChevronUp aria-hidden="true" size={15} />}</button> : null}
              </article>
            );
          })}
        </div>
      </div>
      <p className="user-organization-chart__note" id="user-organization-chart-title">“未设置上级”仅表示当前未维护直属上级，不代表组织最高负责人。</p>
    </section>
  );
}
