export type UiThemePreference = 'light' | 'dark' | 'system';
export type UiDensityPreference = 'compact' | 'standard' | 'comfortable';

export type UiPreferences = {
  theme: UiThemePreference;
  density: UiDensityPreference;
  reduceMotion: boolean;
};

export const defaultUiPreferences: UiPreferences = {
  theme: 'system',
  density: 'standard',
  reduceMotion: false
};

export const uiPreferencesChangeEvent = 'cogentia:ui-preferences-change';

function storageKey(userId: string) {
  return `cogentia:user-preferences:${userId}`;
}

function parsePreferences(value: string | null): UiPreferences {
  if (!value) {
    return defaultUiPreferences;
  }
  try {
    const parsed = JSON.parse(value) as Partial<UiPreferences>;
    return {
      theme: parsed.theme === 'light' || parsed.theme === 'dark' || parsed.theme === 'system' ? parsed.theme : defaultUiPreferences.theme,
      density: parsed.density === 'compact' || parsed.density === 'standard' || parsed.density === 'comfortable' ? parsed.density : defaultUiPreferences.density,
      reduceMotion: Boolean(parsed.reduceMotion)
    };
  } catch {
    return defaultUiPreferences;
  }
}

export function resolveTheme(theme: UiThemePreference) {
  if (theme !== 'system') {
    return theme;
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyUiPreferences(preferences: UiPreferences) {
  document.documentElement.dataset.theme = resolveTheme(preferences.theme);
  document.documentElement.dataset.density = preferences.density;
  document.documentElement.dataset.reduceMotion = preferences.reduceMotion ? 'true' : 'false';
}

export function loadUiPreferences(userId: string): UiPreferences {
  try {
    const storage = window.localStorage as Storage | undefined;
    return typeof storage?.getItem === 'function' ? parsePreferences(storage.getItem(storageKey(userId))) : defaultUiPreferences;
  } catch {
    return defaultUiPreferences;
  }
}

export function saveUiPreferences(userId: string, preferences: UiPreferences) {
  applyUiPreferences(preferences);
  try {
    const storage = window.localStorage as Storage | undefined;
    if (typeof storage?.setItem === 'function') {
      storage.setItem(storageKey(userId), JSON.stringify(preferences));
    }
  } catch {
    // The preference remains active for this page when browser persistence is unavailable.
  }
  window.dispatchEvent(new CustomEvent(uiPreferencesChangeEvent, { detail: { userId, preferences } }));
}

export function nextThemePreference(theme: UiThemePreference): UiThemePreference {
  if (theme === 'system') {
    return 'light';
  }
  return theme === 'light' ? 'dark' : 'system';
}
