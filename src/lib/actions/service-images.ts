"use server";

import { eq } from "drizzle-orm";
import { updateTag } from "next/cache";
import { db, schema } from "@/lib/db";
import { requireAdmin } from "@/lib/actions/auth-guard";
import { revalidateCatalog } from "@/lib/data/revalidate-catalog";
import { createServiceImageTask, downloadServiceImage, getServiceImageTask, signServiceImageTask, verifyServiceImageTask } from "@/lib/images/kie-service-image";
import { SERVICE_IMAGE_CACHE, storeServiceImage } from "@/lib/images/service-image-storage";

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && /^(Kie\.ai|Снимката в Kie\.ai)/.test(error.message) ? error.message : fallback;
}

export async function beginServiceImage(serviceId: string) {
  const session = await requireAdmin();
  const key = process.env.KIE_AI_API_KEY;
  if (!key || !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { ok: false, error: "За генериране са нужни Kie.ai и хранилището за снимки." } as const;
  }
  try {
    const [item] = await db.select({
      name: schema.serviceItems.name, groupTitle: schema.serviceItems.groupTitle,
      description: schema.serviceItems.description, category: schema.serviceCategories.title,
    }).from(schema.serviceItems)
      .innerJoin(schema.serviceCategories, eq(schema.serviceCategories.id, schema.serviceItems.categoryId))
      .where(eq(schema.serviceItems.id, serviceId));
    if (!item) return { ok: false, error: "Услугата не е намерена." } as const;

    const taskId = await createServiceImageTask(key, item, item.category);
    return { ok: true, token: signServiceImageTask(key, session.user.id, serviceId, taskId) } as const;
  } catch (error) {
    return { ok: false, error: errorMessage(error, "Kie.ai не можа да стартира генерирането.") } as const;
  }
}

export async function checkServiceImage(serviceId: string, token: string) {
  const session = await requireAdmin();
  const key = process.env.KIE_AI_API_KEY;
  const taskId = key && verifyServiceImageTask(key, session.user.id, serviceId, token);
  if (!key || !taskId) return { ok: true, state: "failed" } as const;
  try {
    return { ok: true, ...await getServiceImageTask(key, taskId) } as const;
  } catch (error) {
    return { ok: false, error: errorMessage(error, "Статусът не можа да се провери.") } as const;
  }
}

export async function publishServiceImage(serviceId: string, token: string) {
  const session = await requireAdmin();
  const key = process.env.KIE_AI_API_KEY;
  const taskId = key && verifyServiceImageTask(key, session.user.id, serviceId, token);
  if (!key || !taskId) return { ok: false, error: "Тази задача е изтекла. Генерирай нова снимка." } as const;

  try {
    const service = await db.query.serviceItems.findFirst({
      where: eq(schema.serviceItems.id, serviceId), columns: { categoryId: true },
    });
    if (!service) return { ok: false, error: "Услугата не е намерена." } as const;
    const task = await getServiceImageTask(key, taskId);
    if (task.state !== "ready") return { ok: false, error: "Снимката все още не е налична за публикуване." } as const;
    await storeServiceImage(serviceId, await downloadServiceImage(task.url));
    updateTag(SERVICE_IMAGE_CACHE);
    revalidateCatalog(service.categoryId);
    return { ok: true } as const;
  } catch (error) {
    return { ok: false, error: errorMessage(error, "Снимката не можа да се публикува. Опитай отново.") } as const;
  }
}
