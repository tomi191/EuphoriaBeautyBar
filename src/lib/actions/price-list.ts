"use server";

import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, schema } from "@/lib/db";
import { requireAdmin } from "@/lib/actions/auth-guard";
import { revalidateCatalog } from "@/lib/data/revalidate-catalog";
import { euroPrice, importPriceList, normalizedLabel, PRICE_LIST_IMAGE_LIMIT, type ImportPriceList } from "@/lib/admin/price-list";
import { readPriceListPhoto } from "@/lib/admin/price-list-vision";
import { withPriceLog } from "@/lib/pricing/price-log";

export async function extractPriceList(categoryId: string, form: FormData) {
  await requireAdmin();
  const key = process.env.KIE_AI_API_KEY;
  if (!key) return { ok: false, error: "Kie.ai не е настроен на сървъра." } as const;
  const file = form.get("photo");
  if (!(file instanceof File) || !file.size || file.size > PRICE_LIST_IMAGE_LIMIT) {
    return { ok: false, error: "Избери снимка с размер до 4 MB." } as const;
  }
  const category = await db.query.serviceCategories.findFirst({
    where: eq(schema.serviceCategories.id, categoryId),
    columns: { title: true },
  });
  if (!category) return { ok: false, error: "Категорията не е намерена." } as const;

  try {
    return { ok: true, data: await readPriceListPhoto(file, category.title, key) } as const;
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error && /^[А-Я]|^Kie\.ai/.test(error.message)
        ? error.message
        : "Снимката не можа да се разчете. Опитай отново.",
    } as const;
  }
}

class ImportConflict extends Error {}

export async function savePriceList(input: ImportPriceList) {
  const session = await requireAdmin();
  const parsed = importPriceList.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message || "Провери полетата." } as const;
  const { categoryId, rows } = parsed.data;

  try {
    await withPriceLog("admin", session.user.id, async (tx) => {
      const [category] = await tx.select({ id: schema.serviceCategories.id }).from(schema.serviceCategories)
        .where(eq(schema.serviceCategories.id, categoryId)).for("update");
      if (!category) throw new ImportConflict("Категорията не е намерена.");
      const items = await tx.select().from(schema.serviceItems)
        .where(eq(schema.serviceItems.categoryId, categoryId)).orderBy(schema.serviceItems.id).for("update");
      const byId = new Map(items.map((item) => [item.id, item]));
      const updates = new Map<string, string>();
      for (const { existing, groupTitle } of rows) {
        if (!existing) continue;
        const item = byId.get(existing.id);
        if (!item || item.name !== existing.name || item.groupTitle !== existing.groupTitle ||
          item.price !== existing.price || item.priceMax !== existing.priceMax ||
          item.priceFrom !== existing.priceFrom || item.currency !== existing.currency) {
          throw new ImportConflict(existing.name + " е променена след отварянето на каталога. Опресни страницата и провери цената.");
        }
        if (updates.has(item.id)) {
          throw new ImportConflict(item.name + " е избрана в повече от един ред. Остави един ред за тази услуга.");
        }
        updates.set(item.id, groupTitle);
      }

      const serviceKey = (name: string, group: string) => JSON.stringify([normalizedLabel(name), normalizedLabel(group)]);
      const occupied = new Map<string, number>();
      for (const item of items) {
        const key = serviceKey(item.name, updates.get(item.id) ?? item.groupTitle);
        occupied.set(key, (occupied.get(key) ?? 0) + 1);
      }

      let sortOrder = Math.max(0, ...items.map((item) => item.sortOrder));
      for (const row of rows) {
        const serviceName = row.existing?.name ?? row.name;
        const key = serviceKey(serviceName, row.groupTitle);
        if (row.existing) {
          if (key !== serviceKey(serviceName, row.existing.groupTitle) && (occupied.get(key) ?? 0) > 1) {
            throw new ImportConflict("В група „" + row.groupTitle + "“ вече има услуга „" + serviceName + "“.");
          }
          await tx.update(schema.serviceItems).set({ ...euroPrice(row), groupTitle: row.groupTitle })
            .where(and(eq(schema.serviceItems.id, row.existing.id), eq(schema.serviceItems.categoryId, categoryId)));
        } else {
          if (occupied.has(key)) {
            throw new ImportConflict("В група „" + row.groupTitle + "“ вече има услуга „" + serviceName + "“. Избери я от списъка.");
          }
          occupied.set(key, 1);
          await tx.insert(schema.serviceItems).values({
            id: nanoid(), categoryId, name: row.name, groupTitle: row.groupTitle, ...euroPrice(row),
            durationMin: row.durationMin ?? 30, bufferMin: 10, sortOrder: ++sortOrder, bookableOnline: row.bookableOnline,
          });
        }
      }
    });
  } catch (error) {
    if (error instanceof ImportConflict) return { ok: false, error: error.message } as const;
    console.error("[price-list] import transaction failed", error instanceof Error ? error.name : "unknown");
    return { ok: false, error: "Ценоразписът не беше записан. Опитай отново." } as const;
  }
  revalidateCatalog(categoryId);
  return { ok: true, saved: rows.length } as const;
}
