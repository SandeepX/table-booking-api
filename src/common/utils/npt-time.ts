/**
 * Restaurant timezone helpers. Asia/Kathmandu has been a fixed UTC+05:45
 * since 1986 and has no daylight saving, so wall-clock conversion can be done
 * deterministically without Intl or a timezone database.
 */
export const NPT_OFFSET_MINUTES = 5 * 60 + 45;

export interface NptWallClock {
  /** Calendar date in NPT, YYYY-MM-DD. */
  date: string;
  /** 0 = Sunday ... 6 = Saturday. */
  weekday: number;
  /** Minutes since NPT midnight (0..1439). */
  minute: number;
}

export function nptWallClock(date: Date): NptWallClock {
  const shifted = new Date(date.getTime() + NPT_OFFSET_MINUTES * 60_000);
  return {
    date: shifted.toISOString().slice(0, 10),
    weekday: shifted.getUTCDay(),
    minute: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
}

/** Converts "HH:MM" (0..24:00) to minutes since midnight. */
export function parseTimeToMinute(value: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return Number.NaN;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (minute > 59 || hour > 24 || (hour === 24 && minute !== 0)) {
    return Number.NaN;
  }
  return hour * 60 + minute;
}

/** Formats minutes since midnight as "HH:MM" (1440 -> "24:00"). */
export function formatMinute(minute: number): string {
  const hours = Math.floor(minute / 60);
  const mins = minute % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

/** Converts an NPT wall-date and minute-since-midnight to a UTC Date. */
export function nptWallTimeToUtc(date: string, minute: number): Date {
  return new Date(`${date}T${formatMinute(minute)}:00+05:45`);
}
