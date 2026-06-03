import { FormEvent, type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import packageJson from '../package.json';
import shibukiRuiIcon from './assets/shibuki-rui-icon.jpg';
import { createPreset, createTask, defaultState, resetLabels, resetOptions } from './data';
import {
  APP_STATE_CHANNEL,
  LEGACY_STORAGE_KEYS,
  OVERLAY_CHANNEL,
  OVERLAY_STORAGE_KEY,
  STORAGE_KEY,
  clearSavedState,
  loadOverlaySettings,
  loadOnboardingCompleted,
  loadState,
  saveOverlaySettings,
  saveOnboardingCompleted,
  saveState,
} from './storage';
import { completionKey, isTaskCompleted } from './reset';
import type { AppState, OverlaySettings, Preset, ResetType, Task, TaskRef } from './types';

type Screen =
  | { name: 'home' }
  | { name: 'presets' }
  | { name: 'preset-detail'; presetId: string }
  | { name: 'task-form'; presetId: string; taskId?: string }
  | { name: 'preset-form'; presetId?: string }
  | { name: 'settings' }
  | { name: 'info' };

type Toast = {
  message: string;
  presetId?: string;
  taskId?: string;
  previous?: string;
};

type CompletionEffect = {
  id: string;
  x: number;
  y: number;
};

type HomeTab = 'daily' | 'periodic' | 'manual';

type BackupPayload = {
  version: 1;
  createdAt: string;
  presetCount: number;
  taskCount: number;
  appVersion: string;
  data: AppState;
};

const BACKUP_PREFIX = 'LOOPIT_BACKUP_v1:';

const groupBy = <T,>(items: T[], getKey: (item: T) => string) =>
  items.reduce<Record<string, T[]>>((acc, item) => {
    const key = getKey(item);
    acc[key] = acc[key] ?? [];
    acc[key].push(item);
    return acc;
  }, {});

const getTaskRefs = (presets: Preset[]) =>
  presets.flatMap((preset) => preset.tasks.filter(isTaskVisible).map((task) => ({ preset, task })));

const activeTab = (screen: Screen) => {
  if (screen.name === 'presets' || screen.name === 'preset-detail') return 'presets';
  if (screen.name === 'settings') return 'settings';
  if (screen.name === 'info') return 'info';
  return 'home';
};

const resetTone: Record<ResetType, string> = {
  daily: 'toneDaily',
  weekly: 'toneWeekly',
  biweekly: 'toneBiweekly',
  monthly: 'toneMonthly',
  season: 'toneSeason',
  manual: 'toneManual',
};

const homeTabLabels: Record<HomeTab, string> = {
  daily: '日課',
  periodic: '週課 / シーズン',
  manual: '期限なし',
};

const homeTabResetTypes: Record<HomeTab, ResetType[]> = {
  daily: ['daily'],
  periodic: ['weekly', 'biweekly', 'monthly', 'season'],
  manual: ['manual'],
};

const overlayCategoryTypes = {
  daily: ['daily'],
  weekly: ['weekly', 'biweekly', 'monthly', 'season'],
  manual: ['manual'],
} satisfies Record<string, ResetType[]>;

const encodeBase64Url = (value: string) => {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
};

const decodeBase64Url = (value: string) => {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};

const countTasks = (presets: Preset[]) => presets.reduce((sum, preset) => sum + preset.tasks.length, 0);

const cloneState = (state: AppState): AppState => JSON.parse(JSON.stringify(state)) as AppState;

const createStarterState = (visiblePresetIds: string[]): AppState => {
  const visibleIds = new Set(visiblePresetIds);
  const starterState = cloneState(defaultState);
  return {
    ...starterState,
    presets: starterState.presets.map((preset) => ({
      ...preset,
      visibleOnHome: visibleIds.has(preset.id),
      tasks: preset.tasks.map((task) => ({
        ...task,
        visibleOnHome: task.visibleOnHome ?? true,
        active: task.active ?? true,
        isCompleted: false,
      })),
    })),
    completions: {},
  };
};

const validateBackupPayload = (value: unknown): BackupPayload | null => {
  if (!value || typeof value !== 'object') return null;
  const payload = value as Partial<BackupPayload>;
  if (payload.version !== 1) return null;
  if (typeof payload.createdAt !== 'string') return null;
  if (typeof payload.appVersion !== 'string') return null;
  if (!payload.data || typeof payload.data !== 'object') return null;
  if (!Array.isArray(payload.data.presets)) return null;
  if (!payload.data.completions || typeof payload.data.completions !== 'object') return null;
  if (!payload.data.settings || typeof payload.data.settings !== 'object') return null;
  return {
    version: 1,
    createdAt: payload.createdAt,
    appVersion: payload.appVersion,
    presetCount: typeof payload.presetCount === 'number' ? payload.presetCount : payload.data.presets.length,
    taskCount: typeof payload.taskCount === 'number' ? payload.taskCount : countTasks(payload.data.presets),
    data: payload.data as AppState,
  };
};

const weekDayOptions = [
  { value: 1, label: '月曜日' },
  { value: 2, label: '火曜日' },
  { value: 3, label: '水曜日' },
  { value: 4, label: '木曜日' },
  { value: 5, label: '金曜日' },
  { value: 6, label: '土曜日' },
  { value: 0, label: '日曜日' },
];

const presetColorOptions = ['#9d7cff', '#4f9cff', '#f5b84b', '#65c96f', '#ff8a3d', '#ff5f7a'];

const parseClockTime = (time = '05:00') => {
  const [hour, minute] = time.split(':').map(Number);
  return {
    hour: Number.isFinite(hour) ? hour : 5,
    minute: Number.isFinite(minute) ? minute : 0,
  };
};

const atClockTime = (date: Date, time: string) => {
  const { hour, minute } = parseClockTime(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute, 0, 0);
};

const nextDailyReset = (preset: Preset, now: Date) => {
  const next = atClockTime(now, preset.dailyResetTime || '05:00');
  if (next <= now) next.setDate(next.getDate() + 1);
  return next;
};

const nextWeeklyReset = (preset: Preset, now: Date) => {
  const next = atClockTime(now, preset.weeklyResetTime || '05:00');
  const offset = ((preset.weeklyResetDay ?? 1) - next.getDay() + 7) % 7;
  next.setDate(next.getDate() + offset);
  if (next <= now) next.setDate(next.getDate() + 7);
  return next;
};

const nextMonthlyReset = (preset: Preset, now: Date) => {
  const makeNext = (year: number, month: number) => {
    const lastDay = new Date(year, month + 1, 0).getDate();
    const day = Math.min(Math.max(preset.monthlyResetDay ?? 1, 1), lastDay);
    return atClockTime(new Date(year, month, day), preset.monthlyResetTime || '05:00');
  };
  let next = makeNext(now.getFullYear(), now.getMonth());
  if (next <= now) next = makeNext(now.getFullYear(), now.getMonth() + 1);
  return next;
};

const nextBiweeklyReset = (task: Task, now: Date) => {
  const base = atClockTime(new Date(`${task.biweeklyBaseDate || '2024-01-01'}T00:00:00`), task.biweeklyResetTime || '05:00');
  const next = new Date(base);
  while (next <= now) next.setDate(next.getDate() + 14);
  return next;
};

const seasonResetDate = (task: Task) => {
  if (!task.seasonEndDate) return null;
  return new Date(`${task.seasonEndDate}T${task.seasonEndTime || '04:59'}:00`);
};

const formatCountdown = (target: Date | null, now: Date) => {
  if (!target || Number.isNaN(target.getTime())) return '';
  const totalSeconds = Math.max(0, Math.floor((target.getTime() - now.getTime()) / 1000));
  if (totalSeconds <= 0) return 'リセット済み';
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const clock = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return days > 0 ? `${days}日 ${clock}` : clock;
};

const resetTextForPreset = (preset: Preset, now: Date) => {
  return `次回リセット ${formatCountdown(nextDailyReset(preset, now), now)}`;
};

const getTaskType = (task: Task): ResetType => task.type ?? task.resetType;

const isTaskVisible = (task: Task) => task.visibleOnHome ?? task.active;

const taskProgress = (
  preset: Preset,
  types: ResetType[],
  completions: AppState['completions'],
  settings: AppState['settings'],
) => {
  const tasks = preset.tasks.filter((task) => isTaskVisible(task) && types.includes(getTaskType(task)));
  const completed = tasks.filter((task) =>
    isTaskCompleted(preset, task, completions[completionKey(preset.id, task.id)], settings),
  ).length;
  return {
    completed,
    total: tasks.length,
    rate: tasks.length ? Math.round((completed / tasks.length) * 100) : 0,
  };
};

const formatDayLabel = (day: number) => weekDayOptions.find((option) => option.value === day)?.label ?? '月曜日';

const useAnimatedNumber = (value: number, duration = 420) => {
  const [displayValue, setDisplayValue] = useState(value);
  const previousValue = useRef(value);

  useEffect(() => {
    const from = previousValue.current;
    const to = value;
    if (from === to) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      previousValue.current = to;
      setDisplayValue(to);
      return;
    }
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayValue(Math.round(from + (to - from) * eased));
      if (progress < 1) frame = requestAnimationFrame(tick);
      else previousValue.current = to;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [duration, value]);

  return displayValue;
};

function AnimatedNumber({ value, suffix = '' }: { value: number; suffix?: string }) {
  const displayValue = useAnimatedNumber(value);
  return (
    <>
      {displayValue}
      {suffix}
    </>
  );
}

const useResolvedTheme = (theme: AppState['settings']['theme']) => {
  const getResolvedTheme = () => {
    if (theme !== 'system') return theme;
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  };
  const [resolvedTheme, setResolvedTheme] = useState<'dark' | 'light'>(() => getResolvedTheme());

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: light)');
    const update = () => setResolvedTheme(getResolvedTheme());
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [theme]);

  return resolvedTheme;
};

const resetInfoForTask = (preset: Preset, task: Task, now: Date) => {
  const type = getTaskType(task);
  let target: Date | null = null;
  switch (type) {
    case 'daily':
      target = nextDailyReset(preset, now);
      break;
    case 'weekly':
      target = nextWeeklyReset(preset, now);
      break;
    case 'monthly':
      target = nextMonthlyReset(preset, now);
      break;
    case 'biweekly':
      target = nextBiweeklyReset(task, now);
      break;
    case 'season':
      target = seasonResetDate(task);
      break;
    case 'manual':
      return '';
  }
  const countdown = formatCountdown(target, now);
  return countdown ? `次回リセット ${countdown}` : '';
};

