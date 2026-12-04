import { describe, expect, it } from "vitest";
import { euroPrice, importPriceList, parsePriceText, priceListMatch, type ExistingPriceRow, type ExtractedPriceRow } from "./price-list";

const item = (id: string, groupTitle: string): ExistingPriceRow => ({
  id, groupTitle, name: "Подстригване – дълга коса", price: 40, priceMax: null, priceFrom: false, currency: "€",
});
const reading: ExtractedPriceRow = {
  name: "ПОДСТРИГВАНЕ - дълга коса", groupTitle: "Дами", price: 42, priceMax: null, priceFrom: false,
  currency: "€", durationMin: null, needsReview: false,
};

describe("price list review", () => {
  it("uses the group to disambiguate identical service names", () => {
    expect(priceListMatch(reading, [item("1", "Деца"), item("2", "Дами")])?.id).toBe("2");
    expect(priceListMatch({ ...reading, groupTitle: null }, [item("1", "Деца"), item("2", "Дами")])).toBeUndefined();
  });

  it("parses Bulgarian decimals and converts a printed lev range to euros", () => {
    expect(parsePriceText(" 39,12 ")).toBe(39.12);
    expect(parsePriceText("39.123")).toBeNull();
    expect(parsePriceText("")).toBeNull();
    expect(euroPrice({ price: 39.12, priceMax: 58.67, priceFrom: true, currency: "лв" })).toEqual({
      price: 20, priceMax: 30, priceFrom: true, currency: "€",
    });
  });

  it("requires a real duration for a new service enabled for online booking", () => {
    const row = { ...reading, existing: null, bookableOnline: true };
    const input = (data: object) => importPriceList.safeParse({ categoryId: "hair", rows: [{ ...row, ...data }] });
    expect(input({}).success).toBe(false);
    expect(input({ durationMin: 35 }).success).toBe(true);
    expect(input({ bookableOnline: false }).success).toBe(true);
    expect(input({ durationMin: 35, priceMax: 22 }).success).toBe(false);
  });
});
