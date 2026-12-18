import Image from "next/image";
import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { formatAmount } from "@/lib/booking/price";
import {
  CORTI_GLOW_CLAIM,
  CORTI_GLOW_DIET_NOTE,
  CORTI_GLOW_NIGHTS,
  cortiGlowHref,
  type CortiGlowOffer,
} from "@/lib/partners/lura";

/** «Corti-Glow» без пренасяне на тирето (на телефон иначе остава «Corti-» на един ред). */
export function keepName(text: string): ReactNode[] {
  return text.split("Corti-Glow").flatMap((part, i) =>
    i === 0
      ? [part]
      : [
          <span key={i} className="whitespace-nowrap">
            Corti-Glow
          </span>,
          part,
        ],
  );
}

/**
 * Малката карта за Corti-Glow под «Часът е запазен!». Часът вече е записан, затова
 * картата не стои на пътя на записа. Цената идва отвън (сървърът я чете от luralab.eu);
 * без цена остава само «Виж Corti-Glow».
 */
export function CortiGlowNote({ offer }: { offer: CortiGlowOffer | null }) {
  return (
    <aside aria-label="Партньорски продукт" className="mt-8 border-t border-foreground/10 pt-6 text-left">
      <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-foreground/60">Партньорски продукт · LURA</p>
      <div className="mt-3 flex items-center gap-4">
        <div className="relative size-16 shrink-0 overflow-hidden rounded-md bg-blush-soft sm:size-20">
          <Image
            src="/images/partners/corti-glow-box.webp"
            alt="Кутия Corti-Glow, саше и чаша с готовата напитка"
            fill
            sizes="80px"
            className="object-cover"
          />
        </div>
        <p className="font-display text-lg font-medium">За вечерта след салона</p>
      </div>
      <p className="mt-3 text-sm text-foreground/80">
        Вечерната умора не се вижда, но се усеща. {keepName("Corti-Glow")} е вечерна напитка: едно саше в чаша вода, с вкус на
        горски плодове. {keepName(CORTI_GLOW_CLAIM)}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-x-4">
        <a
          href={cortiGlowHref("booking")}
          target="_blank"
          rel="sponsored noopener"
          className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          Виж Corti-Glow
          <ArrowUpRight className="size-4 shrink-0" aria-hidden />
          <span className="sr-only">(отваря luralab.eu в нов раздел)</span>
        </a>
        {offer && (
          <span className="text-sm text-foreground/70">
            {formatAmount(offer.price)}&nbsp;€ за {CORTI_GLOW_NIGHTS} вечери
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{CORTI_GLOW_DIET_NOTE}</p>
    </aside>
  );
}
