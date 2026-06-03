import { defaultState } from './data';
import type { AppState, OverlaySettings, Preset, Task } from './types';

const LEGACY_STORAGE_KEY = 'game-routine-manager:v1';
const LEGACY_OVERLAY_STORAGE_KEY = 'game-routine-manager:overlay-settings:v1';

export const STORAGE_KEY = 'loopit:app-state:v1';
export const OVERLAY_STORAGE_KEY = 'loopit:overlay-settings:v1';
export const LEGACY_STORAGE_KEYS = [LEGACY_STORAGE_KEY, LEGACY_OVERLAY_STORAGE_KEY] as const;
export const ONBOARDING_STORAGE_KEY = 'loopit:onboardingCompleted';
export const APP_STATE_CHANNEL = 'loopit:app-state';
export const OVERLAY_CHANNEL = 'loopit:overlay-settings';

const broadcast = (channelName: string, payload: unknown) => {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const channel = new BroadcastChannel(channelName);
    channel.postMessage(payload);
    channel.close();
  } catch {
    // BroadcastChannel is a realtime enhancement; localStorage remains canonical.
  }
};

const normalizeTask = (task: Task): Task => ({
  ...task,
  type: task.type ?? task.resetType,
  visibleOnHome: task.visibleOnHome ?? task.active ?? true,
  active: task.visibleOnHome ?? task.active ?? true,
  isCompleted: task.isCompleted ?? false,
  sortOrder: task.sortOrder ?? 0,
});

const normalizePreset = (preset: Preset): Preset => ({
  ...preset,
  visibleOnHome: preset.visibleOnHome ?? true,
  timezone: preset.timezone ?? 'Asia/Tokyo',
  dailyResetTime: preset.dailyResetTime ?? '05:00',
  weeklyResetDay: preset.weeklyResetDay ?? 1,
  weeklyResetTime: preset.weeklyResetTime ?? '05:00',
  monthlyResetDay: preset.monthlyResetDay ?? 1,
  monthlyResetTime: preset.monthlyResetTime ?? '05:00',
  tasks: preset.tasks.map(normalizeTask),
});

const mergeDefaultPresets = (presets: Preset[]) => {
  const normalized = presets.map(normalizePreset);
  const missingDefaults = defaultState.presets.filter(
    (defaultPreset) => !normalized.some((preset) => preset.id === defaultPreset.id),
  );
  return [...normalized, ...missingDefaults.map(normalizePreset)];
};

const normalizeAppTheme = (theme: unknown): AppState['settings']['theme'] => {
  if (theme === 'dreamy') return 'light';
  if (theme === 'dark' || theme === 'light' || theme === 'system') return theme;
  return defaultState.settings.theme;
};

const normalizeOverlayTheme = (theme: unknown): OverlaySettings['theme'] => {
  if (theme === 'light' || theme === 'dreamy') return 'light';
  return 'dark';
};

export const loadState = (): AppState => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return defaultState;
    const parsed = JSON.parse(raw) as Partial<AppState>;
    return {
      presets: parsed.presets?.length ? mergeDefaultPresets(parsed.presets) : defaultState.presets,
      completions: parsed.completions ?? {},
      settings: {
        ...defaultState.settings,
        ...parsed.settings,
        theme: normalizeAppTheme(parsed.settings?.theme),
        defaultHomeTab: parsed.settings?.defaultHomeTab ?? defaultState.settings.defaultHomeTab,
        autoCollapseCompleted: parsed.settings?.autoCollapseCompleted ?? defaultState.settings.autoCollapseCompleted,
      },
    };
  } catch {
    return defaultState;
  }
};

export const saveState = (state: AppState) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  localStorage.removeItem(LEGACY_STORAGE_KEY);
  broadcast(APP_STATE_CHANNEL, { type: 'state-saved', at: Date.now() });
};

export const clearSavedState = () => {
  localStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(LEGACY_STORAGE_KEY);
  broadcast(APP_STATE_CHANNEL, { type: 'state-cleared', at: Date.now() });
};

export const loadOnboardingCompleted = () => localStorage.getItem(ONBOARDING_STORAGE_KEY) === 'true';

export const saveOnboardingCompleted = (completed: boolean) => {
  localStorage.setItem(ONBOARDING_STORAGE_KEY, completed ? 'true' : 'false');
};

export const defaultOverlaySettings = (presets: Preset[]): OverlaySettings => ({
  theme: 'dark',
  meterType: 'bar',
  showWeekly: false,
  showManual: false,
  presetIds: presets[0] ? [presets[0].id] : [],
});

export const loadOverlaySettings = (presets: Preset[]): OverlaySettings => {
  const fallback = defaultOverlaySettings(presets);
  try {
    const raw = localStorage.getItem(OVERLAY_STORAGE_KEY) ?? localStorage.getItem(LEGACY_OVERLAY_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<OverlaySettings>;
    const validPresetIds = presets.map((preset) => preset.id);
    const presetIds = (parsed.presetIds ?? fallback.presetIds).filter((id) => validPresetIds.includes(id));
    return {
      theme: normalizeOverlayTheme(parsed.theme),
      meterType: parsed.meterType === 'circle' ? 'circle' : 'bar',
      showWeekly: parsed.showWeekly ?? fallback.showWeekly,
      showManual: parsed.showManual ?? fallback.showManual,
      presetIds: presetIds.length ? presetIds : fallback.presetIds,
    };
  } catch {
    return fallback;
  }
};

export const saveOverlaySettings = (settings: OverlaySettings) => {
  localStorage.setItem(OVERLAY_STORAGE_KEY, JSON.stringify(settings));
  localStorage.removeItem(LEGACY_OVERLAY_STORAGE_KEY);
  broadcast(OVERLAY_CHANNEL, { type: 'overlay-settings-saved', at: Date.now() });
};
