/**
 * Corti-Glow от LURA: партньорски продукт, показан на началната и след записан час.
 *
 * Цената не се пише на ръка: чете се от данните за продукта (JSON-LD Product.offers)
 * на страницата в luralab.eu и се опреснява на час. Ако четенето не успее, картата
 * излиза без цена. Стара или измислена цена не се показва.
 *
 * Здравни твърдения (Рег. 1924/2006): името «Corti-Glow» стои винаги в един блок
 * с разрешеното твърдение за магнезий и витамин B6 (CLAIM). До продукта не се пише
 * за стрес, сън, спокойствие, кожа или коса.
 */

export const CORTI_GLOW_PAGE = "https://luralab.eu/bg/product/corti-glow";

/** Сашета в една кутия: една кутия = 30 вечери. */
export const CORTI_GLOW_NIGHTS = 30;

/**
 * Разрешеното твърдение за магнезий и B6 (EU регистър, както е на luralab.eu, сверено 23.11.2026),
 * с името вместо «в нея», за да стои името до твърдението и без съседно изречение.
 */
export const CORTI_GLOW_CLAIM =
  "Магнезият и витамин B6 в Corti-Glow допринасят за намаляването на чувството на отпадналост и умора.";

export const CORTI_GLOW_DIET_NOTE =
  "Хранителна добавка. Важни са разнообразното и балансирано хранене и здравословният начин на живот.";

export type CortiGlowSpot = "home" | "booking";

/** Връзка към продукта с UTM, за да се виждат в LURA посещенията и поръчките от салона. */
export function cortiGlowHref(spot: CortiGlowSpot): string {
  const url = new URL(CORTI_GLOW_PAGE);
  url.searchParams.set("utm_source", "euphoriabeauty.eu");
  url.searchParams.set("utm_medium", "referral");
  url.searchParams.set("utm_campaign", "salon-card");
  url.searchParams.set("utm_content", spot);
  return url.toString();
}

export type CortiGlowOffer = { price: number; currency: "EUR" };

type Json = Record<string, unknown>;

function asOffers(value: unknown): Json[] {
  if (Array.isArray(value)) return value.filter((o): o is Json => !!o && typeof o === "object");
  if (value && typeof value === "object") return [value as Json];
  return [];
}

function isProduct(node: Json): boolean {
  const t = node["@type"];
  return t === "Product" || (Array.isArray(t) && t.includes("Product"));
}

/**
 * Цената на една кутия от HTML на продуктовата страница. Взима се само офертата
 * «1 кутия» (или единствената оферта), в евро и с положителна цена; иначе null.
 */
export function parseCortiGlowOffer(html: string): CortiGlowOffer | null {
  const scripts = html.matchAll(/<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g);
  for (const [, body] of scripts) {
    let data: unknown;
    try {
      data = JSON.parse(body);
    } catch {
      continue;
    }
    const nodes = (Array.isArray(data) ? data : [data]).filter((n): n is Json => !!n && typeof n === "object");
    const product = nodes.find(isProduct);
    if (!product) continue;

    const offers = asOffers(product.offers);
    const single =
      offers.find((o) => typeof o.name === "string" && o.name.trim().startsWith("1 ")) ??
      (offers.length === 1 ? offers[0] : undefined);
    if (!single) return null;

    const price = typeof single.price === "string" ? Number(single.price) : single.price;
    if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) return null;
    if (single.priceCurrency !== "EUR") return null;
    if (typeof single.availability === "string" && !single.availability.endsWith("InStock")) return null;
    return { price, currency: "EUR" };
  }
  return null;
}

/** Цената от luralab.eu, кеширана за час. null при грешка, за да тръгне картата без цена. */
export async function getCortiGlowOffer(): Promise<CortiGlowOffer | null> {
  try {
    const res = await fetch(CORTI_GLOW_PAGE, {
      headers: { accept: "text/html" },
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      console.warn(`[lura] ${res.status} при четене на цената`);
      return null;
    }
    const offer = parseCortiGlowOffer(await res.text());
    if (!offer) console.warn("[lura] няма цена за «1 кутия» в данните на страницата");
    return offer;
  } catch (err) {
    console.warn("[lura] цената не се прочете:", err instanceof Error ? err.message : err);
    return null;
  }
}
