import { db } from "@/lib/db";
import type { ServiceCategory, ServiceItem, Currency } from "@/lib/data/services";
import { KIND_BY_SLUG } from "@/lib/booking/kind";
import { getReadiness, isReady } from "@/lib/booking/readiness";
import { slugify } from "@/lib/utils";
import { onlineItemIds } from "@/lib/seo/booking-copy";
import { getServiceImages } from "@/lib/images/service-image-storage";

/**
 * Презентационни/SEO полета, които НЕ са цени и не се менят от admin —
 * пазят се статично по slug. Всичко друго (текстове, групи, цени) идва от БД.
 */
const PRESENTATION: Record<string, { seoTitle: string; metaTitle: string; metaDescription: string; popular: string[] }> = {
  "frizorski-uslugi": {
    // H1 на хъба: „Фризьорски салон" + „Варна" (целева заявка „фризьорски салон варна").
    seoTitle: "Фризьорски салон във Варна: подстригване, цвят и прически",
    // „балаяж" живее на /uslugi/balayazh-varna — тук хъбът държи „фризьорски салон варна (цени)".
    metaTitle: "Фризьорски салон във Варна — цени, кв. Левски",
    metaDescription:
      "Фризьорски салон в кв. Левски, Варна: подстригване, боядисване, кичури, балаяж и прически. Реални цени „от“ и онлайн записване.",
    popular: ["Балаяж", "Кичури на фолио", "Подстригване", "Официална прическа", "Корекция на цвят"],
  },
  "frizorski-terapii": {
    seoTitle: "Фризьорски терапии във Варна — възстановяване, хидратация и блясък",
    metaTitle: "Фризьорски терапии във Варна — кератин, Kerasilk",
    metaDescription:
      "Кератинова терапия Goldwell Kerasilk, ампули Nashi Argan, ламеларна вода и минерални терапии за коса във Варна. Запази час онлайн в Euphoria.",
    popular: ["Кератинова терапия (Kerasilk)", "Ботокс за коса", "Nashi Argan", "Ламеларна вода"],
  },
  "manikyur-i-pedikyur": {
    seoTitle: "Маникюр и педикюр във Варна: грижа за ръцете и краката ти",
    // „педикюр варна" (350/мес) + „...цени"; „медицински педикюр" има собствена
    // programmatic страница — не се дублира в title-а на хъба.
    metaTitle: "Маникюр и педикюр във Варна: цени, кв. Левски",
    // {price:Име} се попълва от ценоразписа в generateMetadata (fillPrices).
    metaDescription:
      "Маникюр с гел лак {price:Маникюр с гел лак}, с обикновен лак {price:Маникюр с обикновен лак}, педикюр от {price:Педикюр без лак}. Цени и време на всяка услуга, салон Euphoria в кв. Левски, Варна. {book:Запис онлайн.|Запис по телефона.}",
    popular: ["Гел маникюр", "Френски / омбре", "Класически педикюр", "Кератинова терапия", "Медицински педикюр"],
  },
  kozmetika: {
    seoTitle: "Козметични услуги във Варна — грижа за кожата и лицето ти",
    metaTitle: "Козметик във Варна, кв. Левски — терапии за лице",
    metaDescription:
      "Козметичен салон в кв. Левски, Варна: почистване на лице, Hydrafacial, микронидлинг, анти-ейдж терапии и мигли. Запази час онлайн.",
    popular: ["Hydrafacial", "Микронидлинг", "Химичен пилинг (BioRePeel)", "Японски лифтинг масаж", "Кола маска"],
  },
};

const VALID_ICONS = ["scissors", "sparkles", "hand-heart", "flower"] as const;
type Icon = (typeof VALID_ICONS)[number];

function toItem(i: { name: string; price: number; priceMax: number | null; priceFrom: boolean; currency: string; duration: string | null; durationMin?: number; description: string | null; imageUrl?: string }, online: boolean): ServiceItem {
  return {
    name: i.name,
    imageUrl: i.imageUrl,
    price: i.price,
    priceFrom: i.priceFrom,
    priceMax: i.priceMax ?? undefined,
    currency: (i.currency === "€" ? "€" : "лв") as Currency,
    duration: i.duration ?? undefined,
    durationMin: i.durationMin,
    description: i.description ?? undefined,
    online,
  };
}