const useOverlayLiveData = () => {
  const [state, setState] = useState<AppState>(() => loadState());
  const [overlaySettings, setOverlaySettings] = useState<OverlaySettings>(() => loadOverlaySettings(loadState().presets));

  useEffect(() => {
    const refresh = () => {
      const nextState = loadState();
      setState(nextState);
      setOverlaySettings(loadOverlaySettings(nextState.presets));
    };
    const stateChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(APP_STATE_CHANNEL) : null;
    const overlayChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(OVERLAY_CHANNEL) : null;
    stateChannel?.addEventListener('message', refresh);
    overlayChannel?.addEventListener('message', refresh);
    const handleStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === OVERLAY_STORAGE_KEY || LEGACY_STORAGE_KEYS.includes(event.key as typeof LEGACY_STORAGE_KEYS[number])) refresh();
    };
    window.addEventListener('storage', handleStorage);
    const poller = window.setInterval(refresh, 2500);
    return () => {
      stateChannel?.close();
      overlayChannel?.close();
      window.removeEventListener('storage', handleStorage);
      window.clearInterval(poller);
    };
  }, []);

  return { state, overlaySettings, setOverlaySettings };
};

function Overlay() {
  const { state, overlaySettings } = useOverlayLiveData();
  const selectedPresets = overlaySettings.presetIds
    .map((id) => state.presets.find((preset) => preset.id === id && preset.visibleOnHome))
    .filter(Boolean) as Preset[];

  useEffect(() => {
    document.body.classList.add('overlayBody');
    return () => document.body.classList.remove('overlayBody');
  }, []);

  return (
    <main className={`overlayPage overlay${overlaySettings.theme === 'light' ? 'Light' : 'Dark'}`}>
      <div className="overlayStack">
        {(selectedPresets.length ? selectedPresets : state.presets.slice(0, 1)).map((preset) => (
          <OverlayGameWidget key={preset.id} preset={preset} state={state} settings={overlaySettings} />
        ))}
      </div>
    </main>
  );
}

function OverlayGameWidget({
  preset,
  state,
  settings,
}: {
  preset: Preset;
  state: AppState;
  settings: OverlaySettings;
}) {
  const daily = taskProgress(preset, overlayCategoryTypes.daily, state.completions, state.settings);
  const weekly = taskProgress(preset, overlayCategoryTypes.weekly, state.completions, state.settings);
  const manual = taskProgress(preset, overlayCategoryTypes.manual, state.completions, state.settings);
  const categories = [
    { key: 'daily', label: '日課消化状況', progress: daily },
    ...(settings.showWeekly ? [{ key: 'weekly', label: '週課 / シーズン消化状況', progress: weekly }] : []),
    ...(settings.showManual ? [{ key: 'manual', label: '期限なし消化状況', progress: manual }] : []),
  ];

  return (
    <section className="overlayWidget" style={{ '--preset-color': preset.color } as CSSProperties}>
      <div className="overlayWidgetHeader">
        <div>
          <h1>{preset.name}</h1>
          <p>
            {categories[0].label} <AnimatedNumber value={daily.completed} /> / <AnimatedNumber value={daily.total} />
          </p>
        </div>
        {settings.meterType === 'circle' && <OverlayCircle progress={daily} />}
      </div>
      <div className="overlayMetrics">
        {categories.map((category) => (
          <div className="overlayMetric" key={category.key}>
            <div className="overlayMetricLabel">
              <span>{category.label}</span>
              <strong>
                <AnimatedNumber value={category.progress.completed} /> / <AnimatedNumber value={category.progress.total} />
              </strong>
            </div>
            {settings.meterType === 'bar' ? <OverlayBar progress={category.progress} /> : <OverlayCircle progress={category.progress} compact />}
          </div>
        ))}
      </div>
    </section>
  );
}

function OverlayBar({ progress }: { progress: { rate: number } }) {
  return (
    <div className="overlayProgressBar" aria-label={`${progress.rate}%`}>
      <span style={{ width: `${progress.rate}%` }} />
    </div>
  );
}

function OverlayCircle({ progress, compact }: { progress: { rate: number }; compact?: boolean }) {
  return (
    <div className={compact ? 'overlayCircle compactCircle' : 'overlayCircle'} style={{ '--rate': `${progress.rate * 3.6}deg` } as CSSProperties}>
      <AnimatedNumber value={progress.rate} suffix="%" />
    </div>
  );
}

