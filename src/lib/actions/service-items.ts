"use server";

import { revalidateCatalog } from "@/lib/data/revalidate-catalog";
import { generateCatalogDescription } from "@/lib/admin/service-description";
import { and, eq, inArray } from "drizzle-orm";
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

export async function deleteServiceItem(id: string) {
  await requireAdmin();
  await db.delete(schema.serviceItems).where(eq(schema.serviceItems.id, id));
  revalidateCatalog();
}

const deleteSelectionSchema = z.object({
  categoryId: z.string().min(1).max(100),
  ids: z.array(z.string().min(1).max(100)).min(1),
});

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