/** Уникални стойности, запазвайки реда. */
function uniq(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) if (!seen.has(v)) { seen.add(v); out.push(v); }
  return out;
}

/**
 * Чете каталога услуги от БД и го сглобява в структурата, която страниците
 * очакват (групирано по group_title). Цените, текстовете и продължителностите
 * идват от admin → промяна там се отразява на сайта (с revalidatePath).
 */
interface PriceParts {
  price: number;
  priceMax: number | null;
  priceFrom: boolean;
}

/**
 * Публичната цена за услуга = диапазон/„от" across изпълнителите, които реално я
 * предлагат. Базовата каталожна цена влиза САМО ако в този kind има „не-curated"
 * изпълнител (който таксува по каталога) — иначе показваме само реалните оферти.
 */
function publicPrice(base: PriceParts, offers: PriceParts[], includeBase: boolean): PriceParts {
  const lows: number[] = [];
  const highs: number[] = [];
  let anyFrom = false;
  const consider = (p: PriceParts) => {
    lows.push(p.price);
    highs.push(p.priceMax && p.priceMax > p.price ? p.priceMax : p.price);
    anyFrom = anyFrom || p.priceFrom;
  };
  if (includeBase) consider(base);
  for (const o of offers) consider(o);
  if (lows.length === 0) consider(base); // защита: услуга без оферти → базова цена
  const low = Math.min(...lows);
  const high = Math.max(...highs);
  return { price: low, priceMax: high > low ? high : null, priceFrom: anyFrom };
}

/**
 * Цената от ценоразписа по id на услуга: един източник за /uslugi и за търсенето и списъка в
 * /zapazi-chas. `readyResources` са активните и готови изпълнители; оферти на други не се броят.
 */
export function publicPricesByItem(
  items: { id: string; categoryId: string; price: number; priceMax: number | null; priceFrom: boolean }[],
  categories: { id: string; slug: string }[],
  offers: { serviceItemId: string; resourceId: string; price: number; priceMax: number | null; priceFrom: boolean }[],
  readyResources: { id: string; kind: string }[],
): Map<string, PriceParts> {
  const activeResourceIds = new Set(readyResources.map((r) => r.id));
  const liveOffers = offers.filter((o) => activeResourceIds.has(o.resourceId));

  // Оферти по услуга + брой оферти на изпълнител (за curation статуса).
  const offersByItem = new Map<string, PriceParts[]>();
  const offerCount = new Map<string, number>();
  for (const o of liveOffers) {
    const arr = offersByItem.get(o.serviceItemId);
    const parts: PriceParts = { price: o.price, priceMax: o.priceMax, priceFrom: o.priceFrom };
    if (arr) arr.push(parts);
    else offersByItem.set(o.serviceItemId, [parts]);
    offerCount.set(o.resourceId, (offerCount.get(o.resourceId) ?? 0) + 1);
  }
  // Kind-ове с поне един „не-curated" изпълнител (0 оферти → таксува по каталога).
  const kindHasBaseSeller = new Set<string>();
  for (const r of readyResources) if ((offerCount.get(r.id) ?? 0) === 0) kindHasBaseSeller.add(r.kind);

  const slugById = new Map(categories.map((c) => [c.id, c.slug]));
  const out = new Map<string, PriceParts>();
  for (const i of items) {
    const slug = slugById.get(i.categoryId);
    const kind = slug ? KIND_BY_SLUG[slug] : undefined;
    const includeBase = kind ? kindHasBaseSeller.has(kind) : true;
    out.set(i.id, publicPrice({ price: i.price, priceMax: i.priceMax, priceFrom: i.priceFrom }, offersByItem.get(i.id) ?? [], includeBase));
  }
  return out;
}

