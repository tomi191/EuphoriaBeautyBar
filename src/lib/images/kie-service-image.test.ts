import { afterEach, describe, expect, it, vi } from "vitest";
import { createServiceImageTask, getServiceImageTask, signServiceImageTask, trustedKieImageUrl, verifyServiceImageTask } from "./kie-service-image";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Kie service image", () => {
  it("binds a task to the admin and service, and expires the authorization", () => {
    vi.useFakeTimers();
    const token = signServiceImageTask("test", "admin", "nails", "task_1");
    expect(verifyServiceImageTask("test", "admin", "nails", token)).toBe("task_1");
    expect(verifyServiceImageTask("test", "admin", "hair", token)).toBeNull();
    expect(verifyServiceImageTask("test", "other-admin", "nails", token)).toBeNull();
    expect(verifyServiceImageTask("test", "admin", "nails", token + "a")).toBeNull();
    vi.setSystemTime(new Date(Date.now() + 11 * 86400_000));
    expect(verifyServiceImageTask("test", "admin", "nails", token)).toBeNull();
  });

  it("uses GPT Image 2.5 Sunburst and reads a completed task", async () => {
    const imageUrl = "https://tempfile.aiquickdraw.com/job/preview.png";
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ code: 200, data: { taskId: "task_1" } }))
      .mockResolvedValueOnce(Response.json({
        code: 200,
        data: { taskId: "task_1", model: "gpt-image-2-5-sunburst-text-to-image", state: "success",
          resultJson: JSON.stringify({ resultUrls: [imageUrl] }) },
      }));
    vi.stubGlobal("fetch", fetcher);
    await expect(createServiceImageTask("test", { name: "Балаяж", groupTitle: "Боядисване", description: null }, "Коса")).resolves.toBe("task_1");
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({
      model: "gpt-image-2-5-sunburst-text-to-image", input: { aspect_ratio: "4:3", resolution: "1K" },
    });
    await expect(getServiceImageTask("test", "task_1")).resolves.toEqual({ state: "ready", url: imageUrl });
    expect(trustedKieImageUrl("https://tempfile.aiquickdraw.com.other.example/photo")).toBeNull();
    expect(trustedKieImageUrl("http://tempfile.aiquickdraw.com/photo")).toBeNull();
  });
});
