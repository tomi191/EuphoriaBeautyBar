import { createClient } from "@supabase/supabase-js";
import { unstable_cache } from "next/cache";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { serviceImageFor } from "@/lib/booking/length-icon";

const BUCKET = "service-images";
export const SERVICE_IMAGE_CACHE = "service-images";
const SERVICE_IMAGE_NAME = /^([\w-]{1,100})\.webp$/;
const bundledImageDirectory = "/images/services/unique/";

let bundledImages: Promise<Set<string>> | undefined;

export async function getBundledServiceImages() {
  bundledImages ??= readdir(join(process.cwd(), "public", "images", "services", "unique"))
    .then((files) => new Set(files.filter((file) => file.endsWith(".webp")).map((file) => bundledImageDirectory + file)))
    .catch((error) => {
      bundledImages = undefined;
      throw error;
    });
  return bundledImages;
}

function serviceImageStorage(forBuild = false) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false },
    global: { fetch: (input, init) => fetch(input, {
      ...init, signal: AbortSignal.timeout(10_000), cache: forBuild ? "force-cache" : "no-store",
    }) },
  }).storage;
}

async function listServiceImages(forBuild = false): Promise<Record<string, string>> {
  const storage = serviceImageStorage(forBuild);
  if (!storage) return {};
  const images: Record<string, string> = Object.create(null);
  const bucket = storage.from(BUCKET);
  const limit = 100;
  for (let offset = 0; ; offset += limit) {
    const { data, error } = await bucket.list("", { limit, offset, sortBy: { column: "name", order: "asc" } });
    if (error || !data) return images;
    for (const file of data) {
      const match = SERVICE_IMAGE_NAME.exec(file.name);
      if (!match || !file.updated_at) continue;
      const { publicUrl } = bucket.getPublicUrl(file.name).data;
      images[match[1]] = publicUrl + "?v=" + encodeURIComponent(file.updated_at);
    }
    if (data.length < limit) return images;
  }
}

const cachedServiceImages = unstable_cache(() => listServiceImages(), [SERVICE_IMAGE_CACHE], {
  revalidate: 300, tags: [SERVICE_IMAGE_CACHE],
});

let buildImageSnapshot: Promise<Record<string, string>> | undefined;

export async function getServiceImages(): Promise<Record<string, string>> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return {};
  if (process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD) {
    // All prerendered pages on this worker share a single storage snapshot.
    buildImageSnapshot ??= listServiceImages(true).catch(() => ({}));
    return buildImageSnapshot;
  }
  return cachedServiceImages().catch(() => ({}));
}

export async function hasStoredServiceImage(serviceId: string) {
  const storage = serviceImageStorage();
  const path = serviceId + ".webp";
  if (!storage || !SERVICE_IMAGE_NAME.test(path)) throw new Error("Missing storage configuration or invalid service ID");
  const { data, error } = await storage.from(BUCKET).list("", { search: path });
  if (error?.statusCode === "NoSuchBucket" || error?.statusCode === "BucketNotFound") return false;
  if (error || !data) throw new Error("Service image lookup failed");
  return data.some((entry) => entry.name === path);
}

export async function hasCatalogServiceImage(serviceId: string, name: string) {
  const bundledPath = serviceImageFor(name);
  if (bundledPath && (await getBundledServiceImages()).has(bundledPath)) return true;
  return hasStoredServiceImage(serviceId);
}

export async function storeServiceImage(serviceId: string, image: Buffer, overwrite = true) {
  const storage = serviceImageStorage();
  if (!storage) throw new Error("Missing storage configuration");
  const path = serviceId + ".webp";
  if (!SERVICE_IMAGE_NAME.test(path)) throw new Error("Invalid service ID");

  const bucket = await storage.getBucket(BUCKET);
  if (!bucket.data) {
    const created = await storage.createBucket(BUCKET, { public: true, allowedMimeTypes: ["image/webp"], fileSizeLimit: 5_000_000 });
    if (created.error) {
      const existing = await storage.getBucket(BUCKET);
      if (!existing.data?.public) throw new Error("Service image bucket is unavailable");
    }
  } else if (!bucket.data.public) {
    throw new Error("Service image bucket must be public");
  }

  const { error } = await storage.from(BUCKET).upload(path, image, { contentType: "image/webp", cacheControl: "300", upsert: overwrite });
  if (!error) return "stored" as const;
  if (!overwrite && await hasStoredServiceImage(serviceId)) return "present" as const;
  throw new Error("Service image upload failed");
}
