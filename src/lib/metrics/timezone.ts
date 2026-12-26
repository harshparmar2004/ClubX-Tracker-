/**
 * Timezone-aware day window, grace-period, and monthly cycle helpers.
 * Uses native Intl APIs so any IANA timezone (e.g. America/New_York, Asia/Kolkata, UTC)
 * works accurately including DST transitions.
 */

export interface DateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number;
  minute: number;
  second: number;
}

export function getPartsInTimezone(date: Date, timeZone: string): DateParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour") === 24 ? 0 : get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
}

export function formatDateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function toDateKeyInTimezone(
  dateInput: Date | string,
  timeZone: string
): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  const p = getPartsInTimezone(d, timeZone);
  return formatDateKey(p.year, p.month, p.day);
}

export function parseDateKey(dateKey: string): {
  year: number;
  month: number;
  day: number;
} {
  const [y, m, d] = dateKey.split("-").map(Number);
  return { year: y, month: m, day: d };
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const { year, month, day } = parseDateKey(dateKey);
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatDateKey(
    dt.getUTCFullYear(),
    dt.getUTCMonth() + 1,
    dt.getUTCDate()
  );
}

/**
 * Returns the exact UTC instant corresponding to `hour:minute:00` of `dateKey`
 * in `timeZone`. Iterates up to 3 times to handle DST transitions cleanly.
 */
export function getZonedTimeUtc(
  dateKey: string,
  hour: number,
  minute: number,
  timeZone: string
): Date {
  const { year, month, day } = parseDateKey(dateKey);
  let guess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));

  for (let i = 0; i < 3; i++) {
    const parts = getPartsInTimezone(guess, timeZone);
    const asUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
    const targetUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
    const diffMs = targetUtc - asUtc;
    if (diffMs === 0) break;
    guess = new Date(guess.getTime() + diffMs);
  }
  return guess;
}

/**
 * Returns the exact UTC instant corresponding to midnight (00:00:00) of `dateKey`
 * in `timeZone`.
 */
export function getZonedMidnightUtc(dateKey: string, timeZone: string): Date {
  return getZonedTimeUtc(dateKey, 0, 0, timeZone);
}

/**
 * Returns [startUtc, endUtc) for a single calendar date in `timeZone` (00:00 -> 24:00).
 */
export function getDayWindowUtc(
  dateKey: string,
  timeZone: string
): { start: Date; end: Date } {
  const start = getZonedMidnightUtc(dateKey, timeZone);
  const nextDateKey = addDaysToDateKey(dateKey, 1);
  const end = getZonedMidnightUtc(nextDateKey, timeZone);
  return { start, end };
}

/**
 * Returns the daily compliance window starting at 12:00 AM (midnight) and concluding at
 * `dailyCutoffHour` (1–24; e.g., 22 = 10:00 PM IST, 24 = 12:00 AM midnight) in `timeZone`.
 */
export function getDayComplianceWindowUtc(
  dateKey: string,
  timeZone: string,
  dailyCutoffHour = 24
): { start: Date; cutoff: Date; fullDayEnd: Date } {
  const { start, end: fullDayEnd } = getDayWindowUtc(dateKey, timeZone);
  const clampedHour = Math.max(1, Math.min(24, Math.round(dailyCutoffHour)));
  const cutoff =
    clampedHour >= 24
      ? fullDayEnd
      : getZonedTimeUtc(dateKey, clampedHour, 0, timeZone);
  return { start, cutoff, fullDayEnd };
}

/**
 * Formats an hour (1–24) or "HH:MM" string into clean AM/PM label (e.g. 22 -> "10:00 PM", "22:30" -> "10:30 PM").
 */
export function formatHourLabel12h(hourOrTime: number | string): string {
  let h = 24;
  let m = 0;
  if (typeof hourOrTime === "string" && hourOrTime.includes(":")) {
    const [hh, mm] = hourOrTime.split(":").map(Number);
    h = Number.isFinite(hh) ? hh : 22;
    m = Number.isFinite(mm) ? mm : 0;
  } else {
    h = Number(hourOrTime);
  }
  if (h === 24 || (h === 0 && m === 0)) return "12:00 AM";
  const period = h >= 12 && h < 24 ? "PM" : "AM";
  const displayH = h % 12 === 0 ? 12 : h % 12;
  return `${displayH}:${String(m).padStart(2, "0")} ${period}`;
}

/**
 * Returns true if `dateKey` has passed its daily cutoff + `graceHours` in `timeZone` as of `now`.
 * When `dailyCutoffHour = 24` (default for legacy callers), checks midnight + `graceHours`.
 * When `dailyCutoffHour = 22` and `graceHours = 0` (IST 10:00 PM cutoff), locks right at 10:00 PM IST.
 */
