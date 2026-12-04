import { afterEach, describe, expect, it, vi } from "vitest";
import { completeGeminiNeon } from "@/lib/admin/kie-gemini-neon";
import { generateCatalogDescription } from "@/lib/admin/service-description";

const service = {
  name: "Пакет – общо 5 посещения",
  groupTitle: "Зимно подмладяване",
  category: "Козметика",
  notes: "Пакет за грижа за кожата на лицето.",
};

function mockCompletion(content: string, extra: Record<string, unknown> = {}) {
  const fetchMock = vi.fn().mockResolvedValue(Response.json({
    ...extra,
    choices: [{ message: { content } }],
  }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe("catalog description generation", () => {
  it("sends catalog context to Gemini 4 Neon and returns plain Bulgarian text", async () => {
    const description = "Пакетът „Зимно подмладяване“ включва пет посещения за грижа за кожата на лицето.";
    const fetchMock = mockCompletion("  " + description + "\n");

    await expect(generateCatalogDescription("test-key", service)).resolves.toEqual({ ok: true, description });

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.kie.ai/gemini-4-neon-openai/v1/chat/completions");
    expect(options).toMatchObject({ method: "POST", headers: { Authorization: "Bearer test-key" } });
    expect(JSON.parse(options.body)).toMatchObject({
      stream: false,
      include_thoughts: false,
      reasoning_effort: "low",
      messages: [{ role: "user", content: [{ type: "text", text: expect.stringContaining(JSON.stringify(service)) }] }],
    });
  });

  it("asks for service facts when the context is too vague", async () => {
    mockCompletion("НУЖНИ СА ДЕТАЙЛИ.");

    await expect(generateCatalogDescription("test-key", service)).resolves.toEqual({
      ok: false,
      error: expect.stringContaining("1–2 факта"),
    });
  });

  it("discards formatted responses and provider errors", async () => {
    mockCompletion("**Описание**: Пакетът включва пет посещения за грижа за лицето.");
    await expect(generateCatalogDescription("test-key", service)).resolves.toMatchObject({ ok: false });

    mockCompletion("Пакетът включва пет посещения за грижа за лицето.", { code: 429 });
    await expect(generateCatalogDescription("test-key", service)).resolves.toMatchObject({ ok: false });
  });

  it("retains the image input for price-list recognition", async () => {
    const fetchMock = mockCompletion("{\"rows\":[]}");
    const imageUrl = "https://example.com/price-list.jpg";

    await expect(completeGeminiNeon("test-key", { prompt: "Read the list", imageUrl, timeoutMs: 75_000 }))
      .resolves.toBe('{"rows":[]}');

    expect(JSON.parse(fetchMock.mock.calls[0][1].body).messages[0].content).toEqual([
      { type: "text", text: "Read the list" },
      { type: "image_url", image_url: { url: imageUrl } },
    ]);
  });
});
