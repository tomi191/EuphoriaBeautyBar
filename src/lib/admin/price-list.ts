import { z } from "zod";
import { validatePrice, validateServiceTiming } from "@/lib/booking/service-rules";
import { toEur } from "@/lib/booking/price";

export const PRICE_LIST_IMAGE_LIMIT = 4_000_000;
export const PRICE_LIST_ROW_LIMIT = 300;

const name = z.string().trim().min(2).max(240);
const group = z.string().trim().min(2).max(140);
const currency = z.enum(["€", "лв"]);
const amount = z.number().nullable();

export const extractedPriceList = z.object({
  rows: z.array(z.object({
    name,
    groupTitle: group.nullable(),
    price: amount,
    priceMax: amount,
    priceFrom: z.boolean(),
    currency: currency.nullable(),
    durationMin: z.number().int().positive().nullable(),
    needsReview: z.boolean(),
    catalogRef: z.number().int().positive().nullable().optional().catch(null),
  })).max(PRICE_LIST_ROW_LIMIT),
  notes: z.array(z.string().trim().max(400)).max(12),
});

export type ExtractedPriceList = z.infer<typeof extractedPriceList>;
export type ExtractedPriceRow = ExtractedPriceList["rows"][number];

const existing = z.object({
  id: z.string().min(1).max(100),
  name: z.string(),
  groupTitle: z.string(),
  price: z.number(),
  priceMax: amount,
  priceFrom: z.boolean(),
  currency: z.string(),
  bookableOnline: z.boolean().optional(),
});

export type ExistingPriceRow = z.infer<typeof existing>;

const importRow = z.object({
  name,
  groupTitle: group,
  price: z.number(),
  priceMax: amount,
  priceFrom: z.boolean(),
  currency,
  existing: existing.nullable(),
  durationMin: z.number().int().nullable(),
  bookableOnline: z.boolean(),
}).superRefine((row, ctx) => {
  const err = validatePrice(row.price, row.priceMax);
  if (err) ctx.addIssue({ code: "custom", message: row.name + " · " + err });
  if (!row.existing && row.bookableOnline && row.durationMin == null) {
    ctx.addIssue({ code: "custom", message: row.name + " · Въведи времетраене за онлайн запис." });
  }
  if (!row.existing && row.durationMin != null) {
    const timing = validateServiceTiming({ durationMin: row.durationMin, bufferMin: 10, activeMin: 0, processingMin: 0 });
    if (timing) ctx.addIssue({ code: "custom", message: row.name + " · " + timing });
  }
});

export const importPriceList = z.object({
  categoryId: z.string().min(1).max(100),
  rows: z.array(importRow).max(PRICE_LIST_ROW_LIMIT),
  archive: z.array(existing).max(PRICE_LIST_ROW_LIMIT).default([]),
}).refine((data) => data.rows.length + data.archive.length > 0, "Избери услуги за запис или скриване.");

export type ImportPriceList = z.input<typeof importPriceList>;

export function normalizedLabel(label: string): string {
  return label.normalize("NFKC").toLocaleLowerCase("bg").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function priceListMatch(row: ExtractedPriceRow, existingRows: ExistingPriceRow[]): ExistingPriceRow | undefined {
  const nameMatches = existingRows.filter((item) => normalizedLabel(item.name) === normalizedLabel(row.name));
  const wantedGroup = row.groupTitle && normalizedLabel(row.groupTitle);
  const groupMatches = wantedGroup
    ? nameMatches.filter((item) => normalizedLabel(item.groupTitle) === wantedGroup)
    : [];
  if (groupMatches.length === 1) return groupMatches[0];
  return nameMatches.length === 1 ? nameMatches[0] : undefined;
}

type TargetProposal =
  | { kind: "existing"; item: ExistingPriceRow; needsReview: boolean }
  | { kind: "new" }
  | { kind: "unclear"; candidates: string[] };

const words = (label: string) => normalizedLabel(label).split(" ").filter(Boolean);
const signature = (tokens: string[]) => [...tokens].sort().join(" ");
const numbers = (label: string) => signature((label.match(/\d+/g) ?? []).map((value) => String(Number(value))));

export function proposePriceListTarget(
  row: ExtractedPriceRow,
  items: ExistingPriceRow[],
  suggestedId?: string,
): TargetProposal {
  const match = priceListMatch(row, items);
  const sameGroup = (item: ExistingPriceRow) =>
    !!row.groupTitle && normalizedLabel(item.groupTitle) === normalizedLabel(row.groupTitle);
  const exact = items.filter((item) => normalizedLabel(item.name) === normalizedLabel(row.name));
  if (match) {
    return { kind: "existing", item: match, needsReview: !!row.groupTitle && !sameGroup(match) };
  }
  if (exact.length > 1) return { kind: "unclear", candidates: exact.map((item) => item.id) };

  const sourceWords = words(row.name);
  const reordered = items.filter((item) => sameGroup(item) && signature(words(item.name)) === signature(sourceWords));
  if (reordered.length === 1) return { kind: "existing", item: reordered[0], needsReview: false };
  if (reordered.length > 1) return { kind: "unclear", candidates: reordered.map((item) => item.id) };

  const sourceNumbers = numbers(row.name);
  const sourceTerms = new Set(sourceWords.filter((word) => word.length >= 3 && !/^\d+$/.test(word)));
  const similar = items.filter((item) => {
    const candidateNumbers = numbers(item.name);
    if (sourceNumbers && candidateNumbers && sourceNumbers !== candidateNumbers) return false;
    const terms = new Set(words(item.name).filter((word) => word.length >= 3 && !/^\d+$/.test(word)));
    const common = [...sourceTerms].filter((word) => terms.has(word)).length;
    return common >= 2 && common / Math.max(sourceTerms.size, terms.size) >= 0.6;
  });
  const suggested = items.find((item) => item.id === suggestedId && numbers(item.name) === sourceNumbers);
  if (suggested && (similar.length < 2 || sameGroup(suggested))) {
    return { kind: "existing", item: suggested, needsReview: true };
  }
  if (similar.length > 0) return { kind: "unclear", candidates: similar.map((item) => item.id) };
  return row.needsReview ? { kind: "unclear", candidates: [] } : { kind: "new" };
}

export function parsePriceText(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+(?:[,.]\d{1,2})?$/.test(trimmed)) return null;
  return Number(trimmed.replace(",", "."));
}

export function euroPrice(row: { price: number; priceMax: number | null; priceFrom: boolean; currency: string }) {
  const price = toEur(row.price, row.currency)!;
  const priceMax = toEur(row.priceMax, row.currency);
  return { price, priceMax: priceMax === price ? null : priceMax, priceFrom: row.priceFrom, currency: "€" };
}
