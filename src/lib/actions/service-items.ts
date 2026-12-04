"use server";

import { revalidateCatalog } from "@/lib/data/revalidate-catalog";
import { generateCatalogDescription } from "@/lib/admin/service-description";
import { and, eq, inArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { requireAdmin } from "@/lib/actions/auth-guard";
import { validatePrice, validateServiceTiming } from "@/lib/booking/service-rules";
import { withPriceLog } from "@/lib/pricing/price-log";

const serviceItemSchema = z.object({
  categoryId: z.string(),
  groupTitle: z.string().min(2),
  name: z.string().min(2),
  price: z.number(),
  priceMax: z.number().nullable().optional(),
  priceFrom: z.boolean().default(false),
  currency: z.string().min(1).default("лв"),
  duration: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  durationMin: z.number().default(30),
  bufferMin: z.number().default(10),
  activeMin: z.coerce.number().default(0),
  processingMin: z.coerce.number().default(0),
  bookableOnline: z.boolean().default(true),
}).superRefine((d, ctx) => {
  // Правилата живеят в service-rules (общи със staff PWA); тук само ги закачаме към zod.
  const msg = validatePrice(d.price, d.priceMax) ?? validateServiceTiming(d);
  if (msg) ctx.addIssue({ code: "custom", message: msg });
});

const descriptionRequest = z.object({
  categoryId: z.string().min(1).max(100),
  name: z.string().trim().min(2).max(240),
  groupTitle: z.string().trim().max(140),
  notes: z.string().trim().max(1200),
});

export async function suggestServiceDescription(input: z.input<typeof descriptionRequest>) {
  await requireAdmin();
  const parsed = descriptionRequest.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Провери името, групата и текста за генериране." } as const;

  const key = process.env.KIE_AI_API_KEY;
  if (!key) return { ok: false, error: "Kie.ai не е настроен на сървъра." } as const;

  const { categoryId, name, groupTitle, notes } = parsed.data;
  try {
    const category = await db.query.serviceCategories.findFirst({
      where: eq(schema.serviceCategories.id, categoryId),
      columns: { title: true },
    });
    if (!category) return { ok: false, error: "Категорията не е намерена." } as const;
    return await generateCatalogDescription(key, { name, groupTitle, category: category.title, notes });
  } catch {
    return { ok: false, error: "Връзката с Kie.ai прекъсна. Опитай отново." } as const;
  }
}

type SaveResult = { ok: true } | { ok: false; error: string };

/** Валидацията връща грешка като стойност (не throw) — server action throw се маскира на клиента. */
function parseInput(input: ServiceItemInput) {
  const r = serviceItemSchema.safeParse(input);
  if (!r.success) return { ok: false, error: r.error.issues[0]?.message ?? "Провери въведените данни." } as const;
  return { ok: true, data: r.data } as const;
}

export type ServiceItemInput = z.infer<typeof serviceItemSchema>;

export async function createServiceItem(input: ServiceItemInput): Promise<SaveResult> {
  const session = await requireAdmin();
  const parsed = parseInput(input);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const data = parsed.data;
  await withPriceLog("admin", session.user.id, (tx) =>
    tx.insert(schema.serviceItems).values({
      id: nanoid(),
      ...data,
      priceMax: data.priceMax ?? null,
      duration: data.duration ?? null,
      description: data.description ?? null,
      sortOrder: 0,
    }),
  );
  revalidateCatalog(data.categoryId);
  return { ok: true };
}

export async function updateServiceItem(id: string, input: ServiceItemInput): Promise<SaveResult> {
  const session = await requireAdmin();
  const parsed = parseInput(input);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const data = parsed.data;
  await withPriceLog("admin", session.user.id, (tx) =>
    tx
      .update(schema.serviceItems)
      .set({
        ...data,
        priceMax: data.priceMax ?? null,
        duration: data.duration ?? null,
        description: data.description ?? null,
      })
      .where(eq(schema.serviceItems.id, id)),
  );
  revalidateCatalog(data.categoryId);
  return { ok: true };
}

export async function updateServiceDescription(
  categoryId: string,
  id: string,
  previous: string | null,
  description: string | null,
): Promise<SaveResult> {
  await requireAdmin();
  const items = schema.serviceItems;
  const saved = await db.update(items).set({ description }).where(and(
    eq(items.id, id),
    eq(items.categoryId, categoryId),
    sql`${items.description} is not distinct from ${previous}`,
  )).returning({ id: items.id });
  if (!saved.length) return { ok: false, error: "Услугата е редактирана. Опресни списъка и опитай отново." };
  revalidateCatalog(categoryId);
  return { ok: true };
}

export async function deleteServiceItem(id: string) {
  await requireAdmin();
  await db.delete(schema.serviceItems).where(eq(schema.serviceItems.id, id));
  revalidateCatalog();
}

const deleteSelectionSchema = z.object({
  categoryId: z.string().min(1).max(100),
  ids: z.array(z.string().min(1).max(100)).min(1),
});

const descriptionBatch = deleteSelectionSchema.extend({
  ids: z.array(z.string().min(1).max(100)).min(1).max(4),
});

export async function suggestServiceDescriptions(categoryId: string, ids: string[]) {
  await requireAdmin();
  const parsed = descriptionBatch.safeParse({ categoryId, ids });
  if (!parsed.success) return { ok: false, error: "Избери услуги за генериране." } as const;
  const key = process.env.KIE_AI_API_KEY;
  if (!key) return { ok: false, error: "Kie.ai не е настроен на сървъра." } as const;

  const [category, items] = await Promise.all([
    db.query.serviceCategories.findFirst({
      where: eq(schema.serviceCategories.id, categoryId),
      columns: { title: true },
    }),
    db.query.serviceItems.findMany({
      where: and(eq(schema.serviceItems.categoryId, categoryId), inArray(schema.serviceItems.id, [...new Set(ids)])),
      columns: { id: true, name: true, groupTitle: true, description: true },
    }),
  ]);
  if (!category || items.length !== new Set(ids).size) {
    return { ok: false, error: "Списъкът е променен. Опресни страницата и опитай отново." } as const;
  }

  const rows = await Promise.all(items.map(async ({ id, name, groupTitle, description }) => {
    const item = { id, name, groupTitle };
    if (description?.trim()) return { ...item, status: "skipped" } as const;
    try {
      const result = await generateCatalogDescription(key, { name, groupTitle, category: category.title, notes: "" });
      return result.ok
        ? { ...item, status: "ready", description: result.description } as const
        : { ...item, status: "failed", error: result.error } as const;
    } catch {
      return { ...item, status: "failed", error: "Връзката с Kie.ai прекъсна." } as const;
    }
  }));
  return { ok: true, rows } as const;
}

const descriptionSaves = z.array(z.object({
  id: z.string().min(1).max(100),
  name: z.string(),
  groupTitle: z.string(),
  description: z.string().trim().min(1).max(420),
})).min(1).max(1000);

export async function saveServiceDescriptions(categoryId: string, rows: z.input<typeof descriptionSaves>) {
  await requireAdmin();
  const batch = descriptionSaves.safeParse(rows);
  if (!categoryId || categoryId.length > 100 || !batch.success) {
    return { ok: false, error: "Провери описанията и опитай отново." } as const;
  }
  const items = schema.serviceItems;
  const saved = await db.transaction(async (tx) => {
    const savedIds: string[] = [];
    for (const row of batch.data.sort((a, b) => a.id.localeCompare(b.id))) {
      const updated = await tx.update(items).set({ description: row.description }).where(and(
        eq(items.categoryId, categoryId),
        eq(items.id, row.id),
        eq(items.name, row.name),
        eq(items.groupTitle, row.groupTitle),
        sql`btrim(coalesce(${items.description}, '')) = ''`,
      )).returning({ id: items.id });
      if (updated.length) savedIds.push(row.id);
    }
    return savedIds;
  });
  if (saved.length) revalidateCatalog(categoryId);
  return { ok: true, saved } as const;
}

export async function showServiceItems(categoryId: string, ids: string[]) {
  await requireAdmin();
  const parsed = deleteSelectionSchema.safeParse({ categoryId, ids });
  if (!parsed.success) return { ok: false, error: "Избери услуги за показване." } as const;
  const items = schema.serviceItems;
  const shown = await db.update(items).set({ bookableOnline: true }).where(and(
    eq(items.categoryId, parsed.data.categoryId),
    inArray(items.id, [...new Set(parsed.data.ids)]),
    eq(items.bookableOnline, false),
  )).returning({ id: items.id });
  if (shown.length) revalidateCatalog(categoryId);
  return { ok: true, shown: shown.length } as const;
}

export async function deleteServiceItems(categoryId: string, ids: string[]) {
  await requireAdmin();
  const parsed = deleteSelectionSchema.safeParse({ categoryId, ids });
  if (!parsed.success) return { ok: false, error: "Избери услуги за изтриване." } as const;

  const uniqueIds = [...new Set(parsed.data.ids)];
  const selectedInCategory = and(
    eq(schema.serviceItems.categoryId, parsed.data.categoryId),
    inArray(schema.serviceItems.id, uniqueIds),
  );

  try {
    const result = await db.transaction(async (tx) => {
      const current = await tx.select({ id: schema.serviceItems.id, name: schema.serviceItems.name })
        .from(schema.serviceItems).where(selectedInCategory).orderBy(schema.serviceItems.id).for("update");
      if (current.length !== uniqueIds.length) {
        return { ok: false, error: "Списъкът е променен. Опресни категорията и маркирай услугите отново." } as const;
      }

      const campaignLinks = await tx.selectDistinct({ id: schema.campaignServices.serviceItemId })
        .from(schema.campaignServices).where(inArray(schema.campaignServices.serviceItemId, uniqueIds));
      if (campaignLinks.length) {
        const blocked = new Set(campaignLinks.map((item) => item.id));
        const names = current.filter((item) => blocked.has(item.id)).map((item) => item.name);
        return { ok: false, error: "Свързани промоции спират изтриването на „" + names.join("“, „") + "“." } as const;
      }

      const removed = await tx.delete(schema.serviceItems).where(selectedInCategory)
        .returning({ id: schema.serviceItems.id });
      return { ok: true, deleted: removed.length } as const;
    });
    if (result.ok) revalidateCatalog(parsed.data.categoryId);
    return result;
  } catch (error) {
    console.error("[service-items] bulk deletion failed", error instanceof Error ? error.name : "unknown");
    return { ok: false, error: "Услугите не можаха да се изтрият. Опресни категорията и опитай отново." } as const;
  }
}
