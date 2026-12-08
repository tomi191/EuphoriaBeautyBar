"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { requireStaff } from "@/lib/actions/auth-guard";
import { getDaySlots, hasTimeOffConflict, hasActiveConflict, type DaySlot } from "@/lib/booking/slots";
import { isClosed } from "@/lib/booking/closures";
import { fitsParallelSlot } from "@/lib/booking/parallel";
import { sofiaDateStr, sofiaWallToUtc } from "@/lib/booking/time";
import { setClientEmail, upsertClientByPhone } from "@/lib/booking/clients";
import { lockPromoSlots, resolveBookingPrice, resolveOffering } from "@/lib/booking/offering";
import { allowedFrom, TRANSITION_ERROR } from "@/lib/booking/status";
import { isValidDateStr, isValidTimeStr } from "@/lib/booking/input-guards";
import { formatEuro } from "@/lib/booking/price";
import { sendBookingConfirmation } from "@/lib/email/booking";
import { siteConfig } from "@/lib/site";
import { loadScheduleDaysWindow, type ScheduleDayPayload } from "@/lib/staff/schedule-window";

export interface DayScheduleResult {
  open: string | null;
  close: string | null;
  slots: DaySlot[];
  /** Началата «веднага след предишния» (краят на часовете в деня, където услугата се събира). */
  afterPrev?: string[];
}

/** Леко зареждане на 7-дневен прозорец за графика (при «Скок до дата» извън кешираната седмица). */
export async function fetchMyScheduleWindow(startDateKey: string): Promise<Record<string, ScheduleDayPayload>> {
  const { resource } = await requireStaff();
  if (!isValidDateStr(startDateKey)) return {};
  return loadScheduleDaysWindow(resource.id, startDateKey, 7);
}

/** Дневен график за собствения изпълнител (без мин. предизвестие — ръчно записване). */
export async function fetchMySlots(serviceItemId: string, dateStr: string): Promise<DayScheduleResult> {
  const { resource } = await requireStaff();
  const { durationMin, bufferMin, activeMin, processingMin } = await resolveOffering(resource.id, serviceItemId);
  // Паралелни записи (gap booking) са активни в staff формата: услуга с престой
  // отваря записваеми слотове в чужди престои (симетрично).
  const res = await getDaySlots({
    resourceId: resource.id,
    durationMin,
    bufferMin,
    activeMin,
    processingMin,
    dateStr,
    minNoticeMin: 0,
    allowParallel: true,
    withAfterPrev: true,
  });
  return res ?? { open: null, close: null, slots: [] };
}

const bookingSchema = z.object({
  serviceItemId: z.string().min(1),
  serviceName: z.string().min(1),
  startAt: z.string(),
  clientName: z.string().min(2),
  clientPhone: z.string().min(5),
  // №17: по избор; с него клиентът получава потвърждение с бутона «Откажи часа».
  clientEmail: z.string().trim().email().nullable().optional(),
  notes: z.string().nullable().optional(),
  allowParallel: z.boolean().optional(),
});

