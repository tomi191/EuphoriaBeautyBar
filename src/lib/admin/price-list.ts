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
  rows: z.array(importRow).min(1).max(PRICE_LIST_ROW_LIMIT),
});

export type ImportPriceList = z.infer<typeof importPriceList>;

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
