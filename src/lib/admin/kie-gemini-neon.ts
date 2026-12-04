import { z } from "zod";

const endpoint = "https://api.kie.ai/gemini-4-neon-openai/v1/chat/completions";
const completion = z.object({
  code: z.number().optional(),
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
});

export async function completeGeminiNeon(
  key: string,
  { prompt, imageUrl, timeoutMs, reasoningEffort }: {
    prompt: string;
    imageUrl?: string;
    timeoutMs: number;
    reasoningEffort?: "low";
  },
): Promise<string | null> {
  const content = [
    { type: "text", text: prompt },
    ...(imageUrl ? [{ type: "image_url", image_url: { url: imageUrl } }] : []),
  ];
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({
      messages: [{ role: "user", content }],
      stream: false,
      include_thoughts: false,
      reasoning_effort: reasoningEffort,
    }),
    signal: AbortSignal.timeout(timeoutMs),
    redirect: "error",
  });
  if (!response.ok) return null;
  const parsed = completion.safeParse(await response.json().catch(() => null));
  if (!parsed.success || (parsed.data.code !== undefined && parsed.data.code !== 200)) return null;
  return parsed.data.choices[0].message.content.trim() || null;
}
