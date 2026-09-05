export interface NavigationPreferences {
  recent: string[];
  pinned: string[];
}

function key(userId: string) {
  return `cogentia.navigation.v1:${userId}`;
}

function identifiers(value: unknown, limit: number) {
  return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && /^[a-z0-9_-]+:[a-z0-9_-]+$/.test(id)))].slice(0, limit) : [];
}

/** Only route identifiers are persisted. Labels and permissions always come from the current navigation model. */
export function loadNavigationPreferences(userId: string): NavigationPreferences {
  try {
    const value = JSON.parse(localStorage.getItem(key(userId)) ?? '{}') as NavigationPreferences;
    return { recent: identifiers(value.recent, 6), pinned: identifiers(value.pinned, 6) };
  } catch {
    return { recent: [], pinned: [] };
  }
}

export function saveNavigationPreferences(userId: string, value: NavigationPreferences): NavigationPreferences {
  const normalized = { recent: identifiers(value.recent, 6), pinned: identifiers(value.pinned, 6) };
  try {
    localStorage.setItem(key(userId), JSON.stringify(normalized));
  } catch {
    // Navigation remains usable when browser preferences are unavailable.
  }
  return normalized;
}

export function rememberNavigationPage(userId: string, pageId: string): NavigationPreferences {
  const current = loadNavigationPreferences(userId);
  return saveNavigationPreferences(userId, { ...current, recent: [pageId, ...current.recent.filter((id) => id !== pageId)] });
}
