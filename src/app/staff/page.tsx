import type { Metadata } from "next";
import { requireStaff } from "@/lib/actions/auth-guard";
import { listMyPhotoBookingIds } from "@/lib/actions/staff-gallery";
import { db } from "@/lib/db";
import { sofiaWallToUtc } from "@/lib/booking/time";
import { KIND_BY_SLUG } from "@/lib/booking/kind";
import { adminResourceUserIds, getConsentMap } from "@/lib/data/tenant-consent";
import { staffDots, staffPopalni, type PopalniData } from "@/lib/admin/popalni";
import { addDaysStr, buildScheduleDaysWindow } from "@/lib/staff/schedule-days";
import { StaffShell } from "@/components/staff/staff-shell";
import { StaffScheduleView } from "@/components/staff/staff-schedule-view";
import type { EditServiceOpt } from "@/components/staff/booking-edit-sheet";
import type { UpcomingBooking } from "@/components/staff/schedule-search";
import type { PhotoServiceOpt } from "@/components/staff/work-photo-sheet";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "График — Euphoria",
  robots: { index: false, follow: false },
};

const TZ = "Europe/Sofia";
const dateKeyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

export default async function StaffSchedulePage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const { resource } = await requireStaff();
  const sp = await searchParams;

  const now = new Date();
  const todayKey = dateKeyFmt.format(now);
  const selectedKey = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : todayKey;

  // Зареждаме целия 7-дневен прозорец наведнъж → смяната между 7-те плочки става за 0 ms локално.
  const windowStart = sofiaWallToUtc(selectedKey, "00:00");
  const windowEnd = sofiaWallToUtc(addDaysStr(selectedKey, 7), "00:00");
  const upcomingEnd = new Date(now.getTime() + 30 * 86400000);
  // Статус бутоните („Дойде" и т.н.) имат смисъл само за днешни/минали часове.
  const todayEnd = sofiaWallToUtc(addDaysStr(todayKey, 1), "00:00");

  // Всичко независимо в ЕДНА паралелна вълна (без повторен loadPopalniData и повторен requireStaff).
  const [bookings, upcomingRows, svcItems, svcCats, mySvc, ownHours, salonHours, adminUserIds, consent] = await Promise.all([
    db.query.bookings.findMany({
      where: (b, { and: a, eq: e, gte, lt, notInArray }) =>
        a(e(b.resourceId, resource.id), gte(b.startAt, windowStart), lt(b.startAt, windowEnd), notInArray(b.status, ["cancelled", "no_show"])),
      orderBy: (b, { asc }) => [asc(b.startAt)],
    }),
    db.query.bookings.findMany({
      where: (b, { and: a, eq: e, gte, lt, inArray: inA }) =>
        a(e(b.resourceId, resource.id), gte(b.startAt, now), lt(b.startAt, upcomingEnd), inA(b.status, ["confirmed", "pending", "arrived"])),
      orderBy: (b, { asc }) => [asc(b.startAt)],
      columns: { id: true, startAt: true, serviceName: true, clientId: true, status: true },
    }),
    db.query.serviceItems.findMany({ orderBy: (s, { asc }) => [asc(s.sortOrder)] }),
    db.query.serviceCategories.findMany(),
    db.query.resourceServices.findMany({ where: (rs, { eq: e }) => e(rs.resourceId, resource.id) }),
    db.query.resourceWorkingHours.findMany({
      where: (w, { eq: e }) => e(w.resourceId, resource.id),
      columns: { resourceId: true, weekday: true, openTime: true, closeTime: true, closed: true },
    }),
    db.query.workingHours.findMany({
      columns: { weekday: true, openTime: true, closeTime: true, closed: true },
    }),
    adminResourceUserIds(),
    getConsentMap(),
  ]);

  // Втора (и последна) паралелна вълна: клиенти + снимки за завършените часове.
  const clientIds = [...new Set([...bookings, ...upcomingRows].map((b) => b.clientId).filter(Boolean) as string[])];
  const completedIds = bookings.filter((b) => b.status === "completed").map((b) => b.id);

  const [clients, bookingsWithPhoto] = await Promise.all([
    clientIds.length
      ? db.query.clients.findMany({
          where: (c, { inArray: inA }) => inA(c.id, clientIds),
          columns: { id: true, name: true, phone: true },
        })
      : Promise.resolve([]),
    completedIds.length ? listMyPhotoBookingIds(completedIds) : Promise.resolve(new Set<string>()),
  ]);

  const clientById = new Map(clients.map((c) => [c.id, c]));

  // Снимка от работата (№8 В2): само включените услуги на специалиста.
  const svcItemById = new Map(svcItems.map((i) => [i.id, i]));
  const photoServices: PhotoServiceOpt[] = mySvc.flatMap((m) => {
    const item = m.active ? svcItemById.get(m.serviceItemId) : undefined;
    return item ? [{ id: item.id, name: item.name }] : [];
  });

  // Услуги за edit формата: каталог по вида на изпълнителя, стеснен до собствените, ако са куратирани.
  const svcCatById = new Map(svcCats.map((c) => [c.id, c]));
  const curated = mySvc.length > 0;
  const mineByItem = new Map(mySvc.map((m) => [m.serviceItemId, m]));
  const editServices: EditServiceOpt[] = svcItems.flatMap((i) => {
    const cat = svcCatById.get(i.categoryId);
    if (!cat || KIND_BY_SLUG[cat.slug] !== resource.kind) return [];
    if (curated && !mineByItem.has(i.id)) return [];
    const m = mineByItem.get(i.id);
    return [
      {
        id: i.id,
        name: i.name,
        category: cat.shortTitle,
        durationMin: m?.durationMin ?? i.durationMin,
        bufferMin: m?.bufferMin ?? i.bufferMin,
        activeMin: i.activeMin,
        processingMin: i.processingMin,
      },
    ];
  });

  // Компактен dataset за client-side търсенето.
  const upcoming: UpcomingBooking[] = upcomingRows.map((b) => {
    const client = b.clientId ? clientById.get(b.clientId) : undefined;
    return {
      id: b.id,
      startAtISO: b.startAt.toISOString(),
      serviceName: b.serviceName,
      clientName: client?.name ?? "",
      clientPhone: client?.phone ?? "",
      status: b.status,
    };
  });

  // «Какво да попълниш» (визия №45): сметнато от ВЕЧЕ заредените данни → 0 допълнителни заявки.
  const popalniData: PopalniData = {
    resources: [
      {
        id: resource.id,
        name: resource.name,
        active: resource.active,
        image: resource.image,
        userId: resource.userId,
      },
    ],
    adminUserIds,
    consent,
    catalog: [],
    offers: mySvc
      .filter((m) => m.active)
      .map((m) => ({
        resourceId: resource.id,
        serviceName: svcItemById.get(m.serviceItemId)?.name ?? "Услуга",
        price: m.price,
        durationMin: m.durationMin,
      })),
    ownHours,
  };
  const popalniRows = staffPopalni(popalniData, resource.id);

  const initialDays = buildScheduleDaysWindow({
    startDateKey: selectedKey,
    daysCount: 7,
    bookings,
    ownHours,
    salonHours,
    clientById,
    bookingsWithPhoto,
  });

  return (
    <StaffShell dots={staffDots(popalniRows)} kind={resource.kind}>
      <StaffScheduleView
        initialDate={selectedKey}
        todayKey={todayKey}
        todayEndMs={todayEnd.getTime()}
        initialNowMs={now.getTime()}
        initialDays={initialDays}
        upcoming={upcoming}
        editServices={editServices}
        photoServices={photoServices}
        popalniRows={popalniRows}
      />
    </StaffShell>
  );
}
