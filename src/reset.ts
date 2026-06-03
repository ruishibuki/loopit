import type { AppSettings, Preset, ResetType, Task } from './types';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

const parseTime = (time = '05:00') => {
  const [hour, minute] = time.split(':').map(Number);
  return {
    hour: Number.isFinite(hour) ? hour : 5,
    minute: Number.isFinite(minute) ? minute : 0,
  };
};

const dateAtTime = (date: Date, time: string) => {
  const { hour, minute } = parseTime(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute, 0, 0);
};

const localKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

const dailyPeriodStart = (date: Date, resetTime: string) => {
  const todayReset = dateAtTime(date, resetTime);
  if (date >= todayReset) return todayReset;
  const previous = new Date(todayReset);
  previous.setDate(previous.getDate() - 1);
  return previous;
};

const weeklyPeriodStart = (date: Date, resetDay: number, resetTime: string) => {
  const candidate = dateAtTime(date, resetTime);
  const offset = (candidate.getDay() - resetDay + 7) % 7;
  candidate.setDate(candidate.getDate() - offset);
  if (date < candidate) candidate.setDate(candidate.getDate() - 7);
  return candidate;
};

const monthlyPeriodStart = (date: Date, resetDay: number, resetTime: string) => {
  const makeCandidate = (year: number, month: number) => {
    const lastDay = new Date(year, month + 1, 0).getDate();
    const day = Math.min(Math.max(resetDay, 1), lastDay);
    const candidate = new Date(year, month, day);
    return dateAtTime(candidate, resetTime);
  };
  let candidate = makeCandidate(date.getFullYear(), date.getMonth());
  if (date < candidate) candidate = makeCandidate(date.getFullYear(), date.getMonth() - 1);
  return candidate;
};

const biweeklyPeriodStart = (date: Date, task: Task) => {
  const base = dateAtTime(new Date(`${task.biweeklyBaseDate || '2024-01-01'}T00:00:00`), task.biweeklyResetTime || '05:00');
  if (date < base) return base;
  const cycles = Math.floor((date.getTime() - base.getTime()) / (14 * MS_PER_DAY));
  const candidate = new Date(base);
  candidate.setDate(base.getDate() + cycles * 14);
  return candidate;
};

const seasonPeriodKey = (date: Date, task: Task, preset: Preset) => {
  const endDate = task.seasonEndDate || preset.seasonEndsAt;
  if (!endDate) return task.id;
  const end = new Date(`${endDate}T${task.seasonEndTime || '04:59'}:00`);
  return date < end ? `before-${end.toISOString()}` : `after-${end.toISOString()}`;
};

const periodKey = (date: Date, resetType: ResetType, preset: Preset, task: Task) => {
  switch (resetType) {
    case 'daily':
      return localKey(dailyPeriodStart(date, preset.dailyResetTime || '05:00'));
    case 'weekly':
      return localKey(weeklyPeriodStart(date, preset.weeklyResetDay ?? 1, preset.weeklyResetTime || '05:00'));
    case 'biweekly':
      return localKey(biweeklyPeriodStart(date, task));
    case 'monthly':
      return localKey(monthlyPeriodStart(date, preset.monthlyResetDay ?? 1, preset.monthlyResetTime || '05:00'));
    case 'season':
      return seasonPeriodKey(date, task, preset);
    case 'manual':
      return 'manual';
  }
};

export const completionKey = (presetId: string, taskId: string) => `${presetId}:${taskId}`;

export const isTaskCompleted = (
  preset: Preset,
  task: Task,
  completedAt: string | undefined,
  settings: AppSettings,
) => {
  if (!completedAt) return false;
  const resetType = task.type ?? task.resetType;
  if (resetType === 'manual') return true;
  const completedDate = new Date(completedAt);
  if (Number.isNaN(completedDate.getTime())) return false;
  return periodKey(completedDate, resetType, preset, task) === periodKey(new Date(), resetType, preset, task);
};