/** Изпълнителят записва ръчно час (телефонен клиент) за себе си. */
export async function createMyBooking(input: z.infer<typeof bookingSchema>) {
  const { session, resource } = await requireStaff();
  const d = bookingSchema.parse(input);
  // Услугата трябва да е в собствения набор на изпълнителя — иначе чужда/произволна
  // услуга минава с резолюция по салонния fallback и фалшива цена в оборота.
  const owns = await db.query.resourceServices.findFirst({
    where: (rs, { and, eq }) => and(eq(rs.resourceId, resource.id), eq(rs.serviceItemId, d.serviceItemId)),
    columns: { id: true },
  });
  if (!owns) return { ok: false as const, error: "Тази услуга не е в твоя списък." };
  const { durationMin, bufferMin, activeMin, processingMin } = await resolveOffering(resource.id, d.serviceItemId);
  const start = new Date(d.startAt);
  if (Number.isNaN(start.getTime())) return { ok: false as const, error: "Невалиден час." };
  const end = new Date(start.getTime() + (durationMin + bufferMin) * 60000);

  if (await isClosed(sofiaDateStr(start))) {
    return { ok: false as const, error: "Салонът е затворен на тази дата." };
  }
  if (await hasTimeOffConflict(resource.id, start, end)) {
    return { ok: false as const, error: "Имаш отпуск/почивка в този период. Избери друг час." };
  }

  // Паралелен час: симетрична проверка — намазването да не се блъска с чуждо и да
  // пада в нечий престой (важи и за по-ранен час преди записан host).
  if (d.allowParallel && !(await fitsParallelSlot(resource.id, start, end, activeMin > 0 ? activeMin : durationMin, processingMin))) {
    return { ok: false as const, error: "Този паралелен час не се събира в свободния престой." };
  }
  // Непаралелен час: EXCLUDE constraint-ът е частичен → провери застъпване и с
  // паралелни редове (иначе double-booking минава незабелязано).
  if (!d.allowParallel && (await hasActiveConflict(resource.id, start, end))) {
    return { ok: false as const, error: "Този час се застъпва с друг запис. Избери друг." };
  }

  // upsert клиент по телефон (схемата изисква phone min(5) → не може да е null)
  const clientId = (await upsertClientByPhone(d.clientName, d.clientPhone)) ?? "";
  // Имейлът влиза в клиентския запис; празно поле не трие вече записан имейл.
  if (d.clientEmail && clientId) await setClientEmail(clientId, d.clientEmail);

  try {
    const id = nanoid();
    // Цената по промоцията (№11, част 3): същата сметка като на сайта, с заключени места.
    const priced = await db.transaction(async (tx) => {
      await lockPromoSlots(tx, resource.id, [d.serviceItemId]);
      const priced = await resolveBookingPrice(
        { resourceId: resource.id, serviceItemIds: [d.serviceItemId], startAt: start, client: { phone: d.clientPhone } },
        tx,
      );
      await tx.insert(schema.bookings).values({
      id,
      resourceId: resource.id,
      serviceItemId: d.serviceItemId,
      serviceName: d.serviceName,
      clientId,
      startAt: start,
      endAt: end,
      status: "confirmed",
      activeMin,
      processingMin,
      allowParallel: d.allowParallel === true,
      source: "phone",
      priceEur: priced.totalEur,
      campaignId: priced.campaignId,
      regularPriceEur: priced.campaignId ? priced.regularTotalEur : null,
      notes: d.notes ?? null,
      createdBy: session.user.id,
      createdAt: new Date(),
      updatedAt: new Date(),
      });
      return priced;
    });
    revalidatePath("/staff");
    revalidatePath("/staff/board");
    revalidatePath("/admin/bookings");
    // №17: същото писмо като при онлайн записа, с бутона за отказ. Без имейл не тръгва нищо.
    // Резултатът стига до формата: тя казва на специалиста дали писмото е тръгнало.
    const emailSent = d.clientEmail
      ? await sendBookingConfirmation(d.clientEmail, {
          clientName: d.clientName,
          serviceName: d.serviceName,
          performerName: resource.name,
          start,
          priceLabel: priced.totalEur != null ? formatEuro(priced.totalEur) : undefined,
          cancelUrl: `${siteConfig.url}/otkazhi-chas/${id}`,
        })
      : null;
    return { ok: true as const, id, emailSent };
  } catch (err: unknown) {
    const e = err as { code?: string; message?: string };
    if (e?.code === "23P01" || (e?.message ?? "").includes("bookings_no_overlap")) {
      return { ok: false as const, error: "Този час вече е зает. Избери друг." };
    }
    throw err;
  }
}

/**
 * Изпълнителят премества свой час (reschedule) за нов начален момент. Запазва
 * продължителността на стария час; проверява time-off конфликт и хваща EXCLUDE
 * constraint-а (друг зает час) през 23P01.
 */
