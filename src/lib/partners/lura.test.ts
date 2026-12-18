import { describe, expect, it } from "vitest";
import { cortiGlowHref, parseCortiGlowOffer } from "./lura";

const ld = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;

const offer = (name: string, price: number | string, extra: Record<string, unknown> = {}) => ({
  "@type": "Offer",
  name,
  price,
  priceCurrency: "EUR",
  availability: "https://schema.org/InStock",
  ...extra,
});

// Същата форма като живата страница на 18.12.2026: WebSite, Organization, BreadcrumbList, Product.
const live = [
  ld({ "@type": "WebSite", name: "LURA" }),
  ld({ "@type": "Organization", name: "LURA" }),
  ld({ "@type": "Product", name: "Corti-Glow", offers: [offer("1 кутия", 29.99), offer("2 кутии", 54.99), offer("3 кутии", 74.99)] }),
].join("\n");

describe("parseCortiGlowOffer", () => {
  it("взима цената на една кутия от живата форма", () => {
    expect(parseCortiGlowOffer(live)).toEqual({ price: 29.99, currency: "EUR" });
  });

  it("не бърка по-евтина цена на пакет с цената на кутия", () => {
    const html = ld({ "@type": "Product", offers: [offer("3 кутии", 20), offer("1 кутия", 31.5)] });
    expect(parseCortiGlowOffer(html)?.price).toBe(31.5);
  });

  it("приема единствена оферта и цена като текст", () => {
    expect(parseCortiGlowOffer(ld({ "@type": "Product", offers: offer("Кутия", "29.99") }))?.price).toBe(29.99);
  });

  it("връща null без цена, при друга валута, при изчерпан продукт и при счупен JSON", () => {
    expect(parseCortiGlowOffer("<html></html>")).toBeNull();
    expect(parseCortiGlowOffer(ld({ "@type": "Product", offers: [offer("1 кутия", 59, { priceCurrency: "BGN" })] }))).toBeNull();
    expect(
      parseCortiGlowOffer(ld({ "@type": "Product", offers: [offer("1 кутия", 29.99, { availability: "https://schema.org/OutOfStock" })] })),
    ).toBeNull();
    expect(parseCortiGlowOffer(ld({ "@type": "Product", offers: [offer("1 кутия", 0)] }))).toBeNull();
    expect(parseCortiGlowOffer('<script type="application/ld+json">{счупено</script>')).toBeNull();
  });

  it("без оферта «1 кутия» при няколко пакета не показва цена", () => {
    expect(parseCortiGlowOffer(ld({ "@type": "Product", offers: [offer("2 кутии", 54.99), offer("3 кутии", 74.99)] }))).toBeNull();
  });
});

describe("cortiGlowHref", () => {
  it("носи UTM и мястото на картата", () => {
    const url = new URL(cortiGlowHref("booking"));
    expect(url.origin + url.pathname).toBe("https://luralab.eu/bg/product/corti-glow");
    expect(url.searchParams.get("utm_source")).toBe("euphoriabeauty.eu");
    expect(url.searchParams.get("utm_content")).toBe("booking");
  });
});