function OverlaySettingsScreen() {
  const { state, overlaySettings, setOverlaySettings } = useOverlayLiveData();
  const [addPresetId, setAddPresetId] = useState('');
  const visiblePresets = state.presets.filter((preset) => preset.visibleOnHome);
  const availablePresets = visiblePresets.filter((preset) => !overlaySettings.presetIds.includes(preset.id));

  useEffect(() => {
    document.body.classList.remove('overlayBody');
  }, []);

  const update = (next: OverlaySettings) => {
    setOverlaySettings(next);
    saveOverlaySettings(next);
  };

  const addPreset = () => {
    const targetId = addPresetId || availablePresets[0]?.id;
    if (!targetId) return;
    update({ ...overlaySettings, presetIds: [...overlaySettings.presetIds, targetId] });
    setAddPresetId('');
  };

  const removePreset = (presetId: string) => {
    update({ ...overlaySettings, presetIds: overlaySettings.presetIds.filter((id) => id !== presetId) });
  };

  return (
    <div className="app">
      <div className="phoneShell">
        <main>
          <section className="screen overlaySettingsScreen">
            <div className="screenTitle">
              <div>
                <p>OBS Overlay</p>
                <h1>オーバーレイ設定</h1>
              </div>
              <div className="overlaySettingsActions">
                <button
                  className="ghostButton"
                  type="button"
                  onClick={() => {
                    if (window.history.length > 1) window.history.back();
                    else window.location.href = '/';
                  }}
                >
                  戻る
                </button>
                <a className="textButton" href="/overlay" target="_blank" rel="noreferrer">
                  表示確認
                </a>
              </div>
            </div>

            <div className="formPanel">
              <label>
                <span>メーター形式</span>
                <select
                  value={overlaySettings.meterType}
                  onChange={(event) => update({ ...overlaySettings, meterType: event.target.value as OverlaySettings['meterType'] })}
                >
                  <option value="bar">プログレスバー</option>
                  <option value="circle">円形メーター</option>
                </select>
              </label>
              <label>
                <span>テーマ</span>
                <select
                  value={overlaySettings.theme}
                  onChange={(event) => update({ ...overlaySettings, theme: event.target.value as OverlaySettings['theme'] })}
                >
                  <option value="dark">ダーク</option>
                  <option value="light">ライト</option>
                </select>
              </label>
            </div>

            <div className="formPanel">
              <p className="sectionLabel">表示カテゴリ</p>
              <label className="switchRow locked">
                <span>日課</span>
                <input type="checkbox" checked readOnly />
              </label>
              <label className="switchRow">
                <span>週課 / シーズンを表示</span>
                <input
                  type="checkbox"
                  checked={overlaySettings.showWeekly}
                  onChange={(event) => update({ ...overlaySettings, showWeekly: event.target.checked })}
                />
              </label>
              <label className="switchRow">
                <span>期限なしを表示</span>
                <input
                  type="checkbox"
                  checked={overlaySettings.showManual}
                  onChange={(event) => update({ ...overlaySettings, showManual: event.target.checked })}
                />
              </label>
            </div>

            <div className="formPanel">
              <p className="sectionLabel">表示ゲーム</p>
              <div className="overlaySelectedGames">
                {overlaySettings.presetIds.map((presetId) => {
                  const preset = state.presets.find((item) => item.id === presetId);
                  if (!preset) return null;
                  return (
                    <div className="overlaySelectedGame" key={preset.id}>
                      <GameIcon preset={preset} />
                      <strong>{preset.name}</strong>
                      <button type="button" className="textButton" onClick={() => removePreset(preset.id)}>
                        削除
                      </button>
                    </div>
                  );
                })}
              </div>
              <div className="overlayAddGameRow">
                <select value={addPresetId} onChange={(event) => setAddPresetId(event.target.value)} disabled={!availablePresets.length}>
                  <option value="">追加するゲームを選択</option>
                  {availablePresets.map((preset) => (
                    <option value={preset.id} key={preset.id}>
                      {preset.name}
                    </option>
                  ))}
                </select>
                <button type="button" className="primaryButton" onClick={addPreset} disabled={!availablePresets.length}>
                  ＋ ゲームを追加
                </button>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

function App() {
  const path = window.location.pathname;
  if (path === '/overlay') return <Overlay />;
  if (path === '/overlay-settings') return <OverlaySettingsScreen />;

  const [state, setState] = useState<AppState>(() => loadState());
  const [onboardingCompleted, setOnboardingCompleted] = useState(() => loadOnboardingCompleted());
  const [screen, setScreen] = useState<Screen>({ name: 'home' });
  const [homeTab, setHomeTab] = useState<HomeTab>(() => state.settings.defaultHomeTab ?? 'daily');
  const [toast, setToast] = useState<Toast | null>(null);
  const [completionEffects, setCompletionEffects] = useState<CompletionEffect[]>([]);
  const [taskModalPresetId, setTaskModalPresetId] = useState<string | null>(null);
  const [taskDetailRef, setTaskDetailRef] = useState<{ presetId: string; taskId: string } | null>(null);
  const [now, setNow] = useState(() => new Date());
  const mainRef = useRef<HTMLElement | null>(null);
  const resolvedTheme = useResolvedTheme(state.settings.theme);

  useEffect(() => {
    document.body.classList.toggle('lightTheme', resolvedTheme === 'light');
    document.body.classList.toggle('darkTheme', resolvedTheme === 'dark');
    return () => {
      document.body.classList.remove('lightTheme', 'darkTheme');
    };
  }, [resolvedTheme]);

  useEffect(() => {
    saveState(state);
  }, [state]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [screen]);

  const refs = useMemo(() => getTaskRefs(state.presets), [state.presets]);
  const completedRefs = refs.filter(({ preset, task }) =>
    isTaskCompleted(preset, task, state.completions[completionKey(preset.id, task.id)], state.settings),
  );
  const openRefs = refs.filter(({ preset, task }) =>
    !isTaskCompleted(preset, task, state.completions[completionKey(preset.id, task.id)], state.settings),
  );

  const completeRate = refs.length ? Math.round((completedRefs.length / refs.length) * 100) : 0;

  const addCompletionEffect = (x?: number, y?: number) => {
    if (x === undefined || y === undefined) return;
    const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    setCompletionEffects((current) => [...current, { id, x, y }]);
    window.setTimeout(() => {
      setCompletionEffects((current) => current.filter((effect) => effect.id !== id));
    }, 720);
  };

  const completeTask = (presetId: string, taskId: string, point?: { x: number; y: number }) => {
    const key = completionKey(presetId, taskId);
    const ref = refs.find(({ preset, task }) => preset.id === presetId && task.id === taskId);
    addCompletionEffect(point?.x, point?.y);
    setState((current) => ({
      ...current,
      completions: {
        ...current.completions,
        [key]: new Date().toISOString(),
      },
    }));
    setToast({
      message: ref ? `「${ref.task.title}」を完了しました` : 'タスクを完了しました',
      presetId,
      taskId,
      previous: state.completions[key],
    });
  };

  const uncompleteTask = (presetId: string, taskId: string) => {
    const key = completionKey(presetId, taskId);
    setState((current) => {
      const next = { ...current.completions };
      delete next[key];
      return { ...current, completions: next };
    });
    setToast(null);
  };

  const undoComplete = () => {
    if (!toast?.presetId || !toast.taskId) return;
    const key = completionKey(toast.presetId, toast.taskId);
    setState((current) => {
      const next = { ...current.completions };
      if (toast.previous) next[key] = toast.previous;
      else delete next[key];
      return { ...current, completions: next };
    });
    setToast(null);
  };

  const updatePreset = (preset: Preset) => {
    setState((current) => ({
      ...current,
      presets: current.presets.some((item) => item.id === preset.id)
        ? current.presets.map((item) => (item.id === preset.id ? preset : item))
        : [...current.presets, preset],
    }));
  };

  const deletePreset = (presetId: string) => {
    setState((current) => ({
      ...current,
      presets: current.presets.filter((preset) => preset.id !== presetId),
      completions: Object.fromEntries(
        Object.entries(current.completions).filter(([key]) => !key.startsWith(`${presetId}:`)),
      ),
    }));
    setScreen({ name: 'presets' });
  };

  const toggleTaskActive = (presetId: string, taskId: string) => {
    const preset = state.presets.find((item) => item.id === presetId);
    if (!preset) return;
    updatePreset({
      ...preset,
      tasks: preset.tasks.map((task) =>
        task.id === taskId
          ? { ...task, active: !isTaskVisible(task), visibleOnHome: !isTaskVisible(task) }
          : task,
      ),
    });
  };

  const goBack = () => {
    if (screen.name === 'task-form') return setScreen({ name: 'preset-detail', presetId: screen.presetId });
    if (screen.name === 'preset-form' && screen.presetId) return setScreen({ name: 'preset-detail', presetId: screen.presetId });
    if (screen.name === 'preset-form') return setScreen({ name: 'presets' });
    if (screen.name === 'preset-detail') return setScreen({ name: 'presets' });
    return setScreen({ name: 'home' });
  };

  const addAction = () => {
    if (screen.name === 'preset-detail') return setTaskModalPresetId(screen.presetId);
    const firstPreset = state.presets[0];
    if (firstPreset) setTaskModalPresetId(firstPreset.id);
    else setScreen({ name: 'preset-form' });
  };

  const finishOnboarding = (nextState: AppState, nextScreen: Screen = { name: 'home' }) => {
    saveOnboardingCompleted(true);
    setOnboardingCompleted(true);
    setState(nextState);
    setHomeTab(nextState.settings.defaultHomeTab ?? 'daily');
    setScreen(nextScreen);
  };

  const startWithGames = (presetIds: string[]) => {
    if (!presetIds.length) {
      setToast({ message: 'ゲームを1つ以上選択してください' });
      return;
    }
    finishOnboarding(createStarterState(presetIds), { name: 'home' });
  };

  const startCustomGame = () => {
    finishOnboarding(createStarterState([]), { name: 'preset-form' });
  };

  const restoreFromBackupPayload = (payload: BackupPayload) => {
    const restoredState: AppState = {
      presets: payload.data.presets,
      completions: payload.data.completions ?? {},
      settings: {
        ...defaultState.settings,
        ...payload.data.settings,
      },
    };
    finishOnboarding(restoredState, { name: 'home' });
  };

  const renderScreen = () => {
    if (screen.name === 'presets') {
      return (
        <PresetList
          presets={state.presets}
          onOpen={(presetId) => setScreen({ name: 'preset-detail', presetId })}
          onCreate={() => setScreen({ name: 'preset-form' })}
        />
      );
    }

    if (screen.name === 'preset-detail') {
      const preset = state.presets.find((item) => item.id === screen.presetId);
      if (!preset) return <EmptyState title="ゲームが見つかりません" />;
      return (
        <PresetDetail
          preset={preset}
          settings={state.settings}
          completions={state.completions}
          onComplete={completeTask}
          onEditPreset={() => setScreen({ name: 'preset-form', presetId: preset.id })}
          onAddTask={() => setTaskModalPresetId(preset.id)}
          onEditTask={(taskId) => setScreen({ name: 'task-form', presetId: preset.id, taskId })}
          onToggleTaskActive={(taskId) => toggleTaskActive(preset.id, taskId)}
          onUncomplete={uncompleteTask}
          onDeletePreset={() => deletePreset(preset.id)}
        />
      );
    }

    if (screen.name === 'task-form') {
      const preset = state.presets.find((item) => item.id === screen.presetId);
      if (!preset) return <EmptyState title="ゲームが見つかりません" />;
      const task = preset.tasks.find((item) => item.id === screen.taskId);
      return (
        <TaskForm
          presets={state.presets}
          preset={preset}
          task={task}
          onCancel={() => setScreen({ name: 'preset-detail', presetId: preset.id })}
          onSave={(nextPresetId, nextTask) => {
            const nextPreset = state.presets.find((item) => item.id === nextPresetId);
            if (!nextPreset) return;
            if (task && nextPresetId !== preset.id) {
              updatePreset({ ...preset, tasks: preset.tasks.filter((item) => item.id !== task.id) });
              updatePreset({ ...nextPreset, tasks: [...nextPreset.tasks, nextTask] });
              setScreen({ name: 'preset-detail', presetId: nextPreset.id });
              return;
            }
            updatePreset({
              ...nextPreset,
              tasks: task
                ? nextPreset.tasks.map((item) => (item.id === task.id ? nextTask : item))
                : [...nextPreset.tasks, nextTask],
            });
            setScreen({ name: 'preset-detail', presetId: nextPreset.id });
          }}
          onDelete={() => {
            if (!task) return;
            updatePreset({ ...preset, tasks: preset.tasks.filter((item) => item.id !== task.id) });
            setScreen({ name: 'preset-detail', presetId: preset.id });
          }}
        />
      );
    }

    if (screen.name === 'preset-form') {
      const preset = screen.presetId ? state.presets.find((item) => item.id === screen.presetId) : undefined;
      return (
        <PresetForm
          preset={preset}
          onCancel={() => setScreen(preset ? { name: 'preset-detail', presetId: preset.id } : { name: 'presets' })}
          onSave={(nextPreset) => {
            updatePreset(nextPreset);
            setScreen({ name: 'preset-detail', presetId: nextPreset.id });
          }}
        />
      );
    }

    if (screen.name === 'settings') {
      return (
        <SettingsSimple
          state={state}
          onChange={(nextState) => {
            setState(nextState);
            setHomeTab(nextState.settings.defaultHomeTab);
          }}
          onNotify={(message) => setToast({ message })}
          onCompleteOnboarding={() => {
            saveOnboardingCompleted(true);
            setOnboardingCompleted(true);
          }}
          onReset={() => {
            clearSavedState();
            setState(defaultState);
            setToast(null);
          }}
        />
      );
    }

    if (screen.name === 'info') {
      return <InfoNew />;
    }

    return (
      <HomeV2
        tab={homeTab}
        setTab={setHomeTab}
        presets={state.presets.filter((preset) => preset.visibleOnHome)}
        settings={state.settings}
        completions={state.completions}
        now={now}
        autoCollapseCompleted={state.settings.autoCollapseCompleted}
        onComplete={completeTask}
        onUncomplete={uncompleteTask}
        onOpenTaskDetail={(presetId, taskId) => setTaskDetailRef({ presetId, taskId })}
      />
    );
  };

  const currentTab = activeTab(screen);
  const showBack = !['home', 'presets', 'settings', 'info'].includes(screen.name);

  if (!onboardingCompleted) {
    return (
      <div className={`${state.settings.compactMode ? 'app compact' : 'app'} theme-${resolvedTheme}`}>
        <div className="phoneShell onboardingShell">
          <OnboardingScreen
            availablePresets={defaultState.presets}
            onStart={startWithGames}
            onCreateCustom={startCustomGame}
            onRestore={restoreFromBackupPayload}
            onNotify={(message) => setToast({ message })}
          />
        </div>
        {toast && (
          <div className="toast" role="status">
            <span>{toast.message}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`${state.settings.compactMode ? 'app compact' : 'app'} theme-${resolvedTheme}`}>
      <div className="phoneShell">
        <header className="appHeader">
          {showBack ? (
            <button className="navIcon" type="button" onClick={goBack} aria-label="戻る">
              ‹
            </button>
          ) : (
            <span className="navIcon ghostSlot" />
          )}
          <button className="titleButton" type="button" onClick={() => setScreen({ name: 'home' })}>
            Loopit
          </button>
          <button className="navIcon" type="button" onClick={() => setScreen({ name: 'settings' })} aria-label="設定">
            ⚙
          </button>
        </header>
        <main ref={mainRef}>{renderScreen()}</main>
        <button className="fab" type="button" onClick={addAction} aria-label="追加">
          +
        </button>
        <nav className="bottomNav" aria-label="メイン">
          <button className={currentTab === 'home' ? 'active' : ''} onClick={() => setScreen({ name: 'home' })}>
            <span>⌂</span>
            ホーム
          </button>
          <button className={currentTab === 'presets' ? 'active' : ''} onClick={() => setScreen({ name: 'presets' })}>
            <span>▣</span>
            ゲーム
          </button>
          <span className="navActionSlot" aria-hidden="true" />
          <button className={currentTab === 'settings' ? 'active' : ''} onClick={() => setScreen({ name: 'settings' })}>
            <span>⚙</span>
            設定
          </button>
          <button className={currentTab === 'info' ? 'active' : ''} onClick={() => setScreen({ name: 'info' })}>
            <span>ⓘ</span>
            情報
          </button>
        </nav>
        {taskModalPresetId && (
          <TaskCreateModal
            presets={state.presets}
            initialPresetId={taskModalPresetId}
            onClose={() => setTaskModalPresetId(null)}
            onSave={(presetId, task) => {
              const preset = state.presets.find((item) => item.id === presetId);
              if (!preset) return;
              updatePreset({ ...preset, tasks: [...preset.tasks, task] });
              setTaskModalPresetId(null);
            }}
          />
        )}
        {taskDetailRef && (
          <TaskDetailModal
            taskRef={taskDetailRef}
            presets={state.presets}
            onClose={() => setTaskDetailRef(null)}
            onEdit={(presetId, taskId) => {
              setTaskDetailRef(null);
              setScreen({ name: 'task-form', presetId, taskId });
            }}
          />
        )}
      </div>
      {toast && (
        <div className="toast" role="status">
          <span>{toast.message}</span>
          {toast.presetId && toast.taskId && (
            <button type="button" onClick={undoComplete}>
              取り消す
            </button>
          )}
        </div>
      )}
      <div className="completionEffectLayer" aria-hidden="true">
        {completionEffects.map((effect) => (
          <span
            className="completionSpark"
            key={effect.id}
            style={{ left: effect.x, top: effect.y } as CSSProperties}
          />
        ))}
      </div>
    </div>
  );
}

function HomeV2({
  tab,
  setTab,
  presets,
  settings,
  completions,
  now,
  autoCollapseCompleted,
  onComplete,
  onUncomplete,
  onOpenTaskDetail,
}: {
  tab: HomeTab;
  setTab: (tab: HomeTab) => void;
  presets: Preset[];
  settings: AppState['settings'];
  completions: AppState['completions'];
  now: Date;
  autoCollapseCompleted: boolean;
  onComplete: (presetId: string, taskId: string, point?: { x: number; y: number }) => void;
  onUncomplete: (presetId: string, taskId: string) => void;
  onOpenTaskDetail: (presetId: string, taskId: string) => void;
}) {
  const targetTypes = homeTabResetTypes[tab];
  const refs = presets.flatMap((preset) =>
    preset.tasks
      .filter((task) => isTaskVisible(task) && targetTypes.includes(getTaskType(task)))
      .map((task) => ({ preset, task })),
  );
  const completedRefs = refs.filter(({ preset, task }) =>
    isTaskCompleted(preset, task, completions[completionKey(preset.id, task.id)], settings),
  );
  const openRefs = refs.filter(({ preset, task }) =>
    !isTaskCompleted(preset, task, completions[completionKey(preset.id, task.id)], settings),
  );
  const completeRate = refs.length ? Math.round((completedRefs.length / refs.length) * 100) : 0;

  return (
    <section className="screen">
      <div className="segmented homeTabs">
        {(Object.keys(homeTabLabels) as HomeTab[]).map((key) => (
          <button className={tab === key ? 'active' : ''} onClick={() => setTab(key)} key={key}>
            {homeTabLabels[key]}
          </button>
        ))}
      </div>

      <div className="summaryCard">
        <div className="shieldIcon">□</div>
        <div>
          <strong>残り {openRefs.length}件</strong>
          <small>未完了タスク</small>
        </div>
        <div className="progressRing" style={{ '--rate': `${completeRate * 3.6}deg` } as CSSProperties}>
          <span><AnimatedNumber value={completeRate} suffix="%" /></span>
        </div>
      </div>
      {tab === 'daily' && refs.length > 0 && openRefs.length === 0 && (
        <div className="allDoneMessage">本日のタスクを全て消化しました！えらい！</div>
      )}

      <div className="gameAccordionStack" key={tab}>
        {presets.map((preset, index) => {
          const presetRefs = preset.tasks
            .filter((task) => isTaskVisible(task) && targetTypes.includes(getTaskType(task)))
            .map((task) => ({ preset, task }));
          const presetDoneRefs = presetRefs.filter(({ task }) =>
            isTaskCompleted(preset, task, completions[completionKey(preset.id, task.id)], settings),
          );
          const presetOpenRefs = presetRefs.filter(({ task }) =>
            !isTaskCompleted(preset, task, completions[completionKey(preset.id, task.id)], settings),
          );

          return (
            <GameAccordion
              key={preset.id}
              preset={preset}
              tab={tab}
              now={now}
              autoCollapseCompleted={autoCollapseCompleted}
              openRefs={presetOpenRefs}
              completedRefs={presetDoneRefs}
              defaultOpen={index === 0}
              onComplete={onComplete}
              onUncomplete={onUncomplete}
              onOpenTaskDetail={onOpenTaskDetail}
            />
          );
        })}
      </div>
    </section>
  );
}

function GameAccordion({
  preset,
  tab,
  now,
  autoCollapseCompleted,
  openRefs,
  completedRefs,
  defaultOpen,
  onComplete,
  onUncomplete,
  onOpenTaskDetail,
}: {
  preset: Preset;
  tab: HomeTab;
  now: Date;
  autoCollapseCompleted: boolean;
  openRefs: TaskRef[];
  completedRefs: TaskRef[];
  defaultOpen: boolean;
  onComplete: (presetId: string, taskId: string, point?: { x: number; y: number }) => void;
  onUncomplete: (presetId: string, taskId: string) => void;
  onOpenTaskDetail: (presetId: string, taskId: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const total = openRefs.length + completedRefs.length;
  const completeRate = total ? Math.round((completedRefs.length / total) * 100) : 0;

  return (
    <details className="gameAccordion" open={isOpen}>
      <summary
        className="gameAccordionHeader"
        onClick={(event) => {
          event.preventDefault();
          setIsOpen((current) => !current);
        }}
      >
        <GameIcon preset={preset} large />
        <div className="gameHeaderText">
          <h2>{preset.name}</h2>
          {tab === 'daily' && <small>{resetTextForPreset(preset, now)}</small>}
        </div>
        <div className="gameProgressText">
          <strong>
            <AnimatedNumber value={completedRefs.length} /> / <AnimatedNumber value={total} />
          </strong>
        </div>
        <div className="miniProgressRing" style={{ '--rate': `${completeRate * 3.6}deg` } as CSSProperties}>
          <AnimatedNumber value={completeRate} suffix="%" />
        </div>
        <span className="accordionChevron">⌄</span>
      </summary>
      <div className="gameAccordionBody">
        <HomeTaskRowsRich
          refs={openRefs}
          onComplete={onComplete}
          onOpenTaskDetail={onOpenTaskDetail}
          showResetInfo={tab === 'periodic'}
          now={now}
        />
        <HomeCompletedAccordion refs={completedRefs} onUncomplete={onUncomplete} defaultOpen={!autoCollapseCompleted} />
      </div>
    </details>
  );
}

function HomeTaskRowsRich({
  refs,
  onComplete,
  onOpenTaskDetail,
  showResetInfo,
  now,
}: {
  refs: TaskRef[];
  onComplete: (presetId: string, taskId: string, point?: { x: number; y: number }) => void;
  onOpenTaskDetail: (presetId: string, taskId: string) => void;
  showResetInfo?: boolean;
  now: Date;
}) {
  const [exitingRefs, setExitingRefs] = useState<TaskRef[]>([]);
  const [completionPhases, setCompletionPhases] = useState<Record<string, 'celebrating' | 'leaving'>>({});
  const previousRefs = useRef<TaskRef[]>(refs);
  const suppressExitKeys = useRef<Set<string>>(new Set());

  useEffect(() => {
    const currentKeys = new Set(refs.map(({ preset, task }) => `${preset.id}:${task.id}`));
    const removedRefs = previousRefs.current.filter(({ preset, task }) => {
      const key = `${preset.id}:${task.id}`;
      if (currentKeys.has(key)) return false;
      if (suppressExitKeys.current.has(key)) {
        suppressExitKeys.current.delete(key);
        return false;
      }
      return true;
    });
    if (removedRefs.length) {
      setExitingRefs((current) => {
        const currentExitKeys = new Set(current.map(({ preset, task }) => `${preset.id}:${task.id}`));
        return [...current, ...removedRefs.filter(({ preset, task }) => !currentExitKeys.has(`${preset.id}:${task.id}`))];
      });
      window.setTimeout(() => {
        setExitingRefs((current) =>
          current.filter(({ preset, task }) => !removedRefs.some((item) => item.preset.id === preset.id && item.task.id === task.id)),
        );
      }, 460);
    }
    previousRefs.current = refs;
  }, [refs]);

  const rows = [...refs.map((ref) => ({ ...ref, exiting: false })), ...exitingRefs.map((ref) => ({ ...ref, exiting: true }))];
  const startComplete = (ref: TaskRef, point: { x: number; y: number }) => {
    const key = `${ref.preset.id}:${ref.task.id}`;
    if (completionPhases[key]) return;
    setCompletionPhases((current) => ({ ...current, [key]: 'celebrating' }));
    window.setTimeout(() => {
      setCompletionPhases((current) => ({ ...current, [key]: 'leaving' }));
    }, 520);
    window.setTimeout(() => {
      suppressExitKeys.current.add(key);
      onComplete(ref.preset.id, ref.task.id);
      setCompletionPhases((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
    }, 1080);
  };

  if (!rows.length) return <EmptyState title="未完了タスクはありません" />;
  return (
    <div className="homeTaskRows">
      {rows.map(({ preset, task, exiting }) => {
        const key = `${preset.id}:${task.id}`;
        const phase = completionPhases[key];
        const completing = exiting || !!phase;
        return (
        <article className={phase ? `homeTaskRow ${phase}` : exiting ? 'homeTaskRow leaving' : 'homeTaskRow'} key={`${preset.id}:${task.id}${exiting ? ':exit' : ''}`}>
          <button
            className="homeTaskCheckButton"
            disabled={completing}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              startComplete({ preset, task }, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
            }}
            aria-label={`${task.title}を完了`}
          >
            <span className="checkOrb" style={{ borderColor: preset.color }} />
          </button>
          <button className="homeTaskDetailButton" disabled={completing} onClick={() => onOpenTaskDetail(preset.id, task.id)}>
            <strong>{task.title}</strong>
            {showResetInfo && <small>{resetInfoForTask(preset, task, now)}</small>}
          </button>
        </article>
      );
      })}
    </div>
  );
}

function HomeTaskRows({
  refs,
  onComplete,
  onOpenTaskDetail,
  showResetInfo,
  now,
}: {
  refs: TaskRef[];
  onComplete: (presetId: string, taskId: string, point?: { x: number; y: number }) => void;
  onOpenTaskDetail: (presetId: string, taskId: string) => void;
  showResetInfo?: boolean;
  now: Date;
}) {
  if (!refs.length) return <EmptyState title="未完了タスクはありません" />;
  return (
    <div className="homeTaskRows">
      {refs.map(({ preset, task }) => (
        <article className="homeTaskRow" key={`${preset.id}:${task.id}`}>
          <button className="homeTaskCheckButton" onClick={() => onComplete(preset.id, task.id)} aria-label={`${task.title}を完了`}>
            <span className="checkOrb" style={{ borderColor: preset.color }} />
          </button>
          <button className="homeTaskDetailButton" onClick={() => onOpenTaskDetail(preset.id, task.id)}>
            <strong>{task.title}</strong>
            {showResetInfo && <small>{resetInfoForTask(preset, task, now)}</small>}
          </button>
        </article>
      ))}
    </div>
  );
}

function HomeCompletedAccordion({
  refs,
  onUncomplete,
  defaultOpen,
}: {
  refs: TaskRef[];
  onUncomplete: (presetId: string, taskId: string) => void;
  defaultOpen?: boolean;
}) {
  return (
    <details className="homeCompletedBox" open={defaultOpen}>
      <summary>完了済み（{refs.length}）</summary>
      {refs.length ? (
        <div className="homeDoneRows">
          {refs.map(({ preset, task }) => (
            <button className="homeDoneRow" key={`${preset.id}:${task.id}`} onClick={() => onUncomplete(preset.id, task.id)}>
              <span className="doneCheckOrb" />
              <strong>{task.title}</strong>
            </button>
          ))}
        </div>
      ) : (
        <p className="muted">まだ完了済みタスクはありません。</p>
      )}
    </details>
  );
}

function TaskDetailModal({
  taskRef,
  presets,
  onClose,
  onEdit,
}: {
  taskRef: { presetId: string; taskId: string };
  presets: Preset[];
  onClose: () => void;
  onEdit: (presetId: string, taskId: string) => void;
}) {
  const preset = presets.find((item) => item.id === taskRef.presetId);
  const task = preset?.tasks.find((item) => item.id === taskRef.taskId);
  if (!preset || !task) return null;
  const taskType = getTaskType(task);

  return (
    <div className="modalBackdrop" role="presentation" onClick={onClose}>
      <section className="taskModal taskDetailModal" role="dialog" aria-modal="true" aria-labelledby="task-detail-title" onClick={(event) => event.stopPropagation()}>
        <div className="modalHeader">
          <h2 id="task-detail-title">タスク詳細</h2>
          <button className="navIcon" type="button" onClick={onClose} aria-label="閉じる">
            ×
          </button>
        </div>
        <div className="taskDetailBody">
          <div>
            <p className="sectionLabel">タスク名</p>
            <h3>{task.title}</h3>
          </div>
          <div className="detailInfoGrid">
            <div className="infoTile">
              <small>対象ゲーム</small>
              <strong>{preset.name}</strong>
            </div>
            <div className="infoTile">
              <small>種別</small>
              <strong>{resetLabels[taskType]}</strong>
            </div>
          </div>
          {taskType !== 'manual' && (
            <div className="infoTile">
              <small>リセット</small>
              <strong>{resetInfoForTask(preset, task, new Date())}</strong>
            </div>
          )}
          {task.memo && (
            <div className="infoTile">
              <small>メモ</small>
              <strong>{task.memo}</strong>
            </div>
          )}
          <div className="actionRow modalActions">
            <button className="ghostButton" type="button" onClick={onClose}>
              閉じる
            </button>
            <button className="primaryButton" type="button" onClick={() => onEdit(preset.id, task.id)}>
              編集
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

function Home({
  tab,
  setTab,
  presets,
  settings,
  completions,
  openRefs,
  completedRefs,
  completeRate,
  onComplete,
  onOpenPreset,
}: {
  tab: 'today' | 'games';
  setTab: (tab: 'today' | 'games') => void;
  presets: Preset[];
  settings: AppState['settings'];
  completions: AppState['completions'];
  openRefs: TaskRef[];
  completedRefs: TaskRef[];
  completeRate: number;
  onComplete: (presetId: string, taskId: string, point?: { x: number; y: number }) => void;
  onOpenPreset: (presetId: string) => void;
}) {
  return (
    <section className="screen">
      <div className="segmented">
        <button className={tab === 'today' ? 'active' : ''} onClick={() => setTab('today')}>
          今日やること
        </button>
        <button className={tab === 'games' ? 'active' : ''} onClick={() => setTab('games')}>
          ゲーム別
        </button>
      </div>

      {tab === 'today' ? (
        <>
          <div className="summaryCard">
            <div className="shieldIcon">□</div>
            <div>
              <strong>残り {openRefs.length}件</strong>
              <small>全ゲームの未完了タスク</small>
            </div>
            <div className="progressRing" style={{ '--rate': `${completeRate * 3.6}deg` } as CSSProperties}>
              <span>{completeRate}%</span>
            </div>
          </div>
          <TaskList refs={openRefs} emptyText="今の周期で残っているタスクはありません" onComplete={onComplete} />
          <CompletedAccordion refs={completedRefs} />
        </>
      ) : (
        <div className="presetStack">
          {presets.map((preset) => {
            const presetRefs = preset.tasks
              .filter((task) => task.active)
              .map((task) => ({ preset, task }))
              .filter(({ task }) => !isTaskCompleted(preset, task, completions[completionKey(preset.id, task.id)], settings));
            return (
              <article className="panel" key={preset.id}>
                <button className="panelHeader asButton" onClick={() => onOpenPreset(preset.id)}>
                  <GameIcon preset={preset} />
                  <div>
                    <h2>{preset.name}</h2>
                    <small>次回リセットまで 04:18:32</small>
                  </div>
                  <span className="chevron">›</span>
                </button>
                <CategoryTaskGroups refs={presetRefs} onComplete={onComplete} />
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function PresetList({
  presets,
  onOpen,
  onCreate,
}: {
  presets: Preset[];
  onOpen: (presetId: string) => void;
  onCreate: () => void;
}) {
  return (
    <section className="screen">
      <ScreenTitle title="ゲーム管理" actionLabel="＋" onAction={onCreate} />
      <SectionLabel>ホームに表示</SectionLabel>
      <div className="presetSwitchList">
        {presets.map((preset) => (
          <button className="presetRow" key={preset.id} onClick={() => onOpen(preset.id)}>
            <GameIcon preset={preset} />
            <strong>{preset.name}</strong>
            <span className="switch on" />
          </button>
        ))}
      </div>
      <SectionLabel>すべてのゲーム</SectionLabel>
      <div className="presetSwitchList">
        {presets.map((preset) => (
          <button className="presetRow slim" key={preset.id} onClick={() => onOpen(preset.id)}>
            <GameIcon preset={preset} />
            <span>{preset.name}</span>
            <span className="chevron">›</span>
            <span className="handle">≡</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function PresetDetail({
  preset,
  settings,
  completions,
  onComplete,
  onEditPreset,
  onAddTask,
  onEditTask,
  onToggleTaskActive,
  onUncomplete,
  onDeletePreset,
}: {
  preset: Preset;
  settings: AppState['settings'];
  completions: AppState['completions'];
  onComplete: (presetId: string, taskId: string) => void;
  onEditPreset: () => void;
  onAddTask: () => void;
  onEditTask: (taskId: string) => void;
  onToggleTaskActive: (taskId: string) => void;
  onUncomplete: (presetId: string, taskId: string) => void;
  onDeletePreset: () => void;
}) {
  const refs = preset.tasks.filter(isTaskVisible).map((task) => ({ preset, task }));
  const hiddenRefs = preset.tasks.filter((task) => !isTaskVisible(task)).map((task) => ({ preset, task }));
  const openRefs = refs.filter(({ task }) => !isTaskCompleted(preset, task, completions[completionKey(preset.id, task.id)], settings));
  const doneRefs = refs.filter(({ task }) => isTaskCompleted(preset, task, completions[completionKey(preset.id, task.id)], settings));
  const grouped = groupBy(openRefs, ({ task }) => getTaskType(task));

  return (
    <section className="screen">
      <div className="detailTop">
        <GameIcon preset={preset} large />
        <div>
          <h1>{preset.name}</h1>
          <small>次回リセットまで 04:18:32</small>
        </div>
        <button className="textButton" onClick={onEditPreset}>
          編集
        </button>
      </div>
      {resetOptions.map((type) =>
        grouped[type]?.length ? (
          <section className="detailGroup" key={type}>
            <div className="detailGroupHeader">
              <span className={resetTone[type]}>{resetLabels[type]}</span>
              <small>{type === 'season' ? '終了まで25日' : '毎日 05:00'}</small>
            </div>
            <TaskList
              refs={grouped[type]}
              onComplete={onComplete}
              onEditTask={onEditTask}
              onToggleTaskActive={onToggleTaskActive}
              compact
            />
          </section>
        ) : null,
      )}
      {hiddenRefs.length > 0 && (
        <section className="detailGroup hiddenTaskGroup">
          <div className="detailGroupHeader">
            <span>非表示</span>
            <small>{hiddenRefs.length}件</small>
          </div>
          <TaskList
            refs={hiddenRefs}
            onComplete={onComplete}
            onEditTask={onEditTask}
            onToggleTaskActive={onToggleTaskActive}
            compact
            disableComplete
          />
        </section>
      )}
      <button className="primaryButton wide" onClick={onAddTask}>
        ＋ タスクを追加
      </button>
      <CompletedAccordion refs={doneRefs} onUncomplete={onUncomplete} />
      {!preset.builtIn && (
        <button className="dangerButton wide" onClick={onDeletePreset}>
          ゲームを削除
        </button>
      )}
    </section>
  );
}

function TaskEditorForm({
  presets,
  initialPresetId,
  task,
  submitLabel,
  cancelLabel,
  autoFocus,
  modal,
  onSave,
  onCancel,
  onDelete,
}: {
  presets: Preset[];
  initialPresetId: string;
  task?: Task;
  submitLabel: string;
  cancelLabel: string;
  autoFocus?: boolean;
  modal?: boolean;
  onSave: (presetId: string, task: Task) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const [presetId, setPresetId] = useState(task?.presetId ?? initialPresetId);
  const [title, setTitle] = useState(task?.title ?? '');
  const [type, setType] = useState<ResetType>(getTaskType(task ?? createTask()));
  const [visibleOnHome, setVisibleOnHome] = useState(task ? isTaskVisible(task) : true);
  const [biweeklyBaseDate, setBiweeklyBaseDate] = useState(task?.biweeklyBaseDate ?? today);
  const [biweeklyResetTime, setBiweeklyResetTime] = useState(task?.biweeklyResetTime ?? '05:00');
  const [seasonEndDate, setSeasonEndDate] = useState(task?.seasonEndDate ?? today);
  const [seasonEndTime, setSeasonEndTime] = useState(task?.seasonEndTime ?? '04:59');
  const [memo, setMemo] = useState(task?.memo ?? '');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || !presetId) return;
    onSave(presetId, {
      ...(task ?? createTask()),
      presetId,
      title: title.trim(),
      type,
      resetType: type,
      category: resetLabels[type],
      visibleOnHome,
      active: visibleOnHome,
      isCompleted: task?.isCompleted ?? false,
      biweeklyBaseDate: type === 'biweekly' ? biweeklyBaseDate : undefined,
      biweeklyResetTime: type === 'biweekly' ? biweeklyResetTime : undefined,
      seasonEndDate: type === 'season' ? seasonEndDate : undefined,
      seasonEndTime: type === 'season' ? seasonEndTime : undefined,
      memo: memo.trim(),
      sortOrder: task?.sortOrder ?? Date.now(),
    });
  };

  return (
    <form className={modal ? 'formPanel modalForm' : 'formPanel'} onSubmit={submit}>
      <label>
        対象ゲーム
        <select value={presetId} onChange={(event) => setPresetId(event.target.value)} required>
          {presets.map((preset) => (
            <option value={preset.id} key={preset.id}>
              {preset.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        タスク名
        <input autoFocus={autoFocus} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="スタミナ消費" required />
      </label>
      <label>
        タスク種別
        <select value={type} onChange={(event) => setType(event.target.value as ResetType)} required>
          {resetOptions.map((option) => (
            <option value={option} key={option}>
              {resetLabels[option]}
            </option>
          ))}
        </select>
      </label>
      <div className="toggleField standalone">
        <span>ホームに表示</span>
        <input type="checkbox" checked={visibleOnHome} onChange={(event) => setVisibleOnHome(event.target.checked)} />
      </div>

      {(type === 'biweekly' || type === 'season') && (
        <>
          <div className="formDivider" />
          <SectionLabel>種別ごとの設定</SectionLabel>
          {type === 'biweekly' && (
            <>
              <label>
                基準日
                <input type="date" value={biweeklyBaseDate} onChange={(event) => setBiweeklyBaseDate(event.target.value)} />
              </label>
              <label>
                リセット時刻
                <input type="time" value={biweeklyResetTime} onChange={(event) => setBiweeklyResetTime(event.target.value)} />
              </label>
            </>
          )}
          {type === 'season' && (
            <>
              <label>
                終了日
                <input type="date" value={seasonEndDate} onChange={(event) => setSeasonEndDate(event.target.value)} />
              </label>
              <label>
                終了時刻
                <input type="time" value={seasonEndTime} onChange={(event) => setSeasonEndTime(event.target.value)} />
              </label>
            </>
          )}
        </>
      )}

      <div className="formDivider" />
      <SectionLabel>詳細設定</SectionLabel>
      <label>
        メモ
        <textarea value={memo} onChange={(event) => setMemo(event.target.value)} rows={4} placeholder="週末にまとめてやる" />
      </label>
      <div className={modal ? 'actionRow modalActions' : 'actionRow'}>
        <button className="ghostButton" type="button" onClick={onCancel}>
          {cancelLabel}
        </button>
        <button className="primaryButton" type="submit">
          {submitLabel}
        </button>
        {onDelete && (
          <button className="dangerButton" type="button" onClick={onDelete}>
            削除
          </button>
        )}
      </div>
    </form>
  );
}

function TaskForm({
  presets,
  preset,
  task,
  onSave,
  onCancel,
  onDelete,
}: {
  presets: Preset[];
  preset: Preset;
  task?: Task;
  onSave: (presetId: string, task: Task) => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  return (
    <section className="screen">
      <ScreenTitle title={task ? 'タスク編集' : 'タスク追加'} />
      <TaskEditorForm
        presets={presets}
        initialPresetId={preset.id}
        task={task}
        submitLabel="保存"
        cancelLabel="戻る"
        onSave={onSave}
        onCancel={onCancel}
        onDelete={task ? onDelete : undefined}
      />
    </section>
  );
}

function TaskCreateModal({
  presets,
  initialPresetId,
  onSave,
  onClose,
}: {
  presets: Preset[];
  initialPresetId: string;
  onSave: (presetId: string, task: Task) => void;
  onClose: () => void;
}) {
  return (
    <div className="modalBackdrop" role="presentation" onClick={onClose}>
      <section className="taskModal" role="dialog" aria-modal="true" aria-labelledby="task-create-title" onClick={(event) => event.stopPropagation()}>
        <div className="modalHeader">
          <h2 id="task-create-title">タスク追加</h2>
          <button className="navIcon" type="button" onClick={onClose} aria-label="閉じる">
            ×
          </button>
        </div>
        <TaskEditorForm
          presets={presets}
          initialPresetId={initialPresetId}
          submitLabel="追加"
          cancelLabel="キャンセル"
          autoFocus
          modal
          onSave={onSave}
          onCancel={onClose}
        />
      </section>
    </div>
  );
}

function PresetForm({
  preset,
  onSave,
  onCancel,
}: {
  preset?: Preset;
  onSave: (preset: Preset) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(preset?.name ?? '');
  const [color, setColor] = useState(preset?.color ?? '#8f4cff');
  const [visibleOnHome, setVisibleOnHome] = useState(preset?.visibleOnHome ?? true);
  const [dailyResetTime, setDailyResetTime] = useState(preset?.dailyResetTime ?? '05:00');
  const [weeklyResetDay, setWeeklyResetDay] = useState(preset?.weeklyResetDay ?? 1);
  const [weeklyResetTime, setWeeklyResetTime] = useState(preset?.weeklyResetTime ?? '05:00');
  const [monthlyResetDay, setMonthlyResetDay] = useState(preset?.monthlyResetDay ?? 1);
  const [monthlyResetTime, setMonthlyResetTime] = useState(preset?.monthlyResetTime ?? '05:00');
  const [timezone, setTimezone] = useState(preset?.timezone ?? 'Asia/Tokyo');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    const base = preset ?? createPreset(name.trim());
    onSave({
      ...base,
      name: name.trim(),
      gameKey: base.gameKey || name.toLowerCase().replace(/\s+/g, '-'),
      color,
      visibleOnHome,
      timezone,
      dailyResetTime,
      weeklyResetDay,
      weeklyResetTime,
      monthlyResetDay,
      monthlyResetTime,
      builtIn: preset?.builtIn,
    });
  };

  return (
    <section className="screen">
      <ScreenTitle title={preset ? 'ゲーム編集' : 'ゲーム作成'} />
      <form className="formPanel" onSubmit={submit}>
        <label>
          ゲーム名
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder="カスタムゲーム" />
        </label>
        <label className="colorField">
          テーマカラー
          <span className="selectedColorText">
            <span className="selectedColorDot" style={{ background: color }} />
            {color.toUpperCase()}
          </span>
        </label>
        <div className="colorSwatches" aria-label="ゲームカラー">
          {presetColorOptions.map((option) => (
            <button
              className={color.toLowerCase() === option.toLowerCase() ? 'colorSwatch active' : 'colorSwatch'}
              key={option}
              type="button"
              style={{ background: option }}
              onClick={() => setColor(option)}
              aria-label={`${option}を選択`}
            />
          ))}
          <label className="colorPickerSwatch" style={{ background: color }} aria-label="自由に色を選択">
            <input type="color" value={color} onChange={(event) => setColor(event.target.value)} />
          </label>
        </div>
        <div className="toggleField standalone">
          <span>ホームに表示</span>
          <input type="checkbox" checked={visibleOnHome} onChange={(event) => setVisibleOnHome(event.target.checked)} />
        </div>

        <div className="formDivider" />
        <SectionLabel>日課リセット</SectionLabel>
        <label>
          リセット時刻
          <input type="time" value={dailyResetTime} onChange={(event) => setDailyResetTime(event.target.value)} />
        </label>

        <div className="formDivider" />
        <SectionLabel>週課リセット</SectionLabel>
        <label>
          リセット曜日
          <select value={weeklyResetDay} onChange={(event) => setWeeklyResetDay(Number(event.target.value))}>
            {weekDayOptions.map((day) => (
              <option value={day.value} key={day.value}>
                {day.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          リセット時刻
          <input type="time" value={weeklyResetTime} onChange={(event) => setWeeklyResetTime(event.target.value)} />
        </label>

        <div className="formDivider" />
        <SectionLabel>月課リセット</SectionLabel>
        <label>
          リセット日
          <select value={monthlyResetDay} onChange={(event) => setMonthlyResetDay(Number(event.target.value))}>
            {Array.from({ length: 31 }, (_, index) => index + 1).map((day) => (
              <option value={day} key={day}>
                {day}日
              </option>
            ))}
          </select>
        </label>
        <label>
          リセット時刻
          <input type="time" value={monthlyResetTime} onChange={(event) => setMonthlyResetTime(event.target.value)} />
        </label>

        <div className="formDivider" />
        <details className="advancedPanel">
          <summary>詳細設定</summary>
          <label>
            タイムゾーン
            <select value={timezone} onChange={(event) => setTimezone(event.target.value)}>
              <option value="Asia/Tokyo">UTC+9 Asia/Tokyo</option>
              <option value="UTC">UTC</option>
              <option value="America/Los_Angeles">UTC-8 America/Los_Angeles</option>
              <option value="Europe/London">UTC+0 Europe/London</option>
            </select>
          </label>
        </details>

        <div className="actionRow">
          <button className="primaryButton" type="submit">
            {preset ? '保存' : '作成'}
          </button>
          <button className="ghostButton" type="button" onClick={onCancel}>
            戻る
          </button>
        </div>
      </form>
    </section>
  );
}

function OnboardingScreen({
  availablePresets,
  onStart,
  onCreateCustom,
  onRestore,
  onNotify,
}: {
  availablePresets: Preset[];
  onStart: (presetIds: string[]) => void;
  onCreateCustom: () => void;
  onRestore: (payload: BackupPayload) => void;
  onNotify: (message: string) => void;
}) {
  const [selectedPresetIds, setSelectedPresetIds] = useState<string[]>(availablePresets.map((preset) => preset.id));
  const [showRestoreModal, setShowRestoreModal] = useState(false);
  const [restoreCode, setRestoreCode] = useState('');
  const [pendingRestore, setPendingRestore] = useState<BackupPayload | null>(null);

  const togglePreset = (presetId: string) => {
    setSelectedPresetIds((current) =>
      current.includes(presetId) ? current.filter((id) => id !== presetId) : [...current, presetId],
    );
  };

  const parseRestoreCode = () => {
    const trimmed = restoreCode.trim();
    if (!trimmed.startsWith(BACKUP_PREFIX)) {
      onNotify(/^LOOPIT_BACKUP_v\d+:/.test(trimmed) ? '対応していないバックアップバージョンです' : 'バックアップコードの形式が正しくありません');
      return;
    }

    try {
      const decoded = decodeBase64Url(trimmed.slice(BACKUP_PREFIX.length));
      const payload = validateBackupPayload(JSON.parse(decoded) as unknown);
      if (!payload) {
        onNotify('バックアップデータが壊れている可能性があります');
        return;
      }
      setPendingRestore(payload);
    } catch {
      onNotify('バックアップデータが壊れている可能性があります');
    }
  };

  const confirmRestore = () => {
    if (!pendingRestore) return;
    try {
      onRestore(pendingRestore);
      setPendingRestore(null);
      setShowRestoreModal(false);
      setRestoreCode('');
    } catch {
      onNotify('復元に失敗しました');
    }
  };

  return (
    <section className="screen onboardingScreen">
      <div className="onboardingHero">
        <p className="sectionLabel">Loopit</p>
        <h1>Loopitへようこそ</h1>
        <p>遊んでいるゲームを選ぶだけで、日課・週課・イベント管理をすぐに始められます。</p>
      </div>

      <div className="onboardingPanel">
        <SectionLabel>使うゲームを選択</SectionLabel>
        <p className="onboardingNote">
          他のゲームも今後のアップデートで追加予定です。また、自分で好きなゲームを追加することも可能です。
        </p>
        <div className="starterPresetList">
          {availablePresets.map((preset) => {
            const checked = selectedPresetIds.includes(preset.id);
            return (
              <button
                type="button"
                className={`starterPresetCard ${checked ? 'selected' : ''}`}
                key={preset.id}
                onClick={() => togglePreset(preset.id)}
              >
                <span className={`checkBox ${checked ? 'checked' : ''}`}>{checked ? '✓' : ''}</span>
                <GameIcon preset={preset} />
                <span>
                  <strong>{preset.name}</strong>
                  <small>{preset.tasks.length}件の初期タスク</small>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="onboardingActions">
        <button className="primaryButton" type="button" onClick={() => onStart(selectedPresetIds)} disabled={!selectedPresetIds.length}>
          選んだゲームではじめる
        </button>
        <span>または</span>
        <button className="ghostButton rowButton" type="button" onClick={onCreateCustom}>
          自分で作る
        </button>
        <button className="ghostButton rowButton" type="button" onClick={() => setShowRestoreModal(true)}>
          バックアップデータを読み込む
        </button>
      </div>

      {showRestoreModal && (
        <div className="modalBackdrop confirmBackdrop" role="dialog" aria-modal="true">
          <div className="confirmDialog">
            <h2>バックアップを復元</h2>
            <p>以前作成したLoopitのバックアップコードを貼り付けてください。</p>
            <textarea
              className="backupCodeArea"
              value={restoreCode}
              onChange={(event) => setRestoreCode(event.target.value)}
              placeholder="LOOPIT_BACKUP_v1: から始まるコード"
              rows={6}
            />
            <div className="actionRow">
              <button
                className="ghostButton"
                type="button"
                onClick={() => {
                  setShowRestoreModal(false);
                  setPendingRestore(null);
                }}
              >
                キャンセル
              </button>
              <button className="primaryButton" type="button" onClick={parseRestoreCode} disabled={!restoreCode.trim()}>
                復元する
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingRestore && (
        <div className="modalBackdrop confirmBackdrop" role="dialog" aria-modal="true">
          <div className="confirmDialog">
            <h2>バックアップを復元します</h2>
            <p>現在のデータは上書きされます。</p>
            <div className="backupMetaGrid">
              <span>ゲーム</span>
              <strong>{pendingRestore.presetCount}</strong>
              <span>タスク</span>
              <strong>{pendingRestore.taskCount}</strong>
              <span>作成日時</span>
              <strong>{new Date(pendingRestore.createdAt).toLocaleString('ja-JP')}</strong>
            </div>
            <div className="actionRow">
              <button className="ghostButton" type="button" onClick={() => setPendingRestore(null)}>
                キャンセル
              </button>
              <button className="primaryButton" type="button" onClick={confirmRestore}>
                復元する
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function SettingsSimple({
  state,
  onChange,
  onNotify,
  onCompleteOnboarding,
}: {
  state: AppState;
  onChange: (state: AppState) => void;
  onReset: () => void;
  onNotify: (message: string) => void;
  onCompleteOnboarding: () => void;
}) {
  const [backupCode, setBackupCode] = useState('');
  const [restoreCode, setRestoreCode] = useState('');
  const [pendingRestore, setPendingRestore] = useState<BackupPayload | null>(null);
  const [showDefaultResetConfirm, setShowDefaultResetConfirm] = useState(false);
  const changelog = [
    {
      version: `v${packageJson.version}`,
      items: ['初回リリース'],
    },
  ];

  const updateSettings = (settings: AppState['settings']) => onChange({ ...state, settings });

  const createBackup = () => {
    const payload: BackupPayload = {
      version: 1,
      createdAt: new Date().toISOString(),
      presetCount: state.presets.length,
      taskCount: countTasks(state.presets),
      appVersion: packageJson.version,
      data: state,
    };
    setBackupCode(`${BACKUP_PREFIX}${encodeBase64Url(JSON.stringify(payload))}`);
  };

  const copyBackupCode = async () => {
    if (!backupCode) return;
    try {
      await navigator.clipboard.writeText(backupCode);
      onNotify('バックアップコードをコピーしました');
    } catch {
      onNotify('コピーできませんでした');
    }
  };

  const parseBackupCode = () => {
    const trimmed = restoreCode.trim();
    if (!trimmed.startsWith(BACKUP_PREFIX)) {
      onNotify(/^LOOPIT_BACKUP_v\d+:/.test(trimmed) ? '対応していないバックアップバージョンです' : '形式が不正です');
      return;
    }

    try {
      const decoded = decodeBase64Url(trimmed.slice(BACKUP_PREFIX.length));
      const parsed = JSON.parse(decoded) as unknown;
      const payload = validateBackupPayload(parsed);
      if (!payload) {
        const maybeVersion = parsed && typeof parsed === 'object' ? (parsed as { version?: unknown }).version : undefined;
        onNotify(maybeVersion && maybeVersion !== 1 ? '対応していないバックアップバージョンです' : 'バックアップデータが破損しています');
        return;
      }
      setPendingRestore(payload);
    } catch {
      onNotify('バックアップデータが破損しています');
    }
  };

  const restoreBackup = () => {
    if (!pendingRestore) return;
    onChange({
      presets: pendingRestore.data.presets,
      completions: pendingRestore.data.completions ?? {},
      settings: {
        ...defaultState.settings,
        ...pendingRestore.data.settings,
      },
    });
    setPendingRestore(null);
    setRestoreCode('');
    onCompleteOnboarding();
    onNotify('バックアップを復元しました');
  };

  const resetToDefaults = () => {
    clearSavedState();
    localStorage.removeItem(OVERLAY_STORAGE_KEY);
    LEGACY_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
    onChange(cloneState(defaultState));
    onCompleteOnboarding();
    setShowDefaultResetConfirm(false);
    onNotify('デフォルトにリセットしました');
  };

  return (
    <section className="screen">
      <ScreenTitle title="設定" />
      <div className="settingsGroup simpleSettings">
        <div className="settingsSection">
          <SectionLabel>表示設定</SectionLabel>
          <div className="formPanel">
            <div className="settingsListItem">
              <span>テーマ</span>
              <div className="segmented settingsSegmented">
                {(['system', 'dark', 'light'] as AppState['settings']['theme'][]).map((theme) => (
                  <button
                    type="button"
                    className={state.settings.theme === theme ? 'active' : ''}
                    key={theme}
                    onClick={() => updateSettings({ ...state.settings, theme })}
                  >
                    {theme === 'system' ? 'システム' : theme === 'dark' ? 'ダーク' : 'ライト'}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="settingsSection">
          <SectionLabel>OBSオーバーレイ</SectionLabel>
          <div className="formPanel">
            <button className="ghostButton rowButton settingsNavButton" type="button" disabled>
              <span>OBS配信用オーバーレイ設定(準備中)</span>
              <span aria-hidden="true">›</span>
            </button>
          </div>
        </div>

        <div className="settingsSection">
          <SectionLabel>データ管理</SectionLabel>
          <div className="formPanel backupPanel">
            <div className="settingsBlock">
              <strong>バックアップ作成</strong>
              <button className="ghostButton rowButton" type="button" onClick={createBackup}>
                バックアップコードを作成
              </button>
              <textarea
                className="backupCodeArea"
                value={backupCode}
                readOnly
                placeholder="作成したバックアップコードがここに表示されます"
                rows={5}
              />
              <button className="primaryButton" type="button" onClick={copyBackupCode} disabled={!backupCode}>
                コピー
              </button>
            </div>

            <div className="settingsBlock">
              <strong>バックアップ復元</strong>
              <textarea
                className="backupCodeArea"
                value={restoreCode}
                onChange={(event) => setRestoreCode(event.target.value)}
                placeholder="LOOPIT_BACKUP_v1: から始まるコードを貼り付け"
                rows={5}
              />
              <button className="ghostButton rowButton" type="button" onClick={parseBackupCode} disabled={!restoreCode.trim()}>
                復元内容を確認
              </button>
            </div>

            <button className="dangerButton wide" type="button" onClick={() => setShowDefaultResetConfirm(true)}>
              初期状態にリセット
            </button>
          </div>
        </div>

        <div className="settingsSection">
          <SectionLabel>情報</SectionLabel>
          <div className="formPanel">
            <div className="settingsInfoRow">
              <span>バージョン</span>
              <strong>v{packageJson.version}</strong>
            </div>
            <div className="settingsBlock">
              <strong>更新履歴</strong>
              {changelog.map((entry) => (
                <div className="changelogEntry" key={entry.version}>
                  <span>{entry.version}</span>
                  <ul>
                    {entry.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <div className="settingsBlock">
              <strong>お問い合わせ</strong>
              <div className="contactLinks">
                <a href="https://x.com/" target="_blank" rel="noreferrer">X</a>
                <a href="https://discord.com/" target="_blank" rel="noreferrer">Discord</a>
                <a href="https://github.com/" target="_blank" rel="noreferrer">GitHub</a>
              </div>
            </div>
          </div>
        </div>
      </div>

      {pendingRestore && (
        <div className="modalBackdrop confirmBackdrop" role="dialog" aria-modal="true">
          <div className="confirmDialog">
            <h2>バックアップを復元しますか？</h2>
            <p>現在のデータは上書きされます。</p>
            <div className="backupMetaGrid">
              <span>プリセット数</span>
              <strong>{pendingRestore.presetCount}</strong>
              <span>タスク数</span>
              <strong>{pendingRestore.taskCount}</strong>
              <span>作成日時</span>
              <strong>{new Date(pendingRestore.createdAt).toLocaleString('ja-JP')}</strong>
            </div>
            <div className="actionRow">
              <button className="ghostButton" type="button" onClick={() => setPendingRestore(null)}>
                キャンセル
              </button>
              <button className="primaryButton" type="button" onClick={restoreBackup}>
                復元する
              </button>
            </div>
          </div>
        </div>
      )}

      {showDefaultResetConfirm && (
        <div className="modalBackdrop confirmBackdrop" role="dialog" aria-modal="true">
          <div className="confirmDialog">
            <h2>初期状態にリセットしますか？</h2>
            <p>現在のゲーム、タスク、設定は初期データで上書きされます。</p>
            <div className="backupMetaGrid">
              <span>初期ゲーム</span>
              <strong>NTE</strong>
              <span>初期タスク数</span>
              <strong>{countTasks(defaultState.presets)}</strong>
            </div>
            <div className="actionRow">
              <button className="ghostButton" type="button" onClick={() => setShowDefaultResetConfirm(false)}>
                キャンセル
              </button>
              <button className="dangerButton" type="button" onClick={resetToDefaults}>
                リセットする
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
function InfoNew() {
  const links = [
    {
      name: 'X',
      note: '最新情報・活動告知はこちら',
      url: 'https://x.com/Shibuki_Rui',
    },
    {
      name: 'Twitch',
      note: 'ゲーム配信はこちら',
      url: 'https://www.twitch.tv/ruirui0w0',
    },
    {
      name: 'YouTube',
      note: '歌ってみた・動画・配信アーカイブ',
      url: 'https://www.youtube.com/@shibukirui',
    },
  ];

  return (
    <section className="screen infoScreen">
      <ScreenTitle title="情報" />

      <div className="loopitHero">
        <div>
          <p className="sectionLabel">Loopit</p>
          <h1>Loopit</h1>
          <span>ルーピット</span>
          <p>ゲームの日課を、もっと快適に。</p>
        </div>
      </div>

      <div className="creatorCard">
        <img className="creatorIcon" src={shibukiRuiIcon} alt="紫吹ルイ" />
        <div className="creatorText">
          <p className="sectionLabel">開発者</p>
          <h2>紫吹ルイ</h2>
          <strong>Shibuki Rui</strong>
          <span>化け狐VTuber</span>
          <div className="creatorTags" aria-label="活動内容">
            <span>ゲーム配信</span>
            <span>歌ってみた</span>
            <span>便利ツール開発</span>
          </div>
          <p>ゲームをもっと楽しく、快適に。そんな想いでツールや企画を制作しています。</p>
        </div>
      </div>

      <div className="snsLinkGrid" aria-label="SNSリンク">
        {links.map((link) => (
          <a className={link.name === 'Twitch' ? 'snsLink featured' : 'snsLink'} href={link.url} target="_blank" rel="noopener noreferrer" key={link.name}>
            <strong>{link.name}</strong>
            <span>{link.note}</span>
          </a>
        ))}
      </div>

      <div className="streamCard">
        <h2>配信にもぜひ遊びに来てね！</h2>
        <p>
          雑談だけでも大歓迎です。Loopitの感想や、追加してほしい機能も配信で気軽に教えてください。
        </p>
        <a className="primaryButton wide linkButton" href="https://www.twitch.tv/ruirui0w0" target="_blank" rel="noopener noreferrer">
          Twitchで配信を見る
        </a>
      </div>

      <div className="formPanel">
        <SectionLabel>Loopitについて</SectionLabel>
        <p className="infoText">
          Loopitは、ゲームの日課・週課・イベント管理をもっと快適にするためのタスク管理アプリです。
          日課だけを表示したり、リセット時間を過ぎると自動で未完了に戻したり、複数ゲームをまとめて管理できます。
        </p>
      </div>

      <div className="formPanel">
        <SectionLabel>アプリ情報</SectionLabel>
        <div className="settingsInfoRow">
          <span>アプリ名</span>
          <strong>Loopit</strong>
        </div>
        <div className="settingsInfoRow">
          <span>読み方</span>
          <strong>ルーピット</strong>
        </div>
        <div className="settingsInfoRow">
          <span>バージョン</span>
          <strong>v{packageJson.version}</strong>
        </div>
        <div className="settingsInfoRow">
          <span>開発者</span>
          <strong>紫吹ルイ</strong>
        </div>
      </div>
    </section>
  );
}

function Info() {
  return (
    <section className="screen">
      <ScreenTitle title="情報" />
      <div className="profileCard">
        <div className="profileAvatar">GT</div>
        <div>
          <p className="sectionLabel">Developer</p>
          <h1>Loopit Creator</h1>
          <p>
            複数ゲームの日課・週課・シーズン消化を、スマホで迷わず進めるためのタスク管理アプリです。
          </p>
        </div>
      </div>
      <div className="infoGrid">
        <div className="infoTile">
          <small>Version</small>
          <strong>1.0.0</strong>
        </div>
        <div className="infoTile">
          <small>Storage</small>
          <strong>localStorage</strong>
        </div>
      </div>
      <div className="formPanel">
        <SectionLabel>開発者情報</SectionLabel>
        <p className="infoText">
          ここには制作者名、SNS、ポートフォリオ、問い合わせ先などを掲載できます。ゲーム好きに向けた制作実績や、
          今後追加したい機能のロードマップを載せる場所として使えます。
        </p>
        <button className="primaryButton wide" type="button">
          ポートフォリオを見る
        </button>
        <button className="ghostButton rowButton" type="button">
          X / SNS
        </button>
        <button className="ghostButton rowButton" type="button">
          お問い合わせ
        </button>
      </div>
      <div className="formPanel">
        <SectionLabel>このアプリについて</SectionLabel>
        <div className="doneItem">
          <span>バックエンド</span>
          <small>なし</small>
        </div>
        <div className="doneItem">
          <span>データ保存</span>
          <small>端末内のみ</small>
        </div>
        <div className="doneItem">
          <span>対象ゲーム</span>
          <small>NTE / 原神系の日課ゲーム</small>
        </div>
      </div>
    </section>
  );
}

function CategoryTaskGroups({
  refs,
  onComplete,
  onEditTask,
}: {
  refs: TaskRef[];
  onComplete: (presetId: string, taskId: string) => void;
  onEditTask?: (taskId: string) => void;
}) {
  const groups = groupBy(refs, ({ task }) => task.category || resetLabels[task.resetType]);
  if (!refs.length) return <EmptyState title="未完了タスクはありません" />;
  return (
    <div className="categoryStack">
      {Object.entries(groups).map(([category, items]) => (
        <section className="categoryGroup" key={category}>
          <div className="categoryHeader">
            <h3>{category}</h3>
            <small>{items.length}件</small>
          </div>
          <TaskList refs={items} onComplete={onComplete} onEditTask={onEditTask} compact />
        </section>
      ))}
    </div>
  );
}

function TaskList({
  refs,
  emptyText,
  onComplete,
  onEditTask,
  onToggleTaskActive,
  compact,
  disableComplete,
}: {
  refs: TaskRef[];
  emptyText?: string;
  onComplete: (presetId: string, taskId: string) => void;
  onEditTask?: (taskId: string) => void;
  onToggleTaskActive?: (taskId: string) => void;
  compact?: boolean;
  disableComplete?: boolean;
}) {
  if (!refs.length) return <EmptyState title={emptyText ?? 'タスクはありません'} />;
  return (
    <div className={compact ? 'taskList compactList' : 'taskList'}>
      {refs.map(({ preset, task }) => (
        <article className={isTaskVisible(task) ? 'taskCard' : 'taskCard hiddenTaskCard'} key={`${preset.id}:${task.id}`}>
          <button className="taskMain" onClick={() => !disableComplete && onComplete(preset.id, task.id)} disabled={disableComplete}>
            <span className="checkOrb" style={{ borderColor: preset.color }} />
            <span>
              <strong>{task.title}</strong>
              <small>
                {preset.name} / {resetLabels[getTaskType(task)]}
              </small>
            </span>
          </button>
          {onEditTask ? (
            <div className="detailTaskActions">
              {onToggleTaskActive && (
                <button className="visibilityButton" onClick={() => onToggleTaskActive(task.id)} aria-label={`${task.title}の表示を切り替え`}>
                  {isTaskVisible(task) ? '非表示' : '表示'}
                </button>
              )}
              <button className="iconButton editIconButton" onClick={() => onEditTask(task.id)} aria-label={`${task.title}を編集`}>
                ✎
              </button>
            </div>
          ) : (
            <span className={`resetBadge ${resetTone[getTaskType(task)]}`}>{resetLabels[getTaskType(task)]}</span>
          )}
        </article>
      ))}
    </div>
  );
}

function CompletedAccordion({
  refs,
  onUncomplete,
}: {
  refs: TaskRef[];
  onUncomplete?: (presetId: string, taskId: string) => void;
}) {
  return (
    <details className="completedBox">
      <summary>完了済み（{refs.length}）</summary>
      {refs.length ? (
        <div className="doneList">
          {refs.map(({ preset, task }) => (
            <button className="doneItem doneButtonItem" key={`${preset.id}:${task.id}`} onClick={() => onUncomplete?.(preset.id, task.id)}>
              <span className="doneCheckOrb" />
              <span>{task.title}</span>
              <small>{preset.name}</small>
            </button>
          ))}
        </div>
      ) : (
        <p className="muted">まだ完了済みタスクはありません。</p>
      )}
    </details>
  );
}

function ScreenTitle({ title, actionLabel, onAction }: { title: string; actionLabel?: string; onAction?: () => void }) {
  return (
    <div className="screenTitle">
      <h1>{title}</h1>
      {actionLabel && (
        <button className="textButton" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return <p className="sectionLabel">{children}</p>;
}

function GameIcon({ preset, large }: { preset: Preset; large?: boolean }) {
  const initial = Array.from(preset.name.trim())[0] ?? '?';
  return (
    <span className={large ? 'gameIcon large' : 'gameIcon'} style={{ '--game-color': preset.color } as CSSProperties} aria-label={`${preset.name} icon`}>
      {initial}
    </span>
  );
}

function EmptyState({ title }: { title: string }) {
  return <div className="emptyState">{title}</div>;
}

export default App;
