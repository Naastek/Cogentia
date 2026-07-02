import type { TabsProps } from '@ds/components/Tabs';
import type { SortState } from '@ds/components/DataTable';

type AllowedTabValues<T extends string> = readonly T[];

export type FilterValueKind = 'boolean' | 'multi' | 'string';
export type FilterSchema = Record<string, FilterValueKind>;

export interface FilterUrlStateOptions {
  schema: FilterSchema;
}

export interface ReadTabUrlStateOptions<T extends string> {
  allowedTabs: AllowedTabValues<T>;
  fallback: T;
  param?: string;
}

export interface BuildTabsUrlStatePropsOptions<T extends string> extends ReadTabUrlStateOptions<T> {
  active: T;
  setActive: (tab: T) => void;
}

export interface DrawerUrlState {
  kind: string;
  entityId: string;
}

function currentUrl() {
  return new URL(window.location.href);
}

function replaceUrl(url: URL) {
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
}

function removeParam(url: URL, key: string) {
  url.searchParams.delete(key);
}

function ensureAllowedTab<T extends string>(value: string, allowedTabs: AllowedTabValues<T>, fallback: T): T {
  return allowedTabs.includes(value as T) ? (value as T) : fallback;
}

function hasMeaningfulFilterValue(value: unknown) {
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  return value !== undefined && value !== null && value !== '';
}

export function readTabUrlState<T extends string>({ allowedTabs, fallback, param = 'tab' }: ReadTabUrlStateOptions<T>): T {
  const value = currentUrl().searchParams.get(param);
  if (!value) {
    return fallback;
  }
  const next = ensureAllowedTab(value, allowedTabs, fallback);
  if (next !== value) {
    replaceTabUrlState(next, { allowedTabs, fallback, param });
  }
  return next;
}

export function replaceTabUrlState<T extends string>(value: string, { allowedTabs, fallback, param = 'tab' }: ReadTabUrlStateOptions<T>) {
  const url = currentUrl();
  url.searchParams.set(param, ensureAllowedTab(value, allowedTabs, fallback));
  replaceUrl(url);
}

export function buildTabsUrlStateProps<T extends string>({
  active,
  allowedTabs,
  fallback,
  param = 'tab',
  setActive
}: BuildTabsUrlStatePropsOptions<T>): Pick<TabsProps, 'active' | 'onChange' | 'syncUrl'> {
  return {
    active,
    onChange: (tab) => {
      const next = ensureAllowedTab(tab, allowedTabs, fallback);
      setActive(next);
      replaceTabUrlState(next, { allowedTabs, fallback, param });
    },
    syncUrl: true
  };
}

export function readFilterUrlState({ schema }: FilterUrlStateOptions) {
  const params = currentUrl().searchParams;
  const value: Record<string, boolean | string | string[]> = {};

  for (const [key, kind] of Object.entries(schema)) {
    const param = `filter.${key}`;
    if (kind === 'multi') {
      const entries = params.getAll(param);
      if (entries.length > 0) {
        value[key] = entries;
      }
      continue;
    }

    const raw = params.get(param);
    if (raw === null) {
      continue;
    }
    value[key] = kind === 'boolean' ? raw === 'true' : raw;
  }

  return value;
}

export function replaceFilterUrlState(value: Record<string, unknown>, { schema }: FilterUrlStateOptions) {
  const url = currentUrl();

  for (const key of Object.keys(schema)) {
    removeParam(url, `filter.${key}`);
  }

  for (const [key, kind] of Object.entries(schema)) {
    const next = value[key];
    if (!hasMeaningfulFilterValue(next)) {
      continue;
    }

    const param = `filter.${key}`;
    if (kind === 'multi' && Array.isArray(next)) {
      next.map(String).forEach((item) => url.searchParams.append(param, item));
      continue;
    }

    if (kind === 'boolean') {
      url.searchParams.set(param, String(Boolean(next)));
      continue;
    }

    url.searchParams.set(param, String(next));
  }

  replaceUrl(url);
}

export function readSortUrlState(): SortState | null {
  const url = currentUrl();
  const raw = url.searchParams.get('sort');
  if (!raw) {
    return null;
  }

  const [field, direction] = raw.split(':');
  if (!field || (direction !== 'asc' && direction !== 'desc')) {
    removeParam(url, 'sort');
    replaceUrl(url);
    return null;
  }

  return { direction, field };
}

export function replaceSortUrlState(sort: SortState | null) {
  const url = currentUrl();
  if (!sort) {
    removeParam(url, 'sort');
  } else {
    url.searchParams.set('sort', `${sort.field}:${sort.direction}`);
  }
  replaceUrl(url);
}

export function readPageUrlState() {
  const url = currentUrl();
  const raw = url.searchParams.get('page');
  if (!raw) {
    return 1;
  }

  const page = Number.parseInt(raw, 10);
  if (!Number.isFinite(page) || page < 1) {
    removeParam(url, 'page');
    replaceUrl(url);
    return 1;
  }

  return page;
}

export function replacePageUrlState(page: number) {
  const url = currentUrl();
  if (page <= 1) {
    removeParam(url, 'page');
  } else {
    url.searchParams.set('page', String(page));
  }
  replaceUrl(url);
}

export function readDrawerUrlState(): DrawerUrlState | null {
  const url = currentUrl();
  const kind = url.searchParams.get('drawer');
  const entityId = url.searchParams.get('drawerId');

  if (!kind || !entityId) {
    if (kind || entityId) {
      removeParam(url, 'drawer');
      removeParam(url, 'drawerId');
      replaceUrl(url);
    }
    return null;
  }

  return { entityId, kind };
}

export function replaceDrawerUrlState(drawer: DrawerUrlState | null) {
  const url = currentUrl();
  if (!drawer) {
    removeParam(url, 'drawer');
    removeParam(url, 'drawerId');
  } else {
    url.searchParams.set('drawer', drawer.kind);
    url.searchParams.set('drawerId', drawer.entityId);
  }
  replaceUrl(url);
}
