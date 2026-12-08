import { and, eq, gte, inArray, lt, notInArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { listMyPhotoBookingIds } from "@/lib/actions/staff-gallery";
import { sofiaWallToUtc } from "@/lib/booking/time";
import { addDaysStr, buildScheduleDaysWindow, type ScheduleDayPayload } from "@/lib/staff/schedule-days";

export { addDaysStr, buildScheduleDaysWindow };
export type { ScheduleDayPayload };

/**
 * Леко зареждане само на 7-дневен прозорец (без каталог услуги, 30-дневно търсене и «Какво да попълниш»):
 * точно 2 паралелни DB вълни. Използва се при «Скок до дата» извън кешираната седмица.
 */
export async function loadScheduleDaysWindow(
  resourceId: string,
  startDateKey: string,
  daysCount = 7,
): Promise<Record<string, ScheduleDayPayload>> {
  const windowStart = sofiaWallToUtc(startDateKey, "00:00");
  const windowEnd = sofiaWallToUtc(addDaysStr(startDateKey, daysCount), "00:00");

  const [bookings, ownHours, salonHours] = await Promise.all([
    db.query.bookings.findMany({
      where: (b) =>
        and(
          eq(b.resourceId, resourceId),
          gte(b.startAt, windowStart),
          lt(b.startAt, windowEnd),
          notInArray(b.status, ["cancelled", "no_show"]),
        ),
      orderBy: (b, { asc }) => [asc(b.startAt)],
    }),
    db.query.resourceWorkingHours.findMany({
      where: (w) => eq(w.resourceId, resourceId),
      columns: { weekday: true, openTime: true, closeTime: true, closed: true },
    }),
    db.query.workingHours.findMany({
      columns: { weekday: true, openTime: true, closeTime: true, closed: true },
    }),
  ]);

  const clientIds = [...new Set(bookings.map((b) => b.clientId).filter(Boolean) as string[])];
  const completedIds = bookings.filter((b) => b.status === "completed").map((b) => b.id);

  const [clients, bookingsWithPhoto] = await Promise.all([
    clientIds.length
      ? db.query.clients.findMany({
          where: (c) => inArray(c.id, clientIds),
          columns: { id: true, name: true, phone: true },
        })
      : Promise.resolve([]),
    completedIds.length ? listMyPhotoBookingIds(completedIds) : Promise.resolve(new Set<string>()),
  ]);

  return buildScheduleDaysWindow({
    startDateKey,
    daysCount,
    bookings,
    ownHours,
    salonHours,
    clientById: new Map(clients.map((c) => [c.id, c])),
    bookingsWithPhoto,
  });
}
