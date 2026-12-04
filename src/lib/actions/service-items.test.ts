import { beforeEach, describe, expect, it, vi } from "vitest";
import { deleteServiceItems, updateServiceDescription } from "./service-items";

const mock = vi.hoisted(() => ({
  required: vi.fn(),
  transaction: vi.fn(),
  revalidate: vi.fn(),
  existing: vi.fn(),
  campaigns: vi.fn(),
  removed: vi.fn(),
  updateSet: vi.fn(),
  updated: vi.fn(),
}));

vi.mock("@/lib/actions/auth-guard", () => ({ requireAdmin: mock.required }));
vi.mock("@/lib/data/revalidate-catalog", () => ({ revalidateCatalog: mock.revalidate }));
vi.mock("@/lib/db", async () => ({
  db: { transaction: mock.transaction, update: () => ({ set: mock.updateSet }) },
  schema: await import("@/lib/db/schema"),
}));

beforeEach(() => {
  vi.resetAllMocks();
  mock.required.mockResolvedValue({});
  mock.updateSet.mockReturnValue({ where: () => ({ returning: mock.updated }) });
  mock.transaction.mockImplementation(async (run) => run({
    select: () => ({ from: () => ({ where: () => ({ orderBy: () => ({ for: mock.existing }) }) }) }),
    selectDistinct: () => ({ from: () => ({ where: mock.campaigns }) }),
    delete: () => ({ where: () => ({ returning: mock.removed }) }),
  }));
});

describe("catalog service selection", () => {
  it("writes just the description when saving description edits", async () => {
    mock.updated.mockResolvedValue([{ id: "inside" }]);
    await expect(updateServiceDescription("cosmetics", "inside", null, "Грижа за кожата.")).resolves.toEqual({ ok: true });
    expect(mock.updateSet).toHaveBeenCalledWith({ description: "Грижа за кожата." });
    expect(mock.revalidate).toHaveBeenCalledWith("cosmetics");
  });

  it("keeps the selection intact when a requested id is outside the category", async () => {
    mock.existing.mockResolvedValue([{ id: "inside", name: "Почистване на лице" }]);
    const result = await deleteServiceItems("cosmetics", ["inside", "outside"]);
    expect(result.ok).toBe(false);
    expect(mock.removed).not.toHaveBeenCalled();
    expect(mock.revalidate).not.toHaveBeenCalled();
  });

  it("keeps the selection intact when a service is linked to a promotion", async () => {
    mock.existing.mockResolvedValue([{ id: "included", name: "Почистване на лице" }]);
    mock.campaigns.mockResolvedValue([{ id: "included" }]);
    const result = await deleteServiceItems("cosmetics", ["included"]);
    expect(result.ok).toBe(false);
    expect(mock.removed).not.toHaveBeenCalled();
  });

  it("deletes a valid selection once and refreshes the selected category", async () => {
    mock.existing.mockResolvedValue([{ id: "inside", name: "Почистване на лице" }]);
    mock.campaigns.mockResolvedValue([]);
    mock.removed.mockResolvedValue([{ id: "inside" }]);
    await expect(deleteServiceItems("cosmetics", ["inside", "inside"])).resolves.toEqual({ ok: true, deleted: 1 });
    expect(mock.required).toHaveBeenCalledOnce();
    expect(mock.removed).toHaveBeenCalledOnce();
    expect(mock.revalidate).toHaveBeenCalledWith("cosmetics");
  });
});
