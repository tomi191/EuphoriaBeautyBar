"use client";

import * as React from "react";
import { CalendarCheck, Loader2, Images, Scissors, Droplets, Hand, Sparkles, Check, X, Phone, Search, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { createPublicBooking, fetchFirstFreeDay, fetchPublicSlots, quotePublicBooking, type PublicQuote } from "@/lib/actions/public-booking";
import { promoDoneLine, promoNotes } from "@/lib/campaigns/booking-promo";
import { longDay } from "@/lib/campaigns/rules";
import type { DaySlot } from "@/lib/booking/slots";
import { formatEuro, formatServicePrice, priceVaries } from "@/lib/booking/price";
import { BookingCalendar } from "@/components/booking/booking-calendar";
import { siteConfig, cancellationPolicy } from "@/lib/site";
import { searchServices } from "@/lib/booking/service-search";
import { capitalize, humanDay, onHumanDay } from "@/lib/booking/day-label";
import { combineServices, formatDurationShort, sumPriceLabel } from "@/lib/booking/selection-summary";
import { TENANT_LINE, TENANT_ROLE, TENANT_ROLE_SHORT, firstName } from "@/lib/data/tenant-identity";
import { missingReason } from "@/lib/booking/missing-reason";
import { CortiGlowNote } from "@/components/partners/corti-glow-note";
import type { CortiGlowOffer } from "@/lib/partners/lura";

const SALON_PHONE = siteConfig.contact.phone;
const SALON_PHONE_DISPLAY = siteConfig.contact.phoneFormatted;

export interface PublicServiceOpt {
  id: string;
  name: string;
  durationMin: number;
  bufferMin: number;
  category: string;
  groupTitle: string;
  imageUrl?: string | null;
  kind: string;
  price: number;
  priceMax: number | null;
  priceFrom: boolean;
  currency: string;
  /** Цената от ценоразписа (през всички специалисти), показвана преди избор на специалист. */
  listPrice: { price: number; priceMax: number | null; priceFrom: boolean };
}

const formatPrice = formatServicePrice;
/** Цената на услугата, както е в ценоразписа на /uslugi. */
const formatListPrice = (s: PublicServiceOpt) => formatServicePrice({ ...s.listPrice, currency: s.currency });

/** Уникални стойности, запазвайки реда на въвеждане. */
function uniq(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) if (!seen.has(v)) { seen.add(v); out.push(v); }
  return out;
}

const chipCls = (active: boolean) =>
  "rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors " +
  (active ? "border-foreground bg-foreground text-background" : "border-border hover:border-foreground/50");

/** Икона по категория (по shortTitle). Непознатите категории остават без икона. */
const CATEGORY_ICON: Record<string, LucideIcon> = {
  Фризьор: Scissors,
  Терапии: Droplets,
  Маникюр: Hand,
  Козметика: Sparkles,
};

export interface OfferingData {
  price: number;
  priceMax: number | null;
  priceFrom: boolean;
  currency: string;
  durationMin: number;
  bufferMin: number;
  /** Приема ли онлайн часове (иначе клиентът вижда телефон). */
  onlineBookable: boolean;
}

export interface PerformerOpt {
  id: string;
  /** null = специалист под наем без писмено съгласие: картата казва само с какво се занимава. */
  name: string | null;
  /** Специалист под наем (не Снежана): вместо описанието стои «Самостоятелен специалист в салона». */
  tenant: boolean;
  kind: string;
  image: string | null;
  bio: string | null;
  phone: string | null;
  portfolio: { src: string; alt: string }[];
  /** Дали изпълнителят е „curated" (има собствен списък услуги). */
  curated: boolean;
  /** Собствени цени/продължителности по serviceItemId. */
  offerings: Record<string, OfferingData>;
}

/** Течаща промоция с онлайн запис (№11, част 3): значката, двете цени при специалиста и пристигането от картата. */
export interface PromoOpt {
  id: string;
  resourceId: string;
  kind: "discount" | "gift";
  endsOn: string;
  firstVisitOnly: boolean;
  gift: string | null;
  /** «при Снежана» / «при специалиста по маникюр». */
  who: string;
  services: { serviceItemId: string; prevEur: number | null; newEur: number | null }[];
}

/** Избраното от бутона на картата: /zapazi-chas?promo=…&specialist=…&usluga=… */
export interface BookingStart {
  promoId: string | null;
  specialistId: string | null;
  serviceId: string | null;
}

/** Връща цената/продължителността на услуга за конкретен изпълнител (own или каталожна). */
function resolveOffering(svc: PublicServiceOpt, performer: PerformerOpt | undefined): OfferingData {
  const own = performer?.offerings[svc.id];
  if (own) return own;
  return {
    price: svc.price,
    priceMax: svc.priceMax,
    priceFrom: svc.priceFrom,
    currency: svc.currency,
    durationMin: svc.durationMin,
    bufferMin: svc.bufferMin,
    onlineBookable: svc.durationMin > 0,
  };
}

function slotLabel(iso: string) {
  return new Intl.DateTimeFormat("bg-BG", { timeZone: "Europe/Sofia", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
}

function todayStr() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Sofia", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** Кръгъл аватар на изпълнител — логото-mark на салона е fallback, ако няма снимка. */
function PerformerAvatar({ image, size = 56 }: { image: string | null; size?: number }) {
  return (
    <div
      className="relative shrink-0 overflow-hidden rounded-full border border-border bg-secondary"
      style={{ width: size, height: size }}
    >
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="Профилна снимка на специалист от Euphoria Hair & Beauty Bar" className="size-full object-cover" />
      ) : (
        <div className="grid size-full place-items-center p-1.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/brand/logo-mark-black.webp" alt="" className="size-full object-contain dark:hidden" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/brand/logo-mark-white.webp" alt="" className="hidden size-full object-contain dark:block" />
        </div>
      )}
    </div>
  );
}