export function isDayPastGraceWindow(
  dateKey: string,
  timeZone: string,
  graceHours: number,
  now = new Date(),
  dailyCutoffHour = 24
): boolean {
  const { cutoff } = getDayComplianceWindowUtc(
    dateKey,
    timeZone,
    dailyCutoffHour
  );
  const lockThreshold = new Date(
    cutoff.getTime() + graceHours * 60 * 60 * 1000
  );
  return now.getTime() >= lockThreshold.getTime();
}

export interface MonthlyCycleWindow {
  label: string;
  year: number;
  month: number; // 1-12 (start month of cycle)
  startDateKey: string; // inclusive YYYY-MM-DD
  endDateKey: string; // inclusive YYYY-MM-DD
  startUtc: Date;
  endUtc: Date; // exclusive upper bound
  totalDays: number;
  elapsedDays: number;
}

/**
 * Computes the monthly cycle containing a given anchor (year, month) with configurable
 * `monthStartDay` (1-28). Example: if monthStartDay = 15 and year=2026, month=12,
 * cycle runs 2026-12-15 through 2027-01-14.
 */
export function getCycleWindowForMonth(
  year: number,
  month: number,
  monthStartDay: number,
  timeZone: string,
  now = new Date()
): MonthlyCycleWindow {
  const safeStartDay = Math.max(1, Math.min(28, monthStartDay));
  const startDateKey = formatDateKey(year, month, safeStartDay);

  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  const nextCycleStartKey = formatDateKey(nextYear, nextMonth, safeStartDay);
  const endDateKey = addDaysToDateKey(nextCycleStartKey, -1);

  const startUtc = getZonedMidnightUtc(startDateKey, timeZone);
  const endUtc = getZonedMidnightUtc(nextCycleStartKey, timeZone);

  const totalDays = Math.round(
    (Date.UTC(nextYear, nextMonth - 1, safeStartDay) -
      Date.UTC(year, month - 1, safeStartDay)) /
      86_400_000
  );

  const todayKey = toDateKeyInTimezone(now, timeZone);
  let elapsedDays = 0;
  if (todayKey >= endDateKey) {
    elapsedDays = totalDays;
  } else if (todayKey >= startDateKey) {
    const tParts = parseDateKey(todayKey);
    const sParts = parseDateKey(startDateKey);
    elapsedDays =
      Math.round(
        (Date.UTC(tParts.year, tParts.month - 1, tParts.day) -
          Date.UTC(sParts.year, sParts.month - 1, sParts.day)) /
          86_400_000
      ) + 1;
  }

  const monthNames = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const label =
    safeStartDay === 1
      ? `${monthNames[month - 1]} ${year}`
      : `${monthNames[month - 1]} ${safeStartDay} – ${monthNames[nextMonth - 1]} ${parseDateKey(endDateKey).day}, ${nextYear}`;

  return {
    label,
    year,
    month,
    startDateKey,
    endDateKey,
    startUtc,
    endUtc,
    totalDays,
    elapsedDays,
  };
}

/**
 * Returns the active monthly cycle containing `now` in `timeZone`.
 */
export function getActiveCycleWindow(
  monthStartDay: number,
  timeZone: string,
  now = new Date()
): MonthlyCycleWindow {
  const p = getPartsInTimezone(now, timeZone);
  const safeStart = Math.max(1, Math.min(28, monthStartDay));
  if (p.day >= safeStart) {
    return getCycleWindowForMonth(p.year, p.month, safeStart, timeZone, now);
  }
  const prevMonth = p.month === 1 ? 12 : p.month - 1;
  const prevYear = p.month === 1 ? p.year - 1 : p.year;
  return getCycleWindowForMonth(prevYear, prevMonth, safeStart, timeZone, now);
}

/**
 * Returns every YYYY-MM-DD date string inclusive from startDateKey to endDateKey.
 */
export function listDateKeysBetween(
  startDateKey: string,
  endDateKey: string
): string[] {
  const keys: string[] = [];
  let cursor = startDateKey;
  while (cursor <= endDateKey) {
    keys.push(cursor);
    cursor = addDaysToDateKey(cursor, 1);
  }
  return keys;
}

export function getDaysRemaining(isoDate: string | null | undefined, now = new Date()): number | null {
  if (!isoDate) return null;
  const diffMs = new Date(isoDate).getTime() - now.getTime();
  return Math.ceil(diffMs / 86_400_000);
}
