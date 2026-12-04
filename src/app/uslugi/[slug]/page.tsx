import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowDown, ArrowRight, Calendar, ChevronRight, Phone } from "lucide-react";
import { CatalogNavigation } from "@/components/service/catalog-navigation";
import { PricingTable } from "@/components/service/pricing-table";
import { Reveal } from "@/components/reactbits/reveal";
import { BlurText } from "@/components/reactbits/blur-text";
import { Button } from "@/components/ui/button";
import { JsonLd } from "@/components/seo/json-ld";
import { getServiceCatalog, getCatalogCategory } from "@/lib/data/service-catalog";
import { siteConfig } from "@/lib/site";
import { breadcrumbSchema, serviceSchema, faqSchema } from "@/lib/schema";
import { slugify } from "@/lib/utils";
import { SERVICE_ANSWER, SERVICE_FAQ, SERVICE_INTRO } from "@/lib/data/service-faq";
import { fillPrices } from "@/lib/seo/price-tokens";
import { fillBooking, phoneOnlyCopy } from "@/lib/seo/booking-copy";
import { renderInline } from "@/components/blog/post-renderer";
import { JournalPosts } from "@/components/seo/journal-posts";
import { hubAnswer, haircutPriceFaq, keratinPriceFaq } from "@/lib/seo/hub-answer";
import { CategoryPromoStrip } from "@/components/campaigns/promo-blocks";
import { loadRunningCampaigns } from "@/lib/campaigns/public";
import { todaySofia } from "@/lib/campaigns/core";

// Промоциите в категорията (№11) тръгват и свършват по дата: страницата се опреснява на 10 минути.
export const revalidate = 600;

const cosmeticsGroupLabels = new Map([
  ["ПРОГРАМА „ЗИМНО ПОДМЛАДЯВАНЕ“", "Програма „Зимно подмладяване“"],
  ["ПОВЪРХНОСТНА ЕКСФОЛИАЦИЯ", "Повърхностна ексфолиация"],
  ["ПРОФЕСИОНАЛНИ ПРОЦЕДУРИ ЗА ЛИЦЕ", "Професионални процедури за лице"],
  ["КОЛАГЕНО-СТИМУЛИРАЩИ ПРОЦЕДУРИ ЧРЕЗ МИКРОНИДЛИНГ", "Колагено-стимулиращи процедури чрез микронидлинг"],
  ["ТЯЛО - FR-HAUT EXOTECH BO-DY", "Тяло – FR-HAUT EXOTECH BO-DY"],
  ["КОЛА МАСКА - ЖЕНИ", "Кола маска – жени"],
  ["КОЛА МАСКА - МЪЖЕ", "Кола маска – мъже"],
  ["ВЕЖДИ", "Вежди"],
  ["ПОЧИСТВАНЕ НА ЛИЦЕ И ГРЪБ", "Почистване на лице и гръб"],
  ["АПАРАТНИ ТЕХНОЛОГИИ И ПОЧИСТВАНИЯ", "Апаратни технологии и почиствания"],
  ["МАСАЖИ И МАНУАЛНИ ТЕХНИКИ", "Масажи и мануални техники"],
]);

interface ServiceDetailParams {
  params: Promise<{ slug: string }>;
}

export function generateStaticParams() {
  // Категориите се кешират при първо отваряне с актуални данни от каталога.
  return [];
}

export async function generateMetadata({ params }: ServiceDetailParams): Promise<Metadata> {
  const { slug } = await params;
  const category = await getCatalogCategory(slug);
  if (!category) return { robots: { index: false } };
  // Описанието може да носи {price:Име} от ценоразписа; липсва ли цена, пада към описанието на категорията.
  // {book:онлайн|телефон}: онлайн, ако поне една услуга в категорията се записва онлайн (решение 43).
  const online = category.groups.some((g) => g.items.some((i) => i.online));
  const description =
    (category.metaDescription && fillPrices(fillBooking(category.metaDescription, online), [category])) || category.description;
  return {
    // metaTitle носи „Варна, кв. Левски" (template добавя " · Euphoria"); fallback към seoTitle.
    title: category.metaTitle ?? category.seoTitle,
    description,
    alternates: { canonical: `/uslugi/${category.slug}` },
    openGraph: {
      type: "website",
      url: `/uslugi/${category.slug}`,
      title: category.seoTitle,
      description,
      images: [category.heroImage],
    },
  };
}

