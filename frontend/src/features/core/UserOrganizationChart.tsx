import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Button, Icons, Input, StatusBadge } from '@ds';
import type { AccountUserDto } from '../../api/services/users';
import './UserOrganizationChart.css';

const CARD_WIDTH = 208;
const CARD_HEIGHT = 94;
const HORIZONTAL_GAP = 42;
const VERTICAL_GAP = 70;
const GROUP_GAP = 76;
const CANVAS_PADDING = 28;

type GroupKind = 'unassigned' | 'invalid';

type ChartNode = {
  id: string;
  x: number;
  y: number;
  children: string[];
  descendantCount: number;
  group: GroupKind;
};

type ChartLayout = {
  nodes: ChartNode[];
  connectors: Array<{ from: ChartNode; to: ChartNode }>;
  groups: Array<{ kind: GroupKind; label: string; y: number }>;
  width: number;
  height: number;
};

type Viewport = { x: number; y: number; scale: number };

export interface UserOrganizationChartProps {
  users: AccountUserDto[];
  onSelectUser: (id: string) => void;
}

function normalize(value: string | undefined | null) {
  return String(value ?? '').trim().toLocaleLowerCase('zh-CN');
}

function userSort(left: AccountUserDto, right: AccountUserDto) {
  return left.name.localeCompare(right.name, 'zh-CN') || left.id.localeCompare(right.id, 'en');
}

function statusTone(status: string) {
  return status === '启用' ? 'active' : 'disabled';
}

function buildChart(users: AccountUserDto[], collapsed: Set<string>): ChartLayout {
  const byId = new Map(users.map((user) => [user.id, user]));
  const parents = new Map<string, string>();
  for (const user of users) {
    const managerId = user.managerUserId;
    if (managerId && managerId !== user.id && byId.has(managerId)) parents.set(user.id, managerId);
  }

  // A relation loop is malformed source data. Break one edge per loop so every user
  // remains visible and no render path can recurse forever.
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
    if (cursor && positions.has(cursor)) {
      const cycle = trail.slice(positions.get(cursor));
      brokenRoots.add([...cycle].sort()[0]);
    }
  }

  const children = new Map<string, string[]>();
  for (const user of users) children.set(user.id, []);
  for (const [childId, parentId] of parents) {
    if (!brokenRoots.has(childId)) children.get(parentId)?.push(childId);
  }
  for (const childIds of children.values()) childIds.sort((left, right) => userSort(byId.get(left)!, byId.get(right)!));
  const descendantCounts = new Map<string, number>();
  const countDescendants = (id: string, seen = new Set<string>()): number => {
    if (seen.has(id)) return 0;
    const nextSeen = new Set(seen).add(id);
    const count = (children.get(id) ?? []).reduce((total, childId) => total + 1 + countDescendants(childId, nextSeen), 0);
    descendantCounts.set(id, count);
    return count;
  };
  for (const user of users) countDescendants(user.id);

  const unassignedRoots = users.filter((user) => !parents.has(user.id)).sort(userSort);
  const invalidRoots = [...brokenRoots].map((id) => byId.get(id)!).sort(userSort);
  const groups = [
    { kind: 'unassigned' as const, label: '未设置上级', roots: unassignedRoots.map((user) => user.id) },
    { kind: 'invalid' as const, label: '关系异常', roots: invalidRoots.map((user) => user.id) }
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
      const nextAncestors = new Set(ancestors).add(id);
      const childXs = childIds.map((childId) => place(childId, depth + 1, nextAncestors));
      const x = childXs.length ? Math.round((childXs[0] + childXs[childXs.length - 1]) / 2) : nextX;
      if (!childXs.length) nextX += CARD_WIDTH + HORIZONTAL_GAP;
      nodes.push({ id, x, y: groupY + 32 + depth * (CARD_HEIGHT + VERTICAL_GAP), children: children.get(id) ?? [], descendantCount: descendantCounts.get(id) ?? 0, group: group.kind });
      return x;
    };
    for (const rootId of group.roots) {
      place(rootId, 0, new Set());
      nextX += HORIZONTAL_GAP;
    }
    nextX = CANVAS_PADDING;
    nextY += 32 + (groupDepth + 1) * (CARD_HEIGHT + VERTICAL_GAP) + GROUP_GAP;
  }

  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const connectors = nodes.flatMap((node) => (collapsed.has(node.id) ? [] : node.children.map((childId) => ({ from: node, to: nodesById.get(childId) })).filter((edge): edge is { from: ChartNode; to: ChartNode } => Boolean(edge.to))));
  const width = Math.max(CARD_WIDTH + CANVAS_PADDING * 2, ...nodes.map((node) => node.x + CARD_WIDTH + CANVAS_PADDING));
  const height = Math.max(CARD_HEIGHT + CANVAS_PADDING * 2, nextY - GROUP_GAP + CANVAS_PADDING);
  return { nodes, connectors, groups: groupLabels, width, height };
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

