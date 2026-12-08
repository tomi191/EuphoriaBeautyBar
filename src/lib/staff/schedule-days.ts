import { sofiaDateStr, sofiaTimeLabel, sofiaWallToUtc, sofiaWeekday } from "@/lib/booking/time";
import { sourceLabel, createdAtLabel } from "@/lib/booking/source";
import { parallelWindowsFrom } from "@/lib/booking/parallel-window";

const TZ = "Europe/Sofia";
const timeFmt = new Intl.DateTimeFormat("bg-BG", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const dateKeyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const longFmt = new Intl.DateTimeFormat("bg-BG", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" });
const pillDayFmt = new Intl.DateTimeFormat("bg-BG", { timeZone: TZ, weekday: "short" });
const pillNumFmt = new Intl.DateTimeFormat("bg-BG", { timeZone: TZ, day: "numeric" });

const GAP_MIN_MS = 20 * 60000;

export interface ScheduleBookingCard {
  id: string;
  serviceItemId: string | null;
  serviceName: string;
  startAtMs: number;
  endAtMs: number;
  startLabel: string;
  endLabel: string;
  dateStr: string;
  durationMin: number;
  status: string;
  allowParallel: boolean;
  activeMin: number;
  processingMin: number;
  notes: string | null;
  sourceLabel: string;
  createdAtLabel: string;
  hasPhoto: boolean;
  client: { id: string; name: string; phone: string | null } | null;
}

export type ScheduleTimelineItem =
  | { kind: "booking"; b: ScheduleBookingCard }
  | { kind: "gap"; startMs: number; endMs: number; startLabel: string; endLabel: string; mins: number }
  | { kind: "parallel"; startMs: number; endMs: number; startLabel: string; endLabel: string; startKey: string; mins: number };

export interface ScheduleDayPayload {
  dateKey: string;
  longLabel: string;
  dayShort: string;
  dayNum: string;
  bookingCount: number;
  items: ScheduleTimelineItem[];
}

export interface RawScheduleBooking {
  id: string;
  serviceItemId: string | null;
  serviceName: string;
  clientId: string | null;
  startAt: Date;
  endAt: Date;
  status: string;
  allowParallel: boolean;
  activeMin: number;
  processingMin: number;
  notes: string | null;
  source: string;
  createdAt: Date;
}

export interface RawWorkingHour {
  weekday: number;
  openTime: string | null;
  closeTime: string | null;
  closed: boolean;
}

export interface RawScheduleClient {
  id: string;
  name: string;
  phone: string | null;
}

/** YYYY-MM-DD + n дни през обед-UTC → без DST изместване на деня (23/25-часови дни). */
export function addDaysStr(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  dt.setUTCDate(dt.getUTCDate() + n);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/** Метаданни за pill и заглавие на дадена дата (YYYY-MM-DD, Sofia) — чиста, client-safe. */
export function dayMeta(dateKey: string): { longLabel: string; dayShort: string; dayNum: string } {
  const dayStart = sofiaWallToUtc(dateKey, "00:00");
  const noon = sofiaWallToUtc(dateKey, "12:00");
  return {
    longLabel: longFmt.format(dayStart),
    dayShort: pillDayFmt.format(noon),
    dayNum: pillNumFmt.format(noon),
  };
}

/**
 * Строи сериализуеми дневни графици (часове + свободни прозорци >= 20 мин + паралелни престои)
 * за `daysCount` последователни дни от `startDateKey`. Ползва се както от SSR страницата `/staff`,
 * така и от лекия Server Action при «Скок до дата».
 */
export function buildScheduleDaysWindow(opts: {
  startDateKey: string;
  daysCount?: number;
  bookings: RawScheduleBooking[];
  ownHours: RawWorkingHour[];
  salonHours: RawWorkingHour[];
  clientById: Map<string, RawScheduleClient>;
  bookingsWithPhoto: Set<string>;
}): Record<string, ScheduleDayPayload> {
  const daysCount = opts.daysCount ?? 7;
  const ownByWd = new Map(opts.ownHours.map((w) => [w.weekday, w]));
  const salonByWd = new Map(opts.salonHours.map((w) => [w.weekday, w]));

  const byDay = new Map<string, RawScheduleBooking[]>();
  for (const b of opts.bookings) {
    const k = sofiaDateStr(b.startAt);
    const list = byDay.get(k);
    if (list) list.push(b);
    else byDay.set(k, [b]);
  }

  const out: Record<string, ScheduleDayPayload> = {};
  for (let i = 0; i < daysCount; i++) {
    const dateKey = addDaysStr(opts.startDateKey, i);
    const meta = dayMeta(dateKey);
    const wd = sofiaWeekday(dateKey);
    const wh = ownByWd.get(wd) ?? salonByWd.get(wd);
    const openAt = wh && !wh.closed && wh.openTime ? sofiaWallToUtc(dateKey, wh.openTime) : null;
    const closeAt = wh && !wh.closed && wh.closeTime ? sofiaWallToUtc(dateKey, wh.closeTime) : null;

    const dayBookings = (byDay.get(dateKey) ?? []).slice().sort((a, b) => a.startAt.getTime() - b.startAt.getTime());

    const wins = parallelWindowsFrom(
      dayBookings.map((b) => ({
        id: b.id,
        start: b.startAt.getTime(),
        end: b.endAt.getTime(),
        allowParallel: b.allowParallel,
        activeMin: b.activeMin,
        processingMin: b.processingMin,
      })),
    );

    const items: ScheduleTimelineItem[] = [];
    let cursorMs = openAt ? openAt.getTime() : null;

    for (const b of dayBookings) {
      const startMs = b.startAt.getTime();
      const endMs = b.endAt.getTime();
      if (cursorMs !== null && startMs - cursorMs >= GAP_MIN_MS) {
        items.push({
          kind: "gap",
          startMs: cursorMs,
          endMs: startMs,
          startLabel: timeFmt.format(new Date(cursorMs)),
          endLabel: timeFmt.format(b.startAt),
          mins: Math.round((startMs - cursorMs) / 60000),
        });
      }
      const client = b.clientId ? opts.clientById.get(b.clientId) ?? null : null;
      items.push({
        kind: "booking",
        b: {
          id: b.id,
          serviceItemId: b.serviceItemId,
          serviceName: b.serviceName,
          startAtMs: startMs,
          endAtMs: endMs,
          startLabel: sofiaTimeLabel(b.startAt),
          endLabel: sofiaTimeLabel(b.endAt),
          dateStr: dateKey,
          durationMin: Math.round((endMs - startMs) / 60000),
          status: b.status,
          allowParallel: b.allowParallel,
          activeMin: b.activeMin,
          processingMin: b.processingMin,
          notes: b.notes,
          sourceLabel: sourceLabel(b.source),
          createdAtLabel: createdAtLabel(b.createdAt),
          hasPhoto: opts.bookingsWithPhoto.has(b.id),
          client: client ? { id: client.id, name: client.name, phone: client.phone } : null,
        },
      });
      if (cursorMs === null || endMs > cursorMs) cursorMs = endMs;
    }

    if (cursorMs !== null && closeAt && closeAt.getTime() - cursorMs >= GAP_MIN_MS) {
      const endMs = closeAt.getTime();
      items.push({
        kind: "gap",
        startMs: cursorMs,
        endMs,
        startLabel: timeFmt.format(new Date(cursorMs)),
        endLabel: timeFmt.format(closeAt),
        mins: Math.round((endMs - cursorMs) / 60000),
      });
    }

    for (const w of wins) {
      const startDate = new Date(w.start);
      const endDate = new Date(w.end);
      const win: ScheduleTimelineItem = {
        kind: "parallel",
        startMs: w.start,
        endMs: w.end,
        startLabel: timeFmt.format(startDate),
        endLabel: timeFmt.format(endDate),
        startKey: dateKeyFmt.format(startDate),
        mins: Math.round((w.end - w.start) / 60000),
      };
      const at = items.findIndex((it) => (it.kind === "booking" ? it.b.startAtMs : it.startMs) > w.start);
      if (at === -1) items.push(win);
      else items.splice(at, 0, win);
    }

    out[dateKey] = {
      dateKey,
      ...meta,
      bookingCount: dayBookings.length,
      items,
    };
  }

  return out;
}
