import Image from "next/image";
import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Reveal } from "@/components/reactbits/reveal";
import { keepName } from "@/components/partners/corti-glow-note";
import { formatAmount } from "@/lib/booking/price";
import {
  CORTI_GLOW_CLAIM,
  CORTI_GLOW_DIET_NOTE,
  CORTI_GLOW_NIGHTS,
  cortiGlowHref,
  getCortiGlowOffer,
} from "@/lib/partners/lura";

/**
 * Corti-Glow на началната, след «За Euphoria»: тих блок за грижата след салона.
 * По-малък от блоковете с услуги и далеч от пътя към записа.
 * Цената се чете от luralab.eu (кеш за час); без нея блокът излиза без цена.
 */
export async function CortiGlowSection() {
  const offer = await getCortiGlowOffer();

  return (
    <section aria-labelledby="corti-glow-title" className="bg-background py-16 lg:py-24">
      <div className="mx-auto max-w-7xl px-4 lg:px-10">
        <Reveal>
          <div className="grid overflow-hidden rounded-md border border-foreground/10 lg:grid-cols-2">
            <div className="relative aspect-square bg-blush-soft sm:aspect-[4/3] lg:aspect-auto lg:min-h-[36rem]">
              <Image
                src="/images/partners/corti-glow-box.webp"
                alt="Кутия Corti-Glow, саше и чаша с готовата напитка"
                fill
                sizes="(max-width: 1024px) 100vw, 50vw"
                className="object-cover"
              />
            </div>

            <div className="p-8 md:p-12 lg:px-14 lg:py-10">
              <span className="font-mono text-[11px] uppercase tracking-[0.25em] text-foreground/60">
                Партньорски продукт · LURA
              </span>
              <h2
                id="corti-glow-title"
                className="mt-5 font-display text-4xl leading-[1.05] font-medium text-balance md:text-5xl"
              >
                Грижата не свършва, когато станеш от стола.
              </h2>
              <p className="mt-6 max-w-xl font-serif text-lg italic text-foreground/75">
                Прическата и маникюрът се виждат в огледалото. Вечерната умора не се вижда, но се усеща.
              </p>
              <p className="mt-4 max-w-xl text-foreground/80">
                {keepName("Corti-Glow")} е вечерна напитка от LURA, марка за хранителни добавки от Варна. Разбъркваш едно саше в
                чаша вода, вкусът е на горски плодове. {keepName(CORTI_GLOW_CLAIM)}
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
                <Button
                  asChild
                  size="lg"
                  className="group h-14 gap-2.5 rounded-full bg-foreground px-8 text-base text-background hover:bg-primary has-[>svg]:px-8"
                >
                  <a href={cortiGlowHref("home")} target="_blank" rel="sponsored noopener">
                    Виж Corti-Glow
                    <ArrowUpRight className="size-4 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                    <span className="sr-only">(отваря luralab.eu в нов раздел)</span>
                  </a>
                </Button>
                {offer && (
                  <p className="whitespace-nowrap text-foreground/80">
                    <span className="font-display text-2xl font-medium text-foreground">
                      {formatAmount(offer.price)}&nbsp;€
                    </span>{" "}
                    <span className="text-sm text-muted-foreground">за {CORTI_GLOW_NIGHTS} вечери</span>
                  </p>
                )}
              </div>

              <p className="mt-6 max-w-xl text-xs text-muted-foreground">
                {CORTI_GLOW_DIET_NOTE} Поръчва се от luralab.eu.
              </p>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