export async function rescheduleMyBooking(id: string, newStartISO: string) {
  const { resource } = await requireStaff();

  const booking = await db.query.bookings.findFirst({
    where: (b, { and, eq }) => and(eq(b.id, id), eq(b.resourceId, resource.id)),
  });
  if (!booking) {
    return { ok: false as const, error: "Часът не е намерен или не е твой." };
  }
  if (booking.status === "cancelled" || booking.status === "no_show") {
    return { ok: false as const, error: "Този час не може да се мести." };
  }

  const newStart = new Date(newStartISO);
  if (Number.isNaN(newStart.getTime())) {
    return { ok: false as const, error: "Невалиден час." };
  }
  if (await isClosed(sofiaDateStr(newStart))) {
    return { ok: false as const, error: "Салонът е затворен на тази дата." };
  }
  const durationMs = booking.endAt.getTime() - booking.startAt.getTime();
  const newEnd = new Date(newStart.getTime() + durationMs);

  if (await hasTimeOffConflict(resource.id, newStart, newEnd)) {
    return { ok: false as const, error: "Имаш отпуск/почивка в този период. Избери друг час." };
  }
  // Паралелен час: при местене пак трябва да се вписва симетрично сред съседите
  // (constraint-ът не го пази, защото allow_parallel го изключва).
  const effActive = booking.activeMin > 0 ? booking.activeMin : Math.round(durationMs / 60000);
  if (booking.allowParallel && !(await fitsParallelSlot(resource.id, newStart, newEnd, effActive, booking.processingMin, id))) {
    return { ok: false as const, error: "Паралелният час не се събира в свободен престой на това време." };
  }
  if (!booking.allowParallel && (await hasActiveConflict(resource.id, newStart, newEnd, id))) {
    return { ok: false as const, error: "Този час се застъпва с друг запис на това време." };
  }

  try {
    await db
      .update(schema.bookings)
      .set({ startAt: newStart, endAt: newEnd, updatedAt: new Date() })
      .where(and(eq(schema.bookings.id, id), eq(schema.bookings.resourceId, resource.id)));
    revalidatePath("/staff/board");
    revalidatePath("/staff");
    revalidatePath("/admin/bookings");
    return { ok: true as const };
  } catch (err: unknown) {
    const e = err as { code?: string; message?: string };
    if (e?.code === "23P01" || (e?.message ?? "").includes("bookings_no_overlap")) {
      return { ok: false as const, error: "Този час вече е зает. Избери друг." };
    }
    throw err;
  }
}

const editSchema = z.object({
  serviceItemId: z.string().nullable().optional(),
  serviceName: z.string().min(1),
  clientName: z.string().optional(),
  clientPhone: z.string().optional(),
  dateStr: z.string(), // YYYY-MM-DD Sofia wall
  timeStr: z.string(), // HH:MM Sofia wall
  durationMin: z.coerce.number().int().min(5).max(600),
  activeMin: z.coerce.number().int().min(0).max(600).optional(),
  processingMin: z.coerce.number().int().min(0).max(600).optional(),
  notes: z.string().nullable().optional(),
});

/**
 * Изпълнителят редактира свой час: услуга, клиент, начало/продължителност, бележки.
 * Запазва own-resource guard-а (намира и обновява само свой запис); проверява
 * time-off конфликт и хваща EXCLUDE constraint-а (зает час) през 23P01.
 */