export function PublicBookingForm({
  services,
  performers,
  closedDates,
  promos = [],
  start,
  cortiGlow,
}: {
  services: PublicServiceOpt[];
  performers: PerformerOpt[];
  closedDates?: string[];
  promos?: PromoOpt[];
  start?: BookingStart;
  /** Цената на Corti-Glow от luralab.eu (null = без цена); без проп картата не излиза. */
  cortiGlow?: CortiGlowOffer | null;
}) {
  // Пристигане от картата на промоцията: услугата и специалистът са избрани (само ако промоцията още тече).
  const startPromo = promos.find((c) => c.id === start?.promoId) ?? null;
  const startSvc = start?.serviceId ? services.find((s) => s.id === start.serviceId) : undefined;
  const startPerformer = start?.specialistId && performers.some((p) => p.id === start.specialistId) ? start.specialistId : "";
  const [categoryName, setCategoryName] = React.useState(startSvc?.category ?? "");
  const [groupTitle, setGroupTitle] = React.useState(startSvc?.groupTitle ?? "");
  const [selectedIds, setSelectedIds] = React.useState<string[]>(startSvc ? [startSvc.id] : []);
  const [performerId, setPerformerId] = React.useState(startSvc ? startPerformer : "");
  const [date, setDate] = React.useState(todayStr());
  const [slots, setSlots] = React.useState<DaySlot[]>([]);
  const [dayClosed, setDayClosed] = React.useState(false);
  const [slot, setSlot] = React.useState("");
  const [loadingSlots, setLoadingSlots] = React.useState(false);
  const [name, setName] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [consent, setConsent] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState("");
  const [done, setDone] = React.useState<{
    when: string;
    service: string;
    who: string;
    promoLine: string | null;
    id: string;
    emailSent: boolean;
  } | null>(null);
  // Цената с промоцията от сървъра (същата сметка като при записа) и за кой избор е.
  const [quote, setQuote] = React.useState<{ key: string; q: PublicQuote } | null>(null);
  const seenPromoId = React.useRef<string | null>(startPromo?.id ?? null);
  const [lightbox, setLightbox] = React.useState<PerformerOpt | null>(null);
  const [serviceQuery, setServiceQuery] = React.useState("");
  // Изборът на услуга се свива в един ред; „Смени“, „Промени“ и „Добави още услуга“ го отварят пак.
  const [pickerOpen, setPickerOpen] = React.useState(false);
  // Денят е избран от клиентката (тогава не го сменяме сами) или от нас (първият свободен).
  const [dateTouched, setDateTouched] = React.useState(false);
  const [autoPicked, setAutoPicked] = React.useState(false);
  const [firstFree, setFirstFree] = React.useState<{ key: string; day: string | null; failed: boolean } | null>(null);

  // Избрани услуги (в реда на добавяне) — поддържа няколко последователни услуги в един визит.
  const selectedServices = React.useMemo(
    () => selectedIds.map((id) => services.find((s) => s.id === id)).filter(Boolean) as PublicServiceOpt[],
    [selectedIds, services],
  );
  const activeKind = selectedServices[0]?.kind ?? "";
  const hasSelection = selectedServices.length > 0;
  const serviceNamesLabel = selectedServices.map((s) => s.name).join(" + ");
  const showPicker = !hasSelection || pickerOpen;

  const categories = React.useMemo(() => uniq(services.map((s) => s.category)), [services]);
  const groups = React.useMemo(
    () => (categoryName ? uniq(services.filter((s) => s.category === categoryName).map((s) => s.groupTitle)) : []),
    [services, categoryName],
  );
  const groupItems = React.useMemo(
    () => services.filter((s) => s.category === categoryName && s.groupTitle === groupTitle),
    [services, categoryName, groupTitle],
  );

  // Навигация по категория/подкатегория НЕ нулира избора — позволява добавяне на услуги от различни видове.
  function chooseCategory(c: string) {
    if (c === categoryName) {
      setCategoryName("");
      setGroupTitle("");
      return;
    }
    setCategoryName(c);
    const g = uniq(services.filter((s) => s.category === c).map((s) => s.groupTitle));
    setGroupTitle(g.length === 1 ? g[0] : "");
  }

  function chooseGroup(g: string) {
    setGroupTitle(g);
  }

  // Услуга, която НИКОЙ активен изпълнител не приема онлайн (напр. козметикът е
  // спрял онлайн записа) — предлага се, но само по телефон.
  const isOnlineBookable = React.useCallback(
    (s: PublicServiceOpt) =>
      performers.some(
        (p) => p.kind === s.kind && (!p.curated || p.offerings[s.id]) && resolveOffering(s, p).onlineBookable,
      ),
    [performers],
  );

  // Категория изцяло „по телефон" → chip-ът е неактивен още на първата стъпка,
  // вместо клиентът да стига до козметиката и чак там да разбира.
  const phoneOnlyCategories = React.useMemo(
    () =>
      new Set(
        categories.filter((c) => services.filter((s) => s.category === c).every((s) => !isOnlineBookable(s))),
      ),
    [categories, services, isOnlineBookable],
  );

  // Търсачка: пряк път за хора, които знаят какво искат („балаяж", „гел лак"); дума по дума и със синоними.
  const searchResults = React.useMemo(() => searchServices(services, serviceQuery), [services, serviceQuery]);

  /** Избор от търсачката: избира услугата И премества навигацията в нейната категория/вид. */
  function pickFromSearch(s: PublicServiceOpt) {
    toggleService(s);
    if (!selectedIds.includes(s.id)) {
      setCategoryName(s.category);
      setGroupTitle(s.groupTitle);
      setServiceQuery("");
    }
    setPickerOpen(false);
  }

  /** Избор от списъка на вида: след него изборът се свива в един ред. */
  function pickFromList(s: PublicServiceOpt) {
    toggleService(s);
    setPickerOpen(false);
  }

  /** „Смени“ при една услуга: махаме я и отваряме същия вид за нов избор. */
  function changeService() {
    setSelectedIds([]);
    setPickerOpen(true);
  }

  function pickDate(d: string) {
    setDate(d);
    setDateTouched(true);
    setAutoPicked(false);
  }

  // Добавя/маха услуга. Всички избрани трябва да са за един изпълнител (същия kind).
  function toggleService(s: PublicServiceOpt) {
    setSelectedIds((prev) => {
      if (prev.includes(s.id)) return prev.filter((id) => id !== s.id);
      if (hasSelection && s.kind !== activeKind) return prev; // различен тип → различен изпълнител, не се комбинира
      return [...prev, s.id];
    });
  }

  // Изпълнители за избраните услуги: за същия тип, и (ако са curated) предлагат всички избрани.
  const availablePerformers = React.useMemo(() => {
    if (!hasSelection) return [];
    return performers.filter(
      (p) => p.kind === activeKind && (!p.curated || selectedServices.every((s) => p.offerings[s.id])),
    );
  }, [hasSelection, activeKind, selectedServices, performers]);
  const performer = performers.find((p) => p.id === performerId);

  // Услуга, за която този изпълнител е спрял онлайн запис → показваме телефон вместо час.
  const offlineService = performer
    ? selectedServices.find((s) => !resolveOffering(s, performer).onlineBookable)
    : undefined;
  const isOffline = !!performer && !!offlineService;
  const contactPhone = performer?.phone?.trim() || SALON_PHONE;

  // Дали избраният слот е паралелен (в престоя на чужд час) — определя allowParallel при записа.
  const slotIsParallel = React.useMemo(
    () => slots.some((s) => s.start === slot && s.status === "parallel"),
    [slots, slot],
  );

  // Общо време = сума на собствените продължителности на избрания изпълнител (или каталожни преди избор).
  const totalDuration = selectedServices.reduce((sum, s) => sum + resolveOffering(s, performer).durationMin, 0);
  // Една пауза при няколко услуги (най-дългата), не по една след всяка (решение 4).
  const totalBuffer = combineServices(selectedServices.map((s) => resolveOffering(s, performer))).bufferMin;

  // При смяна на типа услуги: ако има само един изпълнител за този тип — избери го автоматично.
  React.useEffect(() => {
    if (!activeKind) {
      setPerformerId("");
      return;
    }
    const avail = performers.filter((p) => p.kind === activeKind);
    setPerformerId((cur) => (avail.some((p) => p.id === cur) ? cur : avail.length === 1 ? avail[0].id : ""));
  }, [activeKind]); // eslint-disable-line react-hooks/exhaustive-deps

  // Първият ден със свободен час за избраните услуги и специалист (същата сметка като графика).
  const firstFreeKey = hasSelection && performerId && !isOffline ? `${performerId}|${totalDuration}|${totalBuffer}` : "";
  React.useEffect(() => {
    if (!firstFreeKey) {
      setFirstFree(null);
      return;
    }
    let cancelled = false;
    fetchFirstFreeDay(performerId, totalDuration, totalBuffer, true)
      .then((day) => !cancelled && setFirstFree({ key: firstFreeKey, day, failed: false }))
      .catch(() => !cancelled && setFirstFree({ key: firstFreeKey, day: null, failed: true }));
    return () => {
      cancelled = true;
    };
  }, [firstFreeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const firstFreeReady = !!firstFreeKey && firstFree?.key === firstFreeKey;
  const firstFreeDay = firstFreeReady ? firstFree?.day ?? null : null;

  // Докато клиентката не е избрала ден сама, календарът отваря на първия свободен ден.
  React.useEffect(() => {
    if (dateTouched || !firstFreeDay) return;
    setDate(firstFreeDay);
    setAutoPicked(true);
  }, [firstFreeDay, dateTouched]);
  // Графикът чака първия свободен ден, за да не мигне днешният (затворен) ден.
  const waitingFirstFree = !dateTouched && (!firstFreeReady || (!!firstFreeDay && date !== firstFreeDay));

  // Зареди дневния график за избрания изпълнител и сумарната продължителност.
  React.useEffect(() => {
    if (!hasSelection || !performerId || !date || isOffline) {
      setSlots([]);
      setDayClosed(false);
      return;
    }
    if (waitingFirstFree) {
      setSlots([]);
      setDayClosed(false);
      setLoadingSlots(true);
      return;
    }
    let cancelled = false;
    setLoadingSlots(true);
    setSlot("");
    fetchPublicSlots(performerId, date, totalDuration, totalBuffer, true)
      .then((res) => {
        if (cancelled) return;
        setSlots(res.slots);
        setDayClosed(res.open === null);
      })
      .catch(() => {
        if (cancelled) return;
        setSlots([]);
        setDayClosed(false);
      })
      .finally(() => !cancelled && setLoadingSlots(false));
    return () => {
      cancelled = true;
    };
  }, [performerId, date, totalDuration, totalBuffer, isOffline, waitingFirstFree]); // eslint-disable-line react-hooks/exhaustive-deps

  // Цената по промоцията: пита сървъра при избран час. Без телефона и имейла (част 4, 5а): при «само първо
  // посещение» показва двете цени условно, а коя важи се решава при записа (иначе отговорът казва на всеки дали
  // даден телефон е бил клиент).
  const quoteKey = hasSelection && performerId && slot && !isOffline ? `${performerId}|${selectedIds.join(",")}|${slot}` : "";
  const hasPromoHere = promos.some((c) => c.resourceId === performerId && c.services.some((x) => selectedIds.includes(x.serviceItemId)));
  React.useEffect(() => {
    if (!quoteKey || (!hasPromoHere && !seenPromoId.current)) {
      setQuote(null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      quotePublicBooking({
        resourceId: performerId,
        serviceItemIds: selectedIds,
        startAt: slot,
        promoId: seenPromoId.current,
      })
        .then((q) => {
          if (cancelled || !q) return;
          if (q.outcome.state === "applied") seenPromoId.current = q.outcome.campaignId;
          setQuote({ key: quoteKey, q });
        })
        .catch(() => null);
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [quoteKey, hasPromoHere]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = quote?.key === quoteKey ? quote.q : null;

  // Защо бутонът е сив (null = всичко е попълнено).
  const reason = missingReason({ service: hasSelection, performer: !!performerId, slot: !!slot, name, phone, email, consent });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (reason) {
      setError(reason);
      return;
    }
    setSubmitting(true);
    try {
      const single = selectedServices.length === 1 ? selectedServices[0] : null;
      // priceEur се снима server-side (не от клиента). При няколко услуги подаваме
      // списъка с id-та → сървърът сумира собствените цени в оборота (иначе 0 €).
      const res = await createPublicBooking({
        resourceId: performerId,
        serviceItemId: single ? single.id : null,
        serviceItemIds: single ? undefined : selectedServices.map((s) => s.id),
        serviceName: serviceNamesLabel,
        priceLabel: single ? formatPrice(resolveOffering(single, performer)) : null,
        durationMin: totalDuration,
        bufferMin: totalBuffer,
        startAt: slot,
        clientName: name,
        clientPhone: phone,
        clientEmail: email,
        consentLate: true,
        allowParallel: slotIsParallel,
        // Сумата, която клиентката вижда в «Твоят час»: ако на сървъра е друга, часът не се записва.
        expectedTotalEur: q ? q.totalEur : undefined,
        // «Само първо посещение»: видяна е и редовната цена («иначе …»), тя също е съгласие.
        expectedAltEur: q && q.outcome.state === "applied" && q.outcome.firstVisitOnly ? q.regularTotalEur : undefined,
        promoId: seenPromoId.current,
        cameFrom: typeof window !== "undefined" ? window.location.search : null,
      });
      if (res.ok) {
        setDone({
          when: `${date}, ${slotLabel(slot)} ч.`,
          service: serviceNamesLabel,
          who: performer?.name ?? "",
          promoLine: res.quote ? promoDoneLine(res.quote.outcome, res.quote, "screen") : null,
          id: res.id,
          emailSent: res.emailSent,
        });
      } else if ("quote" in res && res.quote) {
        // Цената се смени между избора и бутона: новата цена и защо стоят преди бутона.
        setQuote({ key: quoteKey, q: res.quote });
      } else {
        setError(res.error);
      }
    } catch {
      setError(`Не успяхме да запазим часа. Опитай пак или се обади на ${SALON_PHONE_DISPLAY}.`);
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <div className="rounded-2xl border border-mint bg-mint/20 p-8 text-center">
        <CalendarCheck className="mx-auto size-10 text-primary" strokeWidth={1.5} />
        <h2 className="mt-4 font-display text-2xl font-medium">Часът е запазен!</h2>
        <p className="mt-2 text-foreground/80">
          {done.service}
          {done.who ? ` при ${done.who}` : ""} — {done.when}
        </p>
        {done.promoLine && <p className="mt-2 text-foreground/80">{done.promoLine}</p>}
        <p className="mt-4 text-sm text-muted-foreground">
          {done.emailSent
            ? `Изпратихме потвърждение на ${email}. Ако нещо се промени, откажи часа оттук най-късно 5 часа преди часа.`
            : `Не успяхме да изпратим писмо. Ако се наложи да откажеш, ползвай бутона по-долу или се обади на ${SALON_PHONE_DISPLAY.replaceAll(" ", "\u00a0")}.`}
        </p>
        <Button asChild variant="outline" className="mt-4 h-11 rounded-full px-6">
          <a href={`/otkazhi-chas/${done.id}`}>Откажи часа</a>
        </Button>
        {cortiGlow !== undefined && <CortiGlowNote offer={cortiGlow} />}
      </div>
    );
  }

  const singlePerformer = availablePerformers.length === 1;
  const noPerformer = hasSelection && availablePerformers.length === 0;
  const today = todayStr();
  const currentYear = Number(today.slice(0, 4));
  const canAddMore = services.some((s) => s.kind === activeKind && !selectedIds.includes(s.id) && isOnlineBookable(s));
  const phoneOnlyInGroup = groupItems.some((s) => !isOnlineBookable(s));
  const promoServiceIds = new Set(promos.flatMap((c) => c.services.map((x) => x.serviceItemId)));
  const queryLabel = serviceQuery.trim().length > 24 ? `${serviceQuery.trim().slice(0, 24)}…` : serviceQuery.trim();

  // Под затворен или пълен ден: бутон към най-близкия свободен ден (или защо го няма).
  const nearestDay = !firstFreeReady ? null : firstFree?.failed ? (
    <p className="mt-2 text-sm text-muted-foreground">
      Не успяхме да потърсим следващ ден. Избери от календара или се обади на {SALON_PHONE_DISPLAY}.
    </p>
  ) : !firstFreeDay ? (
    <p className="mt-2 text-sm text-muted-foreground">
      Не намерихме свободен ден в следващите 60 дни. Обади се на {SALON_PHONE_DISPLAY}.
    </p>
  ) : firstFreeDay !== date ? (
    <Button type="button" variant="outline" onClick={() => pickDate(firstFreeDay)} className="mt-2 h-11 w-full rounded-full">
      Най-близък свободен ден: {humanDay(firstFreeDay, { short: true, currentYear })}
    </Button>
  ) : null;

  // «Твоят час»: обобщението преди бутона (кадри Час-обобщение-390/1440, визия №22).
  const summaryOfferings = performer ? selectedServices.map((s) => resolveOffering(s, performer)) : [];
  const summaryPrice =
    summaryOfferings.length === 1 ? formatPrice(summaryOfferings[0]) : sumPriceLabel(summaryOfferings);
  // Промоцията в «Твоят час»: двете цени, редът под тях или защо цената е редовната (преди бутона).
  const po = q?.outcome;
  const promoApplied = po?.state === "applied" ? po : null;
  const firstOnly = !!promoApplied?.firstVisitOnly;
  const promoSvcName = po && po.state !== "none" ? (services.find((s) => s.id === po.serviceItemId)?.name ?? "") : "";
  const promoPriceLabel =
    promoApplied?.kind === "discount" && promoApplied.newEur != null
      ? summaryOfferings.length === 1
        ? formatEuro(promoApplied.newEur)
        : sumPriceLabel(
            selectedServices.map((s, i) =>
              s.id === promoApplied.serviceItemId ? { ...summaryOfferings[i], price: promoApplied.newEur!, priceMax: null, priceFrom: false } : summaryOfferings[i],
            ),
          )
      : null;
  const notes = po
    ? promoNotes(po, { today: todayStr(), regularLabel: summaryPrice, serviceName: promoSvcName, manyServices: selectedServices.length > 1 })
    : { under: [], beforeButton: null };
  const summaryEnd = slot ? slotLabel(new Date(new Date(slot).getTime() + totalDuration * 60_000).toISOString()) : "";

  return (
    <>
      <form onSubmit={handleSubmit} className="space-y-5 rounded-2xl border border-border bg-background p-4 md:p-8">
        {showPicker && (<>
        {/* Търсачка — пряк път през 70+ услуги, без да минаваш категория → вид */}
        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={serviceQuery}
              onChange={(e) => setServiceQuery(e.target.value)}
              placeholder="Напр. балаяж, боядисване"
              aria-label="Търси услуга по име"
              className="h-11 pl-10 text-base"
            />
          </div>
          {searchResults.length > 0 && (
            <div className="space-y-1.5" role="listbox" aria-label="Намерени услуги">
              {searchResults.map((s) => {
                const selected = selectedIds.includes(s.id);
                const phoneOnly = !isOnlineBookable(s);
                const disabled = phoneOnly || (hasSelection && !selected && s.kind !== activeKind);
                return (
                  <button
                    key={s.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => pickFromSearch(s)}
                    aria-label={phoneOnly ? `${s.name}, само по телефон` : undefined}
                    className={
                      "flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition-colors " +
                      (selected
                        ? "border-foreground bg-secondary"
                        : disabled
                          ? "cursor-not-allowed border-border opacity-40"
                          : "border-border hover:border-foreground/50")
                    }
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      {s.imageUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={s.imageUrl} alt={s.name} className="size-10 shrink-0 rounded-lg object-cover" />
                      )}
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{s.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {s.category} · {s.groupTitle}
                          {!phoneOnly && disabled ? " · записва се отделно от вече избраните" : ""}
                        </span>
                        {phoneOnly && (
                          <span className="block truncate text-xs text-muted-foreground">Само по телефон: {SALON_PHONE_DISPLAY}</span>
                        )}
                      </span>
                    </span>
                    <span className="whitespace-nowrap font-display text-sm font-medium text-primary">
                      {formatListPrice(s)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {serviceQuery.trim().length >= 2 && searchResults.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Няма резултат за „{queryLabel}“. Пробвай друга дума или избери категория по-долу. Не е тук? Обади се:{" "}
              {SALON_PHONE_DISPLAY}.
            </p>
          )}
        </div>

        {/* Стъпка 1 — категория */}
        <div className="space-y-2">
          <Label>Категория</Label>
          <div className="flex flex-wrap gap-1.5">
            {categories.map((c) => {
              const Icon = CATEGORY_ICON[c];
              const phoneOnly = phoneOnlyCategories.has(c);
              return (
                <button
                  key={c}
                  type="button"
                  disabled={phoneOnly}
                  onClick={() => chooseCategory(c)}
                  className={
                    phoneOnly
                      ? "inline-flex cursor-not-allowed items-center gap-1.5 rounded-full border border-border px-3.5 py-1.5 text-sm font-medium text-muted-foreground opacity-60"
                      : chipCls(categoryName === c) + " inline-flex items-center gap-1.5"
                  }
                >
                  {Icon && <Icon className="size-4" strokeWidth={1.6} />}
                  {c}
                  {phoneOnly && <span className="text-xs font-normal">· по телефон</span>}
                </button>
              );
            })}
          </div>
          {phoneOnlyCategories.size > 0 && (
            <p className="text-sm text-muted-foreground">
              {[...phoneOnlyCategories].join(", ")} се записва по телефона:{" "}
              <a href={`tel:${SALON_PHONE.replace(/\s/g, "")}`} className="font-medium text-foreground underline underline-offset-2">
                {SALON_PHONE}
              </a>
            </p>
          )}
        </div>

        {/* Стъпка 2 — подкатегория (само ако има повече от една) */}
        {categoryName && groups.length > 1 && (
          <div className="space-y-2">
            <Label>Вид</Label>
            <div className="flex flex-wrap gap-1.5">
              {groups.map((g) => (
                <button key={g} type="button" onClick={() => chooseGroup(g)} className={chipCls(groupTitle === g)}>
                  {g}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Стъпка 3 — услуга (може повече от една при същия изпълнител) */}
        {groupTitle && (
          <div className="space-y-2">
            <Label>
              Услуга <span className="font-normal text-muted-foreground">· може и няколко</span>
            </Label>
            <div className="space-y-1.5">
              {groupItems.map((s) => {
                const selected = selectedIds.includes(s.id);
                const phoneOnly = !isOnlineBookable(s);
                const disabled = (phoneOnly && !selected) || (hasSelection && !selected && s.kind !== activeKind);
                return (
                  <button
                    key={s.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => pickFromList(s)}
                    aria-label={phoneOnly ? `${s.name}, само по телефон` : undefined}
                    className={
                      "flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition-colors " +
                      (selected
                        ? "border-foreground bg-secondary"
                        : disabled
                          ? "cursor-not-allowed border-border opacity-40"
                          : "border-border hover:border-foreground/50")
                    }
                  >
                    <span className="flex items-center gap-2.5">
                      <span
                        className={
                          "grid size-5 shrink-0 place-items-center rounded-md border " +
                          (selected ? "border-foreground bg-foreground text-background" : "border-input")
                        }
                      >
                        {selected && <Check className="size-3.5" strokeWidth={2.5} />}
                      </span>
                      {s.imageUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={s.imageUrl} alt={s.name} className="size-10 shrink-0 rounded-lg object-cover" />
                      )}
                      <span className="min-w-0">
                        <span className="block font-medium leading-tight">{s.name}</span>
                        {phoneOnly && <span className="block text-xs text-muted-foreground">Само по телефон</span>}
                        {!phoneOnly && promoServiceIds.has(s.id) && (
                          <span className="mt-1 inline-block rounded bg-primary/10 px-1.5 py-px text-xs font-medium text-primary">Промоция</span>
                        )}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
                      {s.durationMin > 0 && `${s.durationMin} мин · `}{formatListPrice(s)}
                    </span>
                  </button>
                );
              })}
            </div>
            {phoneOnlyInGroup && (
              <p className="text-sm text-muted-foreground">
                Сивите услуги се записват по телефона:{" "}
                <a href={`tel:${SALON_PHONE}`} className="font-medium text-foreground underline underline-offset-2">
                  {SALON_PHONE_DISPLAY}
                </a>
                .
              </p>
            )}
          </div>
        )}
        </>)}

        {/* Избраното, свито в един ред: услуга · цена · време, или сборът при няколко */}
        {hasSelection && (
          <div className="rounded-lg border border-border bg-secondary/40 p-3">
            <div className="flex items-start justify-between gap-3">
              <p className="min-w-0 pt-0.5 text-sm leading-snug">
                {selectedServices.length === 1 ? (
                  <>
                    <span className="font-medium">{selectedServices[0].name}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {" "}· {formatPrice(resolveOffering(selectedServices[0], performer))} ·{"\u00a0"}{formatDurationShort(totalDuration)}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="font-medium">{selectedServices.length} услуги</span>
                    <span className="text-muted-foreground tabular-nums">
                      {" "}· {sumPriceLabel(selectedServices.map((s) => resolveOffering(s, performer)))} ·{"\u00a0"}
                      {formatDurationShort(totalDuration)}
                    </span>
                  </>
                )}
              </p>
              {selectedServices.length === 1 ? (
                <button
                  type="button"
                  onClick={changeService}
                  aria-label="Смени услугата"
                  className="-my-2.5 inline-flex min-h-11 shrink-0 items-center px-2 text-sm font-medium text-primary underline underline-offset-2"
                >
                  Смени
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setPickerOpen((o) => !o)}
                  aria-label="Промени избраните услуги"
                  aria-expanded={pickerOpen}
                  className="-my-2.5 inline-flex min-h-11 shrink-0 items-center px-2 text-sm font-medium text-primary underline underline-offset-2"
                >
                  Промени
                </button>
              )}
            </div>
            {selectedServices.length > 1 && (
            <ul className="mt-2 space-y-1.5">
              {selectedServices.map((s) => (
                <li key={s.id} className="flex items-center gap-2 text-sm">
                  <button
                    type="button"
                    onClick={() => toggleService(s)}
                    aria-label={`Премахни ${s.name}`}
                    className="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-background hover:text-destructive"
                  >
                    <X className="size-3.5" />
                  </button>
                  <span className="flex-1 leading-tight">{s.name}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{formatPrice(resolveOffering(s, performer))}</span>
                </li>
              ))}
            </ul>
            )}
            {canAddMore && !pickerOpen && (
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="-mb-1 inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-2"
              >
                Добави още услуга
              </button>
            )}
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              {selectedServices.some((s) => priceVaries(resolveOffering(s, performer)))
                ? "Цените са ориентировъчни. Крайната сума зависи от обема на работата и използваните продукти и се уточнява на място."
                : "Цените са ориентировъчни и може да варират според обема на работата и използваните продукти."}
            </p>
          </div>
        )}

        {noPerformer && (
          <p className="rounded-lg border border-border bg-secondary/50 p-3 text-sm text-muted-foreground">
            Никой специалист не прави всички избрани услуги в един час. Остави една или се обади на {SALON_PHONE_DISPLAY}.
          </p>
        )}

        {hasSelection && availablePerformers.length > 0 && (
          <div className="space-y-2">
            <Label>{singlePerformer ? "Специалист" : "Избери специалист"}</Label>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {availablePerformers.map((p) => {
                const selected = performerId === p.id;
                return (
                  <div
                    key={p.id}
                    role={singlePerformer ? undefined : "button"}
                    tabIndex={singlePerformer ? undefined : 0}
                    onClick={singlePerformer ? undefined : () => setPerformerId(p.id)}
                    onKeyDown={
                      singlePerformer
                        ? undefined
                        : (e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setPerformerId(p.id);
                            }
                          }
                    }
                    className={
                      "flex gap-3 rounded-xl border p-3 text-left transition-colors " +
                      (singlePerformer ? "border-border" : "cursor-pointer ") +
                      (selected && !singlePerformer ? "border-foreground bg-secondary" : !singlePerformer ? "border-border hover:border-foreground/50" : "")
                    }
                  >
                    <PerformerAvatar image={p.image} />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium leading-tight">{p.name ?? TENANT_ROLE[p.kind] ?? p.kind}</p>
                      {p.tenant ? (
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {TENANT_LINE}
                          {p.name && TENANT_ROLE_SHORT[p.kind] ? ` · ${TENANT_ROLE_SHORT[p.kind]}` : ""}
                        </p>
                      ) : (
                        p.bio && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{p.bio}</p>
                      )}
                      {(() => {
                        const c = promos.find((x) => x.resourceId === p.id && x.services.some((y) => selectedIds.includes(y.serviceItemId)));
                        const cs = c?.services.find((y) => selectedIds.includes(y.serviceItemId));
                        if (!c || !cs) return null;
                        return (
                          <div className="mt-1.5">
                            {c.kind === "discount" && cs.prevEur != null && cs.newEur != null && selectedIds.length === 1 && (
                              <p className="flex items-baseline gap-2 tabular-nums">
                                <s className="text-base text-muted-foreground">{formatEuro(cs.prevEur)}</s>
                                <span className="text-xl font-semibold text-primary">{formatEuro(cs.newEur)}</span>
                                <span className="sr-only">Предишна цена {formatEuro(cs.prevEur)}, нова цена {formatEuro(cs.newEur)}.</span>
                              </p>
                            )}
                            <p className="mt-1 font-serif text-[15px] italic leading-snug text-muted-foreground">
                              Промоция до {longDay(c.endsOn, todayStr())}.
                              {c.kind === "gift" && c.gift && <span className="block">Подарък в същия час: {c.gift}.</span>}
                              {c.firstVisitOnly && <span className="block">Само за първо посещение {c.who}.</span>}
                            </p>
                          </div>
                        );
                      })()}
                      {p.portfolio.length > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setLightbox(p);
                          }}
                          className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                        >
                          <Images className="size-3.5" /> Виж работа ({p.portfolio.length})
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {isOffline ? (
          <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-5 text-center">
            <Phone className="mx-auto size-7 text-primary" />
            <p className="font-display text-lg font-medium leading-snug">
              {performer?.name ?? "Специалистът"} приема часове за „{offlineService?.name}“ по телефона
            </p>
            <p className="text-sm text-muted-foreground">
              Тази услуга не се записва онлайн при този специалист. Обади се, за да запазиш час.
            </p>
            <Button asChild size="lg" className="h-12 w-full rounded-full bg-foreground text-background hover:bg-primary">
              <a href={`tel:${contactPhone.replace(/\s/g, "")}`}>
                <Phone className="size-4" /> {performer?.name ? `Обади се на ${firstName(performer.name)}` : "Обади се за час"}
              </a>
            </Button>
          </div>
        ) : noPerformer ? null : (
        <div className="space-y-2">
          {startPromo && startSvc && selectedIds.includes(startSvc.id) && performerId === startPromo.resourceId && (
            <p className="text-sm">
              Избрана е промоцията: {startSvc.name} {startPromo.who}.
            </p>
          )}
          <Label>Дата</Label>
          <BookingCalendar value={date} onChange={pickDate} disabledDates={closedDates} hidePast />
          {autoPicked && hasSelection && performerId && (
            <p className="text-sm text-muted-foreground">Избрахме най-близкия свободен ден.</p>
          )}
        </div>
        )}

        {!isOffline && (<>
        {!noPerformer && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label>{hasSelection && performerId && date ? `Час за ${humanDay(date, { short: true, currentYear })}` : "Час"}</Label>
            {performerId && !loadingSlots && !dayClosed && slots.length > 0 && (
              <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                <span className="flex items-center gap-1">
                  <span className="size-2.5 rounded-full border border-foreground/40 bg-background" /> свободно
                </span>
                <span className="flex items-center gap-1">
                  <span className="size-2.5 rounded-full bg-secondary" /> заето
                </span>
                {slots.some((s) => s.status === "parallel") && (
                  <span className="flex items-center gap-1">
                    <span className="size-2.5 rounded-full border border-dashed border-primary/60 bg-primary/10" /> паралел
                  </span>
                )}
              </div>
            )}
          </div>

          {!hasSelection ? (
            <p className="text-sm text-muted-foreground">Първо избери услуга.</p>
          ) : !performerId ? (
            <p className="text-sm text-muted-foreground">Избери специалист, за да видиш графика.</p>
          ) : loadingSlots ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Зареждам графика…
            </p>
          ) : dayClosed ? (
            <div>
              <p className="rounded-lg border border-border bg-secondary/50 p-3 text-sm text-muted-foreground">
                {capitalize(onHumanDay(date, currentYear))}, салонът е затворен.
              </p>
              {nearestDay}
            </div>
          ) : slots.length === 0 ? (
            <div>
              <p className="text-sm text-muted-foreground">Няма свободни часове {onHumanDay(date, currentYear)}.</p>
              {nearestDay}
            </div>
          ) : (
            <>
              {slots.every((s) => s.status !== "free" && s.status !== "parallel") && (
                <div className="mb-2">
                  <p className="rounded-lg border border-border bg-secondary/50 p-3 text-sm text-muted-foreground">
                    {date === today ? "Днес няма повече свободни часове." : `Няма свободни часове ${onHumanDay(date, currentYear)}.`}
                  </p>
                  {nearestDay}
                </div>
              )}
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                {slots.map((s) => {
                  const selected = slot === s.start;
                  if (s.status === "free") {
                    return (
                      <button
                        key={s.start}
                        type="button"
                        onClick={() => setSlot(s.start)}
                        className={
                          "rounded-md border py-2 text-sm tabular-nums transition-colors " +
                          (selected ? "border-foreground bg-foreground text-background" : "border-border hover:border-foreground/50")
                        }
                      >
                        {slotLabel(s.start)}
                      </button>
                    );
                  }
                  if (s.status === "parallel") {
                    return (
                      <button
                        key={s.start}
                        type="button"
                        onClick={() => setSlot(s.start)}
                        title="Паралелен час — по време на престой на друг клиент"
                        className={
                          "flex flex-col items-center rounded-md border border-dashed py-1.5 text-sm tabular-nums transition-colors " +
                          (selected
                            ? "border-foreground bg-foreground text-background"
                            : "border-primary/60 bg-primary/5 hover:border-primary")
                        }
                      >
                        <span>{slotLabel(s.start)}</span>
                        <span className={"text-[9px] leading-none " + (selected ? "text-background/70" : "text-primary/80")}>
                          · паралел
                        </span>
                      </button>
                    );
                  }
                  return (
                    <span
                      key={s.start}
                      aria-disabled
                      title={s.status === "busy" ? "Заето" : "Минало"}
                      className={
                        "cursor-not-allowed rounded-md py-2 text-center text-sm tabular-nums " +
                        (s.status === "busy"
                          ? "bg-secondary text-muted-foreground line-through"
                          : "bg-muted/30 text-muted-foreground/55")
                      }
                    >
                      {slotLabel(s.start)}
                    </span>
                  );
                })}
              </div>
            </>
          )}
        </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="bf-name">Име</Label>
            <Input id="bf-name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} className="h-12 md:text-base" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="bf-phone">Телефон</Label>
            <Input id="bf-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required minLength={5} className="h-12 md:text-base" />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="bf-email">Имейл</Label>
          <Input id="bf-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="h-12 md:text-base" />
        </div>

        <div className="space-y-3 md:space-y-4">
        {hasSelection && performer && slot && !isOffline && (
          <section aria-labelledby="bf-summary" className="rounded-2xl border border-border bg-secondary/40 p-3 md:p-5">
            <h3 id="bf-summary" className="font-sans text-lg font-semibold tracking-normal md:text-xl">Твоят час</h3>
            <dl className="mt-2 grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm leading-5 [&_dt]:text-[13px] md:[&_dt]:text-base md:grid-cols-[120px_minmax(0,1fr)] md:gap-x-3 md:gap-y-1.5 md:text-base md:leading-snug">
              <dt className="text-muted-foreground">Услуга</dt>
              <dd>
                {selectedServices.map((s) => (
                  <span key={s.id} className="block">{s.name}</span>
                ))}
              </dd>
              <dt className="text-muted-foreground">Специалист</dt>
              <dd>{performer.name ? firstName(performer.name) : TENANT_ROLE[performer.kind] ?? performer.kind}</dd>
              <dt className="text-muted-foreground">Кога</dt>
              <dd>{humanDay(date, { currentYear })}, {slotLabel(slot)}</dd>
              <dt className="text-muted-foreground">Времетраене</dt>
              <dd>{formatDurationShort(totalDuration)}, до {summaryEnd}</dd>
              <dt className="text-muted-foreground">{selectedServices.length > 1 ? "Общо" : "Цена"}</dt>
              <dd>
                {promoPriceLabel && firstOnly ? (
                  <>
                    <span className="text-[17px] font-semibold text-primary md:text-base">{promoPriceLabel}</span> при първо
                    посещение при специалиста, иначе {summaryPrice}
                    {notes.under.map((n) => (
                      <span key={n} className="mt-0.5 block text-[13px] text-muted-foreground md:text-sm">
                        {n}
                      </span>
                    ))}
                  </>
                ) : promoPriceLabel ? (
                  <>
                    <s className="mr-2 text-muted-foreground">{summaryPrice}</s>
                    <span className="text-[17px] font-semibold text-primary md:text-base">{promoPriceLabel}</span>
                    {notes.under.map((n) => (
                      <span key={n} className="mt-0.5 block text-[13px] text-muted-foreground md:text-sm">
                        {n}
                      </span>
                    ))}
                  </>
                ) : (
                  <span className="text-[17px] font-semibold text-primary md:text-base">{summaryPrice}</span>
                )}
                {summaryOfferings.some((o) => priceVaries(o)) && (
                  <span className="mt-0.5 block text-[13px] text-muted-foreground md:text-sm">
                    Цената е ориентировъчна: точната се уточнява в салона.
                  </span>
                )}
              </dd>
              {promoApplied?.kind === "gift" && promoApplied.gift && (
                <>
                  <dt className="text-muted-foreground">Подарък</dt>
                  <dd>
                    {promoApplied.gift}
                    <span className="mt-0.5 block text-[13px] text-muted-foreground md:text-sm">
                      {firstOnly ? "Получаваш го в същия час, при първо посещение при специалиста." : "Получаваш го в същия час."}
                    </span>
                  </dd>
                </>
              )}
              <dt className="text-muted-foreground">Адрес</dt>
              <dd>
                <a href={siteConfig.address.mapsUrl} target="_blank" rel="noopener noreferrer" className="underline-offset-4 md:underline">
                  {siteConfig.address.full.replace(/ ул\..*$/, "")}{" "}
                  <span className="underline">{siteConfig.address.full.replace(/^.*?(ул\..*)$/, "$1").replace(/ /g, "\u00a0")}</span>
                </a>
              </dd>
            </dl>
            <div className="mt-3 border-t border-border pt-3">
              <p className="font-serif text-lg italic text-primary md:text-xl">Плащаш в салона, без депозит.</p>
              <p className="mt-1 text-[13px] leading-normal text-muted-foreground md:text-sm md:leading-5">
                Потвърждението идва на имейла ти.
                <br />
                Отказ: до 5 часа преди часа, от линка в имейла или по телефона. После може да начислим 50% от цената при следващото ти посещение.
              </p>
            </div>
          </section>
        )}

        <label className="flex items-start gap-2.5 rounded-2xl border border-border bg-secondary/20 p-3.5 text-sm leading-[19px] md:gap-3 md:p-4 md:text-[13px] md:leading-5">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-px size-[18px] shrink-0 accent-primary" />
          <span className="text-foreground/80">
            Приемам{" "}
            <a
              href="/obshti-usloviya"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline underline-offset-2"
            >
              Общите условия
            </a>
            : отказ или преместване най-късно 5 часа преди часа, онлайн от линка в имейла или по телефон. {cancellationPolicy.lateFee} Съгласявам се данните ми (име, телефон, имейл) да бъдат обработени за запазване на часа съгласно{" "}
            <a
              href="/politika-za-poveritelnost"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline underline-offset-2"
            >
              Политиката за поверителност
            </a>
            .
          </span>
        </label>

        {notes.beforeButton && hasSelection && performer && slot && !isOffline && (
          <p id="bf-promo" aria-live="polite" className="text-[15px] leading-snug md:text-sm">
            {notes.beforeButton}
          </p>
        )}
        {error && (
          <p role="alert" aria-live="assertive" className="text-sm text-destructive">
            {error}
          </p>
        )}

        {reason && !error && (
          <p id="bf-reason" aria-live="polite" className="text-[15px] md:text-sm">
            {reason}
          </p>
        )}
        <Button
          type="submit"
          size="lg"
          disabled={submitting || !!reason}
          aria-describedby={reason ? "bf-reason" : undefined}
          className="h-[50px] w-full rounded-full bg-foreground text-base text-background hover:bg-primary disabled:bg-foreground/20 disabled:opacity-100"
        >
          {submitting ? (
            <>
              <Loader2 className="size-4 animate-spin" /> Записване…
            </>
          ) : (
            "Запази час"
          )}
        </Button>
        </div>
        </>)}
      </form>

      <Dialog open={!!lightbox} onOpenChange={(o) => !o && setLightbox(null)}>
        <DialogContent className="max-w-3xl" description="Галерия със снимки от работата на избрания специалист.">
          <DialogHeader>
            <DialogTitle>{lightbox?.name ? `Работа на ${lightbox.name}` : "Работа на специалиста"}</DialogTitle>
          </DialogHeader>
          <div className="grid max-h-[70vh] grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
            {lightbox?.portfolio.map((img, idx) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={idx}
                src={img.src}
                alt={img.alt}
                loading="lazy"
                className="aspect-square w-full rounded-lg object-cover"
              />
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