export default async function ServiceDetailPage({ params }: ServiceDetailParams) {
  const { slug } = await params;
  const allCategories = await getServiceCatalog();
  const category = allCategories.find((c) => c.slug === slug);
  if (!category) notFound();

  const otherCategories = allCategories.filter((c) => c.slug !== category.slug);
  const promos = await loadRunningCampaigns().catch(() => []);

  const groupIds = new Set<string>();
  const groupSections = category.groups.map((group) => {
    const baseId = `g-${slugify(group.title) || "grupa"}`;
    let id = baseId;
    for (let suffix = 2; groupIds.has(id); suffix++) id = `${baseId}-${suffix}`;
    groupIds.add(id);
    const label = category.slug === "kozmetika" ? cosmeticsGroupLabels.get(group.title) ?? group.title : group.title;
    return { ...group, id, label };
  });

  const prices = category.groups.flatMap((g) => g.items.map((i) => i.price));
  const priceCurrency = category.groups[0]?.items[0]?.currency === "€" ? "EUR" : "BGN";
  const offerRange = prices.length > 0
    ? { lowPrice: Math.min(...prices), highPrice: Math.max(...prices), priceCurrency }
    : undefined;

  // Хъбът на фризьорските услуги: жива цена за подстригване като първи въпрос (AEO).
  const isHairHub = category.slug === "frizorski-uslugi";
  // Ценови FAQ с живи цени: хъбът (подстригване) и терапиите (кератин) — заявките „... цена".
  const priceFaq = isHairHub
    ? haircutPriceFaq(category)
    : category.slug === "frizorski-terapii"
      ? keratinPriceFaq(category)
      : null;
  // Има ли онлайн запис поне за една услуга в категорията; без него текстовете за ноктите казват «по телефона» (решение 43).
  const online = category.groups.some((g) => g.items.some((i) => i.online));
  const phoneOnly = phoneOnlyCopy(category.slug, online);
  // {price:Име}/{min:Име} от ценоразписа; въпрос с липсваща цена отпада и от schema.
  const faq = [...(priceFaq ? [priceFaq] : []), ...(SERVICE_FAQ[category.slug] ?? [])].flatMap((f) => {
    const answer = fillPrices(fillBooking(f.answer, online), [category]);
    return answer ? [{ question: f.question, answer }] : [];
  });
  const intro = (SERVICE_INTRO[category.slug] ?? []).map((p) => fillBooking(p, online));
  // Отговорът под H1 заменя подзаглавието, когато го има и цените му са в ценоразписа.
  const answer = SERVICE_ANSWER[category.slug] ? fillPrices(SERVICE_ANSWER[category.slug], [category]) : null;

  return (
    <>
      {/* Лентата с промоциите в категорията (кадър кръг-2/категория-1440): най-горе, над героя */}
      <CategoryPromoStrip campaigns={promos} slug={category.slug} today={todaySofia()} />
      {/* HERO — реалната снимка на услугата във фон + топъл воал (като началната страница) */}
      <section id="info" className="relative isolate min-h-[70svh] overflow-hidden bg-cream lg:min-h-[76svh]">
        {/* Фон — реалната снимка на услугата */}
        <Image
          src={category.heroImage}
          alt={`${category.title} в Euphoria, кв. Левски, Варна`}
          fill
          priority
          fetchPriority="high"
          quality={75}
          sizes="100vw"
          className="-z-20 object-cover object-center"
        />
        {/* Топъл воал — четим текст отляво, снимката се отваря отдясно */}
        <div
          aria-hidden
          className="absolute inset-0 -z-10 bg-gradient-to-t from-background via-background/85 to-background/45 lg:bg-gradient-to-r lg:from-background lg:via-background/80 lg:to-transparent"
        />

        <div className="relative z-10 mx-auto flex min-h-[70svh] max-w-7xl flex-col px-4 pt-28 pb-12 lg:min-h-[76svh] lg:px-10 lg:pt-32">
          <nav aria-label="Трохи" className="flex flex-wrap items-center gap-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
            <Link href="/" className="hover:text-foreground">Начало</Link>
            <ChevronRight className="size-3" />
            <Link href="/uslugi" className="hover:text-foreground">Услуги</Link>
            <ChevronRight className="size-3" />
            <span className="text-foreground">{category.title}</span>
          </nav>

          <div className="flex flex-1 items-center">
            <div className="max-w-2xl">
              <p className="mb-3 font-mono text-[11px] uppercase tracking-[0.25em] text-foreground/60">
                {category.shortTitle} · кв. Левски, Варна
              </p>
              <BlurText
                as="h1"
                text={category.seoTitle}
                className="font-display text-4xl leading-[1.05] font-medium text-balance md:text-5xl lg:text-6xl"
                stagger={0.025}
              />
              {isHairHub && (
                <p className="mt-6 max-w-xl text-lg leading-relaxed text-foreground/85">{hubAnswer(category)}</p>
              )}
              <p className={`${isHairHub ? "mt-4" : "mt-6"} max-w-xl font-serif text-xl italic text-foreground/80`}>
                {answer ?? category.tagline}
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Button asChild size="lg" variant="outline" className="h-12 rounded-full border-foreground/30 bg-background/60 px-6 backdrop-blur">
                  <a href="#ceni">Виж услугите и цените <ArrowDown className="size-4" aria-hidden="true" /></a>
                </Button>
                <Button asChild size="lg" className="h-12 rounded-full bg-foreground px-8 text-background hover:bg-primary">
                  <Link href="/zapazi-chas">
                    <Calendar className="size-4" /> Запиши час
                  </Link>
                </Button>
                <Button asChild size="lg" variant="outline" className="h-12 rounded-full border-foreground/30 bg-background/60 px-8 backdrop-blur">
                  <a href={`tel:${siteConfig.contact.phone}`}>
                    <Phone className="size-4" /> {siteConfig.contact.phoneFormatted}
                  </a>
                </Button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="ceni" aria-labelledby="catalog-title" tabIndex={-1} className="scroll-mt-20 border-t border-border/40 py-10 md:py-14 lg:py-20">
        <div className="mx-auto max-w-7xl px-4 lg:px-10">
          <h2 id="catalog-title" className="mb-6 font-display text-3xl font-medium md:mb-8 md:text-4xl">Услуги и цени</h2>
          <div className="grid items-start gap-5 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-10 xl:grid-cols-[19rem_minmax(0,1fr)] xl:gap-14">
            <CatalogNavigation
              categories={allCategories.map(({ title, slug }) => ({ title, slug }))}
              currentSlug={category.slug}
              groups={groupSections.map(({ id, label }) => ({ id, label }))}
            />
            <div className="min-w-0 space-y-12 lg:space-y-16">
              {groupSections.map((group) => (
                <section key={group.id} id={group.id} aria-labelledby={group.id + "-title"} tabIndex={-1} className="scroll-mt-36 lg:scroll-mt-24">
                  <header className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border/60 pb-3">
                    <h3 id={group.id + "-title"} className="min-w-0 break-words font-display text-xl font-medium md:text-2xl">{group.label}</h3>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {group.items.length} {group.items.length === 1 ? "услуга" : "услуги"}
                    </span>
                  </header>
                  <PricingTable groups={[{ title: group.title, items: group.items }]} hideHeader categorySlug={slug} />
                </section>
              ))}
              {groupSections.length === 0 && (
                <p className="rounded-lg border border-border p-5 text-muted-foreground">
                  За услуги и цени в тази категория се свържи с нас на{" "}
                  <a href={`tel:${siteConfig.contact.phone}`} className="font-medium text-foreground underline underline-offset-4">
                    {siteConfig.contact.phoneFormatted}
                  </a>.
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* OPISANIE / longDescription + уникален локален текст */}
      <section className="border-y border-border/40 bg-secondary/40 py-16 lg:py-24">
        <div className="mx-auto max-w-3xl px-4 lg:px-8">
          <Reveal>
            <p className="text-center font-serif text-xl leading-relaxed italic text-foreground/85 md:text-2xl">
              &ldquo;{category.longDescription}&rdquo;
            </p>
          </Reveal>
          {intro.length > 0 && (
            <Reveal delay={0.1}>
              <div className="mt-10 space-y-4 border-t border-border/50 pt-10 text-foreground/80 md:text-lg">
                {intro.map((p, idx) => (
                  <p key={idx} className="leading-relaxed">{renderInline(p)}</p>
                ))}
              </div>
            </Reveal>
          )}
        </div>
      </section>

      {/* FAQ — локални Q&A (FAQPage schema за AI Overviews / People Also Ask) */}
      {faq.length > 0 && (
        <section className="border-t border-border/40 bg-secondary/30 py-20 lg:py-28">
          <div className="mx-auto max-w-3xl px-4 lg:px-8">
            <Reveal>
              <p className="mb-3 font-mono text-[11px] uppercase tracking-[0.25em] text-foreground/60">Често задавани въпроси</p>
              <h2 className="font-display text-3xl font-medium md:text-4xl">
                {category.shortTitle} във Варна: <span className="gradient-text">въпроси</span>.
              </h2>
            </Reveal>
            <div className="mt-10 divide-y divide-border/60">
              {faq.map((item, idx) => (
                <Reveal key={item.question} delay={idx * 0.04}>
                  <div className="py-6">
                    <h3 className="font-display text-lg font-medium md:text-xl">{item.question}</h3>
                    <p className="mt-2 leading-relaxed text-foreground/75">{renderInline(item.answer)}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* CROSS-LINKS — другите 3 категории (както live сайта) */}
      <section id="drugi" className="scroll-mt-24 border-t border-border/40 bg-cream py-20 lg:py-28">
        <div className="mx-auto max-w-7xl px-4 lg:px-10">
          <Reveal>
            <div className="mb-10 grid items-end gap-4 md:grid-cols-2">
              <div>
                <p className="mb-3 font-mono text-[11px] uppercase tracking-[0.25em] text-foreground/60">
                  Други услуги
                </p>
                <h2 className="font-display text-4xl font-medium md:text-5xl">
                  Виж и <em className="font-serif italic text-primary">останалите</em>.
                </h2>
              </div>
              <p className="font-serif text-lg italic text-muted-foreground">
                Често комбинираме услуги: кератин + балаяж, маникюр + педикюр, лицева терапия + ламиниране.
              </p>
            </div>
          </Reveal>

          <div className="grid gap-4 md:grid-cols-3">
            {otherCategories.map((c, idx) => (
              <Reveal key={c.slug} delay={idx * 0.06}>
                <Link
                  href={`/uslugi/${c.slug}`}
                  className="group block overflow-hidden rounded-md border border-foreground/10 bg-background transition-colors hover:border-foreground/30"
                >
                  <div className="relative aspect-[4/3] overflow-hidden">
                    <Image
                      src={c.heroImage}
                      alt={c.title}
                      fill
                      sizes="(max-width: 768px) 100vw, 33vw"
                      className="object-cover transition-transform duration-700 group-hover:scale-105"
                    />
                  </div>
                  <div className="p-5">
                    <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-foreground/70">
                      {c.shortTitle}
                    </p>
                    <h3 className="mt-2 font-display text-xl">{c.title}</h3>
                    <span className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-foreground">
                      Виж услугите{" "}
                      <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </div>
                </Link>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {isHairHub && <JournalPosts landingHref="/uslugi/frizorski-uslugi" fallbackLatest />}

      {/* CTA */}
      <section id="kontakt" className="scroll-mt-24 bg-foreground py-20 text-background">
        <div className="mx-auto max-w-3xl px-4 text-center lg:px-8">
          <h2 className="font-display text-4xl font-medium md:text-5xl">
            Готова да опиташ <em className="font-serif italic text-mint">{category.shortTitle.toLowerCase()}</em>?
          </h2>
          <p className="mt-4 text-background/70">
            {phoneOnly
              ? `Запази час по телефона или във Viber: ${siteConfig.contact.phoneFormatted}. Отговаряме лично.`
              : "Запиши се за час по телефон, Viber или през онлайн формата ни. Отговаряме лично."}
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Button asChild size="lg" className="h-12 rounded-md bg-mint px-8 text-foreground hover:bg-mint/80">
              <Link href="/zapazi-chas">
                <Calendar className="size-4" /> Запиши час
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="h-12 rounded-md border-background/30 bg-transparent px-8 text-background hover:bg-background/10">
              <a href={`tel:${siteConfig.contact.phone}`}>
                <Phone className="size-4" /> {siteConfig.contact.phoneFormatted}
              </a>
            </Button>
          </div>
        </div>
      </section>

      <JsonLd
        data={[
          breadcrumbSchema([
            { name: "Начало", url: siteConfig.url },
            { name: "Услуги", url: `${siteConfig.url}/uslugi` },
            { name: category.title, url: `${siteConfig.url}/uslugi/${category.slug}` },
          ]),
          serviceSchema({
            name: category.title,
            description: category.description,
            url: `${siteConfig.url}/uslugi/${category.slug}`,
            category: category.shortTitle,
            offers: offerRange,
            catalog: category.groups.flatMap((g) =>
              g.items.map((i) => ({
                name: i.name,
                price: i.price,
                priceCurrency: i.currency === "€" ? "EUR" : "BGN",
              })),
            ),
          }),
          ...(faq.length > 0 ? [faqSchema(faq)] : []),
        ]}
      />
    </>
  );
}
