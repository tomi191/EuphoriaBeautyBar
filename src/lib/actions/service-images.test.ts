import { beforeEach, describe, expect, it, vi } from "vitest";
import { processMissingServiceImage } from "./service-images";

const mock = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  item: vi.fn(),
  findJob: vi.fn(),
  lock: vi.fn(),
  saveJob: vi.fn(),
  removeJob: vi.fn(),
  hasImage: vi.fn(),
  createTask: vi.fn(),
  getTask: vi.fn(),
  download: vi.fn(),
  store: vi.fn(),
  revalidate: vi.fn(),
}));

vi.mock("@/lib/actions/auth-guard", () => ({ requireAdmin: mock.requireAdmin }));
vi.mock("next/cache", () => ({ updateTag: vi.fn() }));
vi.mock("@/lib/data/revalidate-catalog", () => ({ revalidateCatalog: mock.revalidate }));
vi.mock("@/lib/db", async () => ({
  schema: await import("@/lib/db/schema"),
  db: {
    select: () => ({ from: () => ({ innerJoin: () => ({ where: mock.item }) }) }),
    delete: () => ({ where: mock.removeJob }),
    transaction: (run: (tx: object) => unknown) => run({
      execute: mock.lock,
      query: { siteSettings: { findFirst: mock.findJob } },
      insert: () => ({ values: (value: object) => ({ onConflictDoUpdate: () => mock.saveJob(value) }) }),
    }),
  },
}));
vi.mock("@/lib/images/kie-service-image", () => ({
  createServiceImageTask: mock.createTask,
  getServiceImageTask: mock.getTask,
  downloadServiceImage: mock.download,
  verifyServiceImageTask: vi.fn(),
}));
vi.mock("@/lib/images/service-image-storage", () => ({
  hasCatalogServiceImage: mock.hasImage,
  storeServiceImage: mock.store,
  SERVICE_IMAGE_CACHE: "service-images",
}));

const item = { name: "Оформяне на вежди", groupTitle: "Вежди", categoryId: "cosmetics", category: "Козметика", description: null };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("KIE_AI_API_KEY", "test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.com");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test");
  mock.requireAdmin.mockResolvedValue({ user: { id: "admin" } });
  mock.item.mockResolvedValue([item]);
  mock.lock.mockResolvedValue([{ acquired: true }]);
  mock.hasImage.mockResolvedValue(false);
  mock.createTask.mockResolvedValue("job-1");
});

describe("bulk service images", () => {
  it("skips a service with a photo before requesting a paid generation", async () => {
    mock.hasImage.mockResolvedValue(true);
    await expect(processMissingServiceImage("cosmetics", "brows", true)).resolves.toEqual({ state: "present" });
    expect(mock.createTask).not.toHaveBeenCalled();
  });

  it("saves the provider task and resumes it without another generation request", async () => {
    await expect(processMissingServiceImage("cosmetics", "brows", true)).resolves.toEqual({ state: "pending" });
    const saved = mock.saveJob.mock.calls[0][0];
    expect(saved.value.taskId).toBe("job-1");
    mock.findJob.mockResolvedValue({ value: saved.value, updatedAt: new Date() });
    mock.getTask.mockResolvedValue({ state: "ready", url: "https://example.com/photo.webp" });
    const image = Buffer.from("photo");
    mock.download.mockResolvedValue(image);
    mock.store.mockResolvedValue("stored");
    await expect(processMissingServiceImage("cosmetics", "brows", false)).resolves.toEqual({ state: "stored" });
    expect(mock.createTask).toHaveBeenCalledOnce();
    expect(mock.store).toHaveBeenCalledWith("brows", image, false);
    expect(mock.revalidate).toHaveBeenCalledWith("cosmetics");
  });

  it("defers when a request is already starting a task for the service", async () => {
    mock.lock.mockResolvedValue([{ acquired: false }]);
    await expect(processMissingServiceImage("cosmetics", "brows", true)).resolves.toEqual({ state: "busy" });
    expect(mock.createTask).not.toHaveBeenCalled();
  });
});
