"use server";

import { and, eq, sql } from "drizzle-orm";
import { updateTag } from "next/cache";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { requireAdmin } from "@/lib/actions/auth-guard";
import { revalidateCatalog } from "@/lib/data/revalidate-catalog";
import { createServiceImageTask, downloadServiceImage, getServiceImageTask, signServiceImageTask, verifyServiceImageTask } from "@/lib/images/kie-service-image";
import { hasCatalogServiceImage, SERVICE_IMAGE_CACHE, storeServiceImage } from "@/lib/images/service-image-storage";

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && /^(Kie\.ai|Снимката в Kie\.ai)/.test(error.message) ? error.message : fallback;
}

async function getServiceImageItem(serviceId: string) {
  const [item] = await db.select({
    name: schema.serviceItems.name, groupTitle: schema.serviceItems.groupTitle,
    description: schema.serviceItems.description, categoryId: schema.serviceItems.categoryId,
    category: schema.serviceCategories.title,
  }).from(schema.serviceItems)
    .innerJoin(schema.serviceCategories, eq(schema.serviceCategories.id, schema.serviceItems.categoryId))
    .where(eq(schema.serviceItems.id, serviceId));
  return item;
}

export async function beginServiceImage(serviceId: string) {
  const session = await requireAdmin();
  const key = process.env.KIE_AI_API_KEY;
  if (!key || !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { ok: false, error: "За генериране са нужни Kie.ai и хранилището за снимки." } as const;
  }
  try {
    const item = await getServiceImageItem(serviceId);
    if (!item) return { ok: false, error: "Услугата не е намерена." } as const;

    const taskId = await createServiceImageTask(key, item, item.category);
    return { ok: true, token: signServiceImageTask(key, session.user.id, serviceId, taskId) } as const;
  } catch (error) {
    return { ok: false, error: errorMessage(error, "Kie.ai не можа да стартира генерирането.") } as const;
  }
}

const bulkImageJob = z.object({
  taskId: z.string().regex(/^[\w-]{1,128}$/),
  name: z.string(),
  groupTitle: z.string(),
  categoryId: z.string(),
});
const bulkImageRequest = z.object({
  categoryId: z.string().min(1).max(100),
  serviceId: z.string().regex(/^[\w-]{1,100}$/),
  start: z.boolean(),
  currentToken: z.string().max(200).optional(),
});

export async function processMissingServiceImage(categoryId: string, serviceId: string, start: boolean, currentToken?: string) {
  const session = await requireAdmin();
  const key = process.env.KIE_AI_API_KEY;
  if (!key || !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { state: "failed", error: "За генериране са нужни Kie.ai и хранилището за снимки.", stop: true } as const;
  }
  if (!bulkImageRequest.safeParse({ categoryId, serviceId, start, currentToken }).success) {
    return { state: "failed", error: "Услугата е невалидна." } as const;
  }

  const jobKey = "service-image-bulk:" + serviceId;
  try {
    const item = await getServiceImageItem(serviceId);
    if (!item || item.categoryId !== categoryId) {
      return { state: "failed", error: "Услугата вече не е в категорията." } as const;
    }

    const job = await db.transaction(async (tx) => {
      // The service lock prevents starting two paid jobs for the same missing image.
      const [lock] = await tx.execute<{ acquired: boolean }>(
        sql`select pg_try_advisory_xact_lock(hashtext(${jobKey})) as acquired`,
      );
      if (!lock?.acquired) return { state: "busy" } as const;

      const entry = await tx.query.siteSettings.findFirst({ where: eq(schema.siteSettings.key, jobKey) });
      const previous = bulkImageJob.safeParse(entry?.value);
      if (previous.success && entry && Date.now() - entry.updatedAt.getTime() < 10 * 24 * 60 * 60_000) {
        return { state: "check", ...previous.data } as const;
      }

      if (await hasCatalogServiceImage(serviceId, item.name)) return { state: "present" } as const;
      if (!start) return { state: "failed", error: "Няма активна задача за снимката." } as const;
      const running = currentToken && verifyServiceImageTask(key, session.user.id, serviceId, currentToken);
      const taskId = running || await createServiceImageTask(key, item, item.category);
      const value = { taskId, name: item.name, groupTitle: item.groupTitle, categoryId: item.categoryId };
      await tx.insert(schema.siteSettings).values({ key: jobKey, value }).onConflictDoUpdate({
        target: schema.siteSettings.key, set: { value, updatedAt: new Date() },
      });
      return { state: "pending" } as const;
    });

    if (job.state !== "check") return job;
    const removeJob = () => db.delete(schema.siteSettings).where(and(
      eq(schema.siteSettings.key, jobKey),
      sql`${schema.siteSettings.value}->>'taskId' = ${job.taskId}`,
    ));

    const task = await getServiceImageTask(key, job.taskId);
    if (task.state === "pending") return task;
    if (task.state === "failed") {
      await removeJob();
      const forgetToken = !!currentToken && verifyServiceImageTask(key, session.user.id, serviceId, currentToken) === job.taskId;
      return { state: "failed", error: "Генерирането в Kie.ai е неуспешно.", forgetToken } as const;
    }

    const current = await getServiceImageItem(serviceId);
    if (!current || current.categoryId !== job.categoryId || current.categoryId !== categoryId ||
        current.name !== job.name || current.groupTitle !== job.groupTitle) {
      await removeJob();
      return { state: "failed", error: "Услугата е променена по време на генерирането." } as const;
    }
    if (await hasCatalogServiceImage(serviceId, current.name)) {
      await removeJob();
      return { state: "present" } as const;
    }

    const state = await storeServiceImage(serviceId, await downloadServiceImage(task.url), false);
    updateTag(SERVICE_IMAGE_CACHE);
    revalidateCatalog(categoryId);
    await removeJob();
    return { state } as const;
  } catch (error) {
    const message = errorMessage(error, "Обработката на снимката прекъсна. Можеш да продължиш от същата задача.");
    return { state: "failed", error: message, stop: message.includes("достъпа и кредитите") } as const;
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