export async function editMyBooking(id: string, input: z.infer<typeof editSchema>) {
  const { resource } = await requireStaff();
  const d = editSchema.parse(input);
  if (!isValidDateStr(d.dateStr) || !isValidTimeStr(d.timeStr)) {
    return { ok: false as const, error: "Невалидна дата или час." };
  }
  const booking = await db.query.bookings.findFirst({
    where: (b, { and, eq }) => and(eq(b.id, id), eq(b.resourceId, resource.id)),
  });
  if (!booking) return { ok: false as const, error: "Часът не е намерен или не е твой." };
  // Приключен/отменен час е история (оборот, статистика) — не се пренаписва.
  if (booking.status === "completed" || booking.status === "cancelled" || booking.status === "no_show") {
    return { ok: false as const, error: "Приключен или отменен час не може да се редактира." };
  }
  if (await isClosed(d.dateStr)) return { ok: false as const, error: "Салонът е затворен на тази дата." };
  const start = sofiaWallToUtc(d.dateStr, d.timeStr);
  const end = new Date(start.getTime() + d.durationMin * 60000);
  if (await hasTimeOffConflict(resource.id, start, end)) {
    return { ok: false as const, error: "Имаш отпуск/почивка в този период." };
  }
  const activeMinE = d.activeMin ?? booking.activeMin;
  const procMinE = d.processingMin ?? booking.processingMin;
  if (booking.allowParallel && !(await fitsParallelSlot(resource.id, start, end, activeMinE > 0 ? activeMinE : d.durationMin, procMinE, id))) {
    return { ok: false as const, error: "Паралелният час не се събира в свободен престой на това време." };
  }
  if (!booking.allowParallel && (await hasActiveConflict(resource.id, start, end, id))) {
    return { ok: false as const, error: "Този час се застъпва с друг запис на това време." };
  }
  const clientId = await upsertClientByPhone(d.clientName, d.clientPhone);
  // priceEur е снимка към записване — пре-снимаме (по собствената цена) само при реална смяна на услугата.
  const serviceChanged = (d.serviceItemId ?? null) !== (booking.serviceItemId ?? null);
  const priceEur = serviceChanged
    ? d.serviceItemId
      ? (await resolveOffering(resource.id, d.serviceItemId)).priceEur
      : null
    : booking.priceEur;
  try {
    await db
      .update(schema.bookings)
      .set({
        serviceItemId: d.serviceItemId ?? null,
        serviceName: d.serviceName,
        clientId: clientId ?? booking.clientId,
        startAt: start,
        endAt: end,
        priceEur,
        // Друга услуга: часът вече не е по промоцията (цената е редовната) и не заема място в нея.
        ...(serviceChanged ? { campaignId: null, regularPriceEur: null } : {}),
        activeMin: d.activeMin ?? booking.activeMin,
        processingMin: d.processingMin ?? booking.processingMin,
        notes: d.notes ?? null,
        updatedAt: new Date(),
      })
      .where(and(eq(schema.bookings.id, id), eq(schema.bookings.resourceId, resource.id)));
    revalidatePath("/staff");
    revalidatePath("/staff/board");
    revalidatePath("/admin/bookings");
    return { ok: true as const };
  } catch (err: unknown) {
    const e = err as { code?: string; message?: string };
    if (e?.code === "23P01" || (e?.message ?? "").includes("bookings_no_overlap")) {
      return { ok: false as const, error: "Застъпва друг час. Избери друго време." };
    }
    throw err;
  }
}

/**
 * Общ преход на статус за свой час: атомарен UPDATE ... WHERE status IN (позволени)
 * с returning. Чужд/несъществуващ id или недопустим преход дава 0 реда -> ok:false
 * (преди това връщаше ok:true и UI-ът показваше фалшив успех).
 */
async function transitionMine(
  id: string,
  to: "arrived" | "completed" | "cancelled" | "no_show",
  extra: Record<string, Date>,
) {
  const { resource } = await requireStaff();
  const rows = await db
    .update(schema.bookings)
    .set({ status: to, ...extra, updatedAt: new Date() })
    .where(
      and(
        eq(schema.bookings.id, id),
        eq(schema.bookings.resourceId, resource.id),
        inArray(schema.bookings.status, allowedFrom(to)),
      ),
    )
    .returning({ id: schema.bookings.id });
  if (rows.length === 0) return { ok: false as const, error: TRANSITION_ERROR };
  revalidatePath("/staff");
  revalidatePath("/staff/board");
  revalidatePath("/admin/bookings");
  return { ok: true as const };
}

/** Изпълнителят отменя свой час. */
export async function cancelMyBooking(id: string) {
  return transitionMine(id, "cancelled", { cancelledAt: new Date() });
}

/** Изпълнителят отбелязва, че клиентът е дошъл. */
export async function markMyArrived(id: string) {
  return transitionMine(id, "arrived", { arrivedAt: new Date() });
}

/** Изпълнителят приключва свой час. */
export async function markMyCompleted(id: string) {
  return transitionMine(id, "completed", { completedAt: new Date() });
}

/** Изпълнителят отбелязва неявяване на клиента. */
export async function markMyNoShow(id: string) {
  return transitionMine(id, "no_show", {});
}

// Оборотът на изпълнителя живее в @/lib/actions/revenue (getMyRevenue) — модел
// „Изкарано + Очаквано", не зависи от ръчно маркиране на часовете.