export function UserOrganizationChart({ users, onSelectUser }: UserOrganizationChartProps) {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [view, setView] = useState<Viewport>({ x: 0, y: 0, scale: 1 });
  const viewportRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const dragRef = useRef<{ pointerId: number; x: number; y: number } | undefined>(undefined);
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

  useEffect(() => { fit(); }, [fit]); // Refit after a search expands a collapsed branch.

  useEffect(() => {
    const match = matches[0];
    const viewport = viewportRef.current;
    const node = match ? layout.nodes.find((candidate) => candidate.id === match.id) : undefined;
    if (!node || !viewport) return;
    setView((current) => {
      const scale = Math.max(0.65, current.scale);
      return {
        scale,
        x: viewport.clientWidth / 2 - (node.x + CARD_WIDTH / 2) * scale,
        y: viewport.clientHeight / 2 - (node.y + CARD_HEIGHT / 2) * scale
      };
    });
  }, [layout, matches]);

  function changeZoom(delta: number) {
    setView((current) => ({ ...current, scale: Math.min(1.5, Math.max(0.1, Number((current.scale + delta).toFixed(2)))) }));
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button, input, a, label')) return;
    dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setView((current) => ({ ...current, x: current.x + event.clientX - drag.x, y: current.y + event.clientY - drag.y }));
    drag.x = event.clientX;
    drag.y = event.clientY;
  }

  function stopDragging(event: ReactPointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = undefined;
  }

  function onViewportKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === '+' || event.key === '=') { event.preventDefault(); changeZoom(0.1); }
    if (event.key === '-') { event.preventDefault(); changeZoom(-0.1); }
    if (event.key === '0') { event.preventDefault(); fit(); }
    const movement = { ArrowUp: [0, 32], ArrowDown: [0, -32], ArrowLeft: [32, 0], ArrowRight: [-32, 0] }[event.key];
    if (movement) {
      event.preventDefault();
      setView((current) => ({ ...current, x: current.x + movement[0], y: current.y + movement[1] }));
    }
  }

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' && matches[0]) { event.preventDefault(); cardRefs.current[matches[0].id]?.focus(); }
  }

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
        {query ? (matches.length ? `已定位 ${matches.length} 位匹配用户，并展开其汇报路径。` : '没有匹配的用户。') : '拖动查看全图；使用加号、减号或 0 键缩放。'}
      </div>
      <div
        aria-label="用户组织架构图；可使用方向键平移、加号和减号缩放、0 键适应全图"
        className="user-organization-chart__viewport ds-scrollarea"
        onKeyDown={onViewportKeyDown}
        onPointerCancel={stopDragging}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={stopDragging}
        ref={viewportRef}
        role="region"
        tabIndex={0}
      >
        <div className="user-organization-chart__canvas" style={{ height: layout.height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`, width: layout.width }}>
          <svg aria-hidden="true" className="user-organization-chart__connectors" height={layout.height} width={layout.width}>
            {layout.connectors.map(({ from, to }) => {
              const fromX = from.x + CARD_WIDTH / 2;
              const fromY = from.y + CARD_HEIGHT;
              const toX = to.x + CARD_WIDTH / 2;
              const toY = to.y;
              const middleY = Math.round((fromY + toY) / 2);
              return <path d={`M ${fromX} ${fromY} V ${middleY} H ${toX} V ${toY}`} key={`${from.id}-${to.id}`} />;
            })}
          </svg>
          {layout.groups.map((group) => <span className={`user-organization-chart__group-label user-organization-chart__group-label--${group.kind}`} key={group.kind} style={{ top: group.y }}>{group.label}</span>)}
          {layout.nodes.map((node) => {
            const user = usersById.get(node.id)!;
            const hasChildren = node.children.length > 0;
            const isCollapsed = collapsed.has(node.id);
            const isMatch = matchedIds.has(node.id);
            const isPath = pathIds.has(node.id);
            return (
              <article className={`user-organization-chart__node${isMatch ? ' user-organization-chart__node--match' : ''}${isPath ? ' user-organization-chart__node--path' : ''}`} key={node.id} style={{ left: node.x, top: node.y }}>
                <button aria-label={`查看用户 ${user.name}`} className="user-organization-chart__card" onClick={() => onSelectUser(user.id)} ref={(element) => { cardRefs.current[user.id] = element; }} type="button">
                  <span className="user-organization-chart__identity"><strong>{user.name}</strong><span>{user.loginAccount || user.id}</span></span>
                  <span className="user-organization-chart__meta"><span>{user.role || '未设置角色'}</span><StatusBadge label={user.status} size="sm" status={statusTone(user.status)} /></span>
                  <span className="user-organization-chart__reports">{node.children.length ? `直属 ${node.children.length} 人 · 全部 ${node.descendantCount} 人` : '暂无下属'}</span>
                </button>
                {hasChildren ? <button aria-expanded={!isCollapsed} aria-label={`${isCollapsed ? '展开' : '收起'} ${user.name} 的下属（直属 ${node.children.length} 人，全部 ${node.descendantCount} 人）`} className="user-organization-chart__disclosure" onClick={() => setCollapsed((current) => { const next = new Set(current); if (next.has(node.id)) next.delete(node.id); else next.add(node.id); return next; })} type="button">{isCollapsed ? <Icons.ChevronDown aria-hidden="true" size={15} /> : <Icons.ChevronUp aria-hidden="true" size={15} />}</button> : null}
              </article>
            );
          })}
        </div>
      </div>
      <p className="user-organization-chart__note" id="user-organization-chart-title">“未设置上级”仅表示当前未维护直属上级，不代表组织最高负责人。</p>
    </section>
  );
}
