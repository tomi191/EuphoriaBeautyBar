import { describe, expect, it } from "vitest";
import { euroPrice, importPriceList, parsePriceText, priceListMatch, proposePriceListTarget, type ExistingPriceRow, type ExtractedPriceRow } from "./price-list";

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

  it("preselects a new package in a new group when the price list is clear", () => {
    const packageRow = { ...reading, name: "Пакет – общо 5 посещения", groupTitle: "ПРОГРАМА „ЗИМНО ПОДМЛАДЯВАНЕ“", price: 370 };
    const catalog = [item("1", "Дами")];
    expect(proposePriceListTarget(packageRow, catalog)).toEqual({ kind: "new" });
    expect(proposePriceListTarget({ ...packageRow, needsReview: true }, catalog).kind).toBe("unclear");
  });

  it("keeps a five-visit package distinct from a three-visit package", () => {
    const threeVisits = { ...item("3", "Програми"), name: "Пакет – общо 3 посещения" };
    const row = { ...reading, name: "Пакет – общо 5 посещения", groupTitle: "Програми" };
    expect(proposePriceListTarget(row, [threeVisits], "3")).toEqual({ kind: "new" });
  });

  it("prefills an AI suggestion for manual review and blocks ambiguous exact names", () => {
    const first = item("1", "Дами");
    const second = item("2", "Деца");
    const renamed = { ...reading, name: "Дамско подстригване на дълга коса" };
    expect(proposePriceListTarget(renamed, [first], "1")).toEqual({
      kind: "existing", item: first, needsReview: true,
    });
    expect(proposePriceListTarget({ ...reading, groupTitle: null }, [first, second], "1")).toEqual({
      kind: "unclear", candidates: ["1", "2"],
    });
  });

  it("accepts a cleanup without rewriting prices when rows are selected to hide", () => {
    expect(importPriceList.safeParse({ categoryId: "hair", rows: [] }).success).toBe(false);
    expect(importPriceList.safeParse({
      categoryId: "hair", rows: [], archive: [{ ...item("1", "Дами"), bookableOnline: true }],
    }).success).toBe(true);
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
