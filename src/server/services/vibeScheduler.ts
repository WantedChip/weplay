import type { PlaylistSchedule } from '../../shared/types';

export interface LocalTimeParts {
  dayOfWeek: number; // 0 = Sun ... 6 = Sat
  minuteOfDay: number; // 0 .. 1439
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/**
 * Resolves day-of-week (0=Sun..6=Sat) and minute-of-day (0..1439) in an IANA timezone.
 */
export function getLocalTimeParts(nowMs: number, timezone: string): LocalTimeParts {
  const safeTz = timezone || 'Asia/Kolkata';
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const parts = formatter.formatToParts(new Date(nowMs));
    let weekday = 'Mon';
    let hour = 0;
    let minute = 0;
    for (const part of parts) {
      if (part.type === 'weekday') weekday = part.value;
      if (part.type === 'hour') hour = Number(part.value) % 24;
      if (part.type === 'minute') minute = Number(part.value);
    }
    return {
      dayOfWeek: WEEKDAY_INDEX[weekday] ?? 0,
      minuteOfDay: hour * 60 + minute,
    };
  } catch {
    const date = new Date(nowMs);
    return {
      dayOfWeek: date.getUTCDay(),
      minuteOfDay: date.getUTCHours() * 60 + date.getUTCMinutes(),
    };
  }
}

/**
 * Checks whether a schedule covers the given local day-of-week and minute-of-day.
 * Supports both same-day windows (startMinute <= endMinute) and overnight wrap windows
 * (startMinute > endMinute, e.g. 22:00 -> 02:00).
 */
export function isScheduleMatchingTime(schedule: PlaylistSchedule, local: LocalTimeParts): boolean {
  if (!schedule.isActive) {
    return false;
  }

  const todayBit = 1 << local.dayOfWeek;
  const yesterdayBit = 1 << ((local.dayOfWeek + 6) % 7);

  if (schedule.startMinute <= schedule.endMinute) {
    if ((schedule.dayMask & todayBit) === 0) {
      return false;
    }
    return local.minuteOfDay >= schedule.startMinute && local.minuteOfDay <= schedule.endMinute;
  }

  // Overnight window (e.g. 22:00 -> 02:00):
  // After startMinute belongs to today's bit; before endMinute belongs to yesterday's bit.
  if (local.minuteOfDay >= schedule.startMinute && (schedule.dayMask & todayBit) !== 0) {
    return true;
  }
  if (local.minuteOfDay <= schedule.endMinute && (schedule.dayMask & yesterdayBit) !== 0) {
    return true;
  }
  return false;
}

export interface ScheduleResolutionResult {
  matchedSchedule: PlaylistSchedule | null;
  localTime: LocalTimeParts;
  nextCheckDelayMs: number;
}

/**
 * Determines which curated playlist should be active right now according to
 * the venue's Time-Based Vibe Autopilot schedules.
 */
export function resolveScheduledPlaylist(
  schedules: readonly PlaylistSchedule[],
  timezone: string,
  nowMs = Date.now()
): ScheduleResolutionResult {
  const localTime = getLocalTimeParts(nowMs, timezone);
  const activeSchedules = schedules
    .filter((s) => s.isActive)
    .sort((a, b) => a.startMinute - b.startMinute);

  let matchedSchedule: PlaylistSchedule | null = null;
  for (const sched of activeSchedules) {
    if (isScheduleMatchingTime(sched, localTime)) {
      matchedSchedule = sched;
      break;
    }
  }

  // Align next boundary check to the start of the next local minute (max 60s)
  const msIntoMinute = nowMs % 60_000;
  const nextCheckDelayMs = Math.max(1000, 60_000 - msIntoMinute + 250);

  return {
    matchedSchedule,
    localTime,
    nextCheckDelayMs,
  };
}

export function formatMinutesToClock(minuteOfDay: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.floor(minuteOfDay)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}