export async function getServiceCatalog(): Promise<ServiceCategory[]> {
  const [cats, items, offers, activeResources, images] = await Promise.all([
    db.query.serviceCategories.findMany({
      where: (c, { eq }) => eq(c.active, true),
      orderBy: (c, { asc }) => [asc(c.sortOrder)],
    }),
    db.query.serviceItems.findMany({ where: (s, { eq }) => eq(s.bookableOnline, true), orderBy: (s, { asc }) => [asc(s.sortOrder)] }),
    db.query.resourceServices.findMany({ where: (rs, { eq }) => eq(rs.active, true) }),
    db.query.resources.findMany({ where: (r, { eq }) => eq(r.active, true), columns: { id: true, kind: true } }),
    getServiceImages(),
  ]);

  // Оферта на ДЕАКТИВИРАН изпълнител не е публична цена: човекът вече не работи в
  // салона, а редовете му остават (за да не се губят при връщане). Без този филтър
  // ценоразписът показваше цените на напуснала маникюристка (одит №7).
  // Същото за неготов изпълнител (без своя услуга): още не е пред клиентите.
  const readiness = await getReadiness(activeResources.map((r) => r.id));
  const resources = activeResources.filter((r) => isReady(readiness.get(r.id)));
  const prices = publicPricesByItem(items, cats, offers, resources);
  const online = onlineItemIds(items, cats, offers, resources);

  return cats.map((c) => {
    const catItems = items.filter((i) => i.categoryId === c.id);
    const itemToOpt = (i: (typeof items)[number]): ServiceItem => {
      const pp = prices.get(i.id)!;
      return toItem({
        name: i.name,
        imageUrl: images[i.id],
        price: pp.price,
        priceMax: pp.priceMax,
        priceFrom: pp.priceFrom,
        currency: i.currency,
        duration: c.slug === "kozmetika" ? null : i.duration,
        durationMin: c.slug === "kozmetika" ? undefined : i.durationMin,
        description: i.description,
      }, online.has(i.id));
    };
    const groupTitles = uniq(catItems.map((i) => i.groupTitle));
    const groups = groupTitles.map((title) => ({
      title,
      items: catItems.filter((i) => i.groupTitle === title).map(itemToOpt),
    }));
    const pres = PRESENTATION[c.slug];
    const icon = (VALID_ICONS.includes(c.icon as Icon) ? c.icon : "sparkles") as Icon;

    return {
      slug: c.slug,
      title: c.title,
      shortTitle: c.shortTitle,
      tagline: c.tagline,
      description: c.description,
      longDescription: c.longDescription,
      icon,
      heroImage: c.heroImage,
      seoTitle: pres?.seoTitle ?? `${c.title} във Варна`,
      metaTitle: pres?.metaTitle ?? `${c.title} във Варна`,
      metaDescription: pres?.metaDescription ?? c.description,
      popular: pres?.popular ?? catItems.slice(0, 5).map((i) => i.name),
      groups,
      // „Препоръчани" за визитката на категорията — диапазонни цени across изпълнители.
      featured: catItems.slice(0, 3).map(itemToOpt),
    } satisfies ServiceCategory;
  });
}

/** Една категория по slug (или undefined). */
export async function getCatalogCategory(slug: string): Promise<ServiceCategory | undefined> {
  const all = await getServiceCatalog();
  return all.find((c) => c.slug === slug);
}

export interface ServiceDetail {
  category: ServiceCategory;
  groupTitle: string;
  item: ServiceItem;
  /** Sibling услуги от същата категория (за cross-links). */
  siblings: { name: string; slug: string }[];
}

/**
 * Услуга по категория-slug + услуга-slug (slug = slugify(name) засега; виж spec
 * за DB slug колона при scale). Връща и siblings за вътрешно линкване.
 */
export async function getServiceDetail(catSlug: string, serviceSlug: string): Promise<ServiceDetail | null> {
  const cats = await getServiceCatalog();
  const category = cats.find((c) => c.slug === catSlug);
  if (!category) return null;
  for (const g of category.groups) {
    const item = g.items.find((i) => slugify(i.name) === serviceSlug);
    if (item) {
      const siblings = g.items
        .filter((i) => i.name !== item.name)
        .slice(0, 3)
        .map((i) => ({ name: i.name, slug: slugify(i.name) }));
      return { category, groupTitle: g.title, item, siblings };
    }
  }
  return null;
}
