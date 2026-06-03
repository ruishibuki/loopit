export type ResetType = 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'season' | 'manual';

export type Task = {
  id: string;
  presetId?: string;
  title: string;
  type?: ResetType;
  category: string;
  resetType: ResetType;
  visibleOnHome?: boolean;
  isCompleted?: boolean;
  completedAt?: string;
  biweeklyBaseDate?: string;
  biweeklyResetTime?: string;
  seasonEndDate?: string;
  seasonEndTime?: string;
  memo?: string;
  active: boolean;
  sortOrder?: number;
};

export type Preset = {
  id: string;
  name: string;
  gameKey: string;
  color: string;
  visibleOnHome: boolean;
  timezone: string;
  dailyResetTime: string;
  weeklyResetDay: number;
  weeklyResetTime: string;
  monthlyResetDay: number;
  monthlyResetTime: string;
  seasonName?: string;
  seasonEndsAt?: string;
  tasks: Task[];
  builtIn?: boolean;
};

export type CompletionMap = Record<string, string>;

export type AppSettings = {
  weekStartsOn: 'monday' | 'sunday';
  compactMode: boolean;
  theme: 'system' | 'dark' | 'light';
  defaultHomeTab: 'daily' | 'periodic' | 'manual';
  autoCollapseCompleted: boolean;
};

export type AppState = {
  presets: Preset[];
  completions: CompletionMap;
  settings: AppSettings;
};

export type OverlaySettings = {
  theme: 'dark' | 'light';
  meterType: 'bar' | 'circle';
  showWeekly: boolean;
  showManual: boolean;
  presetIds: string[];
};

export type TaskRef = {
  preset: Preset;
  task: Task;
};
