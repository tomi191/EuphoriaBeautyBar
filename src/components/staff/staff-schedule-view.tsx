"use client";

import * as React from "react";
import Link from "next/link";
import { CalendarX2, Loader2, MessageCircle, Pencil, Phone, Plus, TrendingUp, Users } from "lucide-react";
import { fetchMyScheduleWindow } from "@/lib/actions/staff-bookings";
import { addDaysStr, dayMeta, type ScheduleDayPayload, type ScheduleTimelineItem } from "@/lib/staff/schedule-days";
import type { PopalniRow } from "@/lib/admin/popalni";
import { PopalniCard } from "@/components/popalni-card";
import { InstallBanner } from "@/components/staff/install-banner";
import { StaffCancelButton } from "@/components/staff/cancel-booking-button";
import { BookingStatusActions } from "@/components/staff/booking-status-actions";
import { BookingEditSheet, type EditServiceOpt } from "@/components/staff/booking-edit-sheet";
import { ClientFileTrigger } from "@/components/staff/client-file-sheet";
import { ScheduleSearch, type UpcomingBooking } from "@/components/staff/schedule-search";
import { BiometricPrompt } from "@/components/staff/biometric-prompt";
import { ScheduleDateJump } from "@/components/staff/schedule-date-jump";
import { WorkPhotoSheet, type PhotoServiceOpt } from "@/components/staff/work-photo-sheet";

const TZ = "Europe/Sofia";
const timeFmt = new Intl.DateTimeFormat("bg-BG", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });

const STATUS: Record<string, { label: string; cls: string; block: string }> = {
  confirmed: { label: "Потвърден", cls: "bg-mint/40 text-foreground", block: "bg-mint/25 border-mint/50" },
  arrived: { label: "Пристигна", cls: "bg-primary/20 text-foreground", block: "bg-primary/15 border-primary/40" },
  completed: { label: "Завършен", cls: "bg-secondary text-muted-foreground", block: "bg-secondary border-border" },
  pending: { label: "Чакащ", cls: "bg-secondary text-muted-foreground", block: "bg-secondary border-border" },
};

function durationLabel(min: number) {
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} ч ${m} мин` : `${h} ч`;
}

// Изчиства телефона за tel:/viber: линкове — оставя само водещ + и цифри.
function dialNumber(phone: string) {
  const trimmed = phone.trim();
  const plus = trimmed.startsWith("+") ? "+" : "";
  return plus + trimmed.replace(/\D/g, "");
}

function itemStartMs(it: ScheduleTimelineItem) {
  return it.kind === "booking" ? it.b.startAtMs : it.startMs;
}

export function StaffScheduleView({
  initialDate,
  todayKey,
  todayEndMs,
  initialNowMs,
  initialDays,
  upcoming,
  editServices,
  photoServices,
  popalniRows,
}: {
  initialDate: string;
  todayKey: string;
  todayEndMs: number;
  initialNowMs: number;
  initialDays: Record<string, ScheduleDayPayload>;
  upcoming: UpcomingBooking[];
  editServices: EditServiceOpt[];
  photoServices: PhotoServiceOpt[];
  popalniRows: PopalniRow[];
}) {
  const [selectedKey, setSelectedKey] = React.useState(initialDate);
  const [windowStart, setWindowStart] = React.useState(initialDate);
  const [daysByKey, setDaysByKey] = React.useState<Record<string, ScheduleDayPayload>>(initialDays);
  const [loadingKey, setLoadingKey] = React.useState<string | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const reqIdRef = React.useRef(0);
  const daysRef = React.useRef(daysByKey);
  daysRef.current = daysByKey;

  // При router.refresh() (след редакция/отказ/статус/снимка) заменяме кеша със свежата сървърна снимка,
  // за да не останат стари данни в съседните дни при преместен час.
  React.useEffect(() => {
    setDaysByKey(initialDays);
    setLoadError(null);
    setLoadingKey(null);
  }, [initialDays]);

  React.useEffect(() => {
    setSelectedKey(initialDate);
    setWindowStart(initialDate);
  }, [initialDate]);

  const pillKeys = React.useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDaysStr(windowStart, i)),
    [windowStart],
  );

  const loadWindow = React.useCallback(async (startKey: string, targetKey: string, silent: boolean) => {
    const reqId = ++reqIdRef.current;
    if (!silent) {
      setLoadingKey(targetKey);
      setLoadError(null);
    }
    try {
      const fresh = await fetchMyScheduleWindow(startKey);
      if (reqId !== reqIdRef.current) return;
      setDaysByKey((prev) => ({ ...prev, ...fresh }));
      setLoadError(null);
    } catch {
      if (reqId !== reqIdRef.current) return;
      if (!silent) setLoadError("Не успях да заредя графика. Провери връзката и опитай пак.");
    } finally {
      if (reqId === reqIdRef.current && !silent) setLoadingKey(null);
    }
  }, []);

  const selectDate = React.useCallback(
    (nextKey: string) => {
      setSelectedKey(nextKey);
      setLoadError(null);

      // Синхронизирай URL без пълно презареждане на страницата (за да работи router.refresh и reload).
      if (typeof window !== "undefined") {
        const nextUrl = nextKey === todayKey ? "/staff" : `/staff?date=${nextKey}`;
        if (window.location.pathname + window.location.search !== nextUrl) {
          window.history.replaceState(null, "", nextUrl);
        }
      }

      const inCurrentStrip = pillKeys.includes(nextKey);
      const nextStripStart = inCurrentStrip ? windowStart : nextKey;
      if (!inCurrentStrip) setWindowStart(nextKey);

      const cache = daysRef.current;
      const hasTarget = !!cache[nextKey];
      const nextStripKeys = Array.from({ length: 7 }, (_, i) => addDaysStr(nextStripStart, i));
      const missingInStrip = nextStripKeys.some((k) => !cache[k]);

      if (!hasTarget) {
        void loadWindow(nextStripStart, nextKey, false);
      } else {
        setLoadingKey(null);
        if (missingInStrip) {
          // Избраният ден е наличен мигновено (0 ms); останалите дни в новата лента се дозареждат тихо.
          void loadWindow(nextStripStart, nextKey, true);
        }
      }
    },
    [loadWindow, pillKeys, todayKey, windowStart],
  );

  const day = daysByKey[selectedKey];
  const headerMeta = React.useMemo(
    () => (day ? { longLabel: day.longLabel } : dayMeta(selectedKey)),
    [day, selectedKey],
  );

  const pills = React.useMemo(
    () =>
      pillKeys.map((key) => {
        const cached = daysByKey[key];
        if (cached) return { key, day: cached.dayShort, num: cached.dayNum };
        const m = dayMeta(key);
        return { key, day: m.dayShort, num: m.dayNum };
      }),
    [pillKeys, daysByKey],
  );

  const isToday = selectedKey === todayKey;
  const items = day?.items ?? [];
  const nowIndex = isToday ? items.findIndex((it) => itemStartMs(it) > initialNowMs) : -1;
  const nowPos = isToday ? (nowIndex === -1 ? items.length : nowIndex) : -1;
  const nowLabel = timeFmt.format(new Date(initialNowMs));
  const isLoading = loadingKey === selectedKey && !day;

  return (
    <>
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground capitalize">{headerMeta.longLabel}</p>
          <h1 className="mt-1 font-display text-2xl font-medium">Твоят ден</h1>
        </div>
        <div className="flex items-center gap-1.5">
          <Link
            href="/staff/clients"
            aria-label="Клиенти"
            title="Клиенти"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-background px-3 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
          >
            <Users className="size-4" strokeWidth={1.8} /> Клиенти
          </Link>
          <Link
            href="/staff/profile"
            aria-label="Оборот"
            title="Оборот"
            className="grid size-9 place-items-center rounded-full border border-border bg-background text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
          >
            <TrendingUp className="size-4" strokeWidth={1.8} />
          </Link>
        </div>
      </div>

      <PopalniCard rows={popalniRows} variant="staff" />

      <BiometricPrompt />

      <ScheduleSearch upcoming={upcoming} onSelectDate={selectDate}>
        <ScheduleDateJump selected={selectedKey} todayKey={todayKey} onSelectDate={selectDate}>
          {pills.map((p) => {
            const active = p.key === selectedKey;
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => selectDate(p.key)}
                aria-pressed={active}
                className={
                  "flex w-12 shrink-0 flex-col items-center rounded-2xl border py-2 transition-colors active:scale-95 " +
                  (active ? "border-foreground bg-foreground text-background" : "border-border bg-background hover:border-foreground/40")
                }
              >
                <span className={"text-[11px] font-medium " + (active ? "text-background/70" : "text-muted-foreground")}>{p.day}</span>
                <span className="mt-0.5 text-lg font-bold tabular-nums">{p.num}</span>
              </button>
            );
          })}
        </ScheduleDateJump>

        <InstallBanner />

        {isLoading ? (
          <div className="space-y-3" aria-busy="true" aria-label="Зареждане на графика">
            <div className="flex items-center justify-center gap-2 py-2 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Зареждам графика…
            </div>
            <div className="relative animate-pulse pl-[52px]">
              <div className="absolute bottom-2 left-[44px] top-1 w-px bg-secondary" />
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="relative mb-3">
                  <span className="absolute -left-[52px] top-0 h-3.5 w-11 rounded-full bg-secondary" />
                  <span className="absolute -left-[10px] top-1.5 size-2.5 rounded-full bg-cream" />
                  <div className="rounded-2xl border border-border bg-cream/60 p-3.5">
                    <div className="h-4 w-2/3 rounded-full bg-secondary" />
                    <div className="mt-2 h-3 w-1/2 rounded-full bg-secondary/80" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : loadError && !day ? (
          <div className="rounded-2xl border border-destructive/40 bg-destructive/5 p-6 text-center">
            <p className="text-sm text-destructive">{loadError}</p>
            <button
              type="button"
              onClick={() => void loadWindow(windowStart, selectedKey, false)}
              className="mt-3 inline-flex h-9 items-center rounded-full border border-border bg-background px-4 text-xs font-medium text-foreground hover:border-foreground/40"
            >
              Опитай пак
            </button>
          </div>
        ) : !day || day.bookingCount === 0 ? (
          <div className="rounded-2xl border border-border bg-background p-8 text-center text-muted-foreground">
            <CalendarX2 className="mx-auto size-8" strokeWidth={1.5} />
            <p className="mt-3 text-sm">Няма записани часове за този ден.</p>
          </div>
        ) : (
          <div className="relative pl-[52px]">
            <div className="absolute bottom-2 left-[44px] top-1 w-px bg-border" />
            {items.map((item, idx) => {
              // „Сега" линия на хронологичното ѝ място (само днес).
              const nowLine =
                isToday && idx === nowPos ? (
                  <div key="now" className="relative mb-3 flex items-center" aria-label="Сега">
                    <span className="absolute -left-[52px] w-11 text-right text-[10px] font-bold tabular-nums text-destructive">
                      {nowLabel}
                    </span>
                    <span className="absolute -left-[12px] size-3 rounded-full border-2 border-background bg-destructive" />
                    <div className="h-px flex-1 bg-destructive/60" />
                  </div>
                ) : null;

              if (item.kind === "gap") {
                return (
                  <React.Fragment key={`gap-${item.startMs}`}>
                    {nowLine}
                    <div className="relative mb-3">
                      <span className="absolute -left-[52px] top-0 w-11 text-right text-xs tabular-nums text-muted-foreground">
                        {item.startLabel}
                      </span>
                      <span className="absolute -left-[9px] top-1.5 size-2 rounded-full border-2 border-background bg-border" />
                      <div className="rounded-xl border border-dashed border-border/80 px-3.5 py-2 text-xs text-muted-foreground">
                        Свободно · {item.startLabel} – {item.endLabel} ({durationLabel(item.mins)})
                      </div>
                    </div>
                  </React.Fragment>
                );
              }

              if (item.kind === "parallel") {
                return (
                  <React.Fragment key={`par-${item.startMs}`}>
                    {nowLine}
                    <div className="relative mb-3">
                      <span className="absolute -left-[52px] top-0 w-11 text-right text-xs tabular-nums text-primary/80">
                        {item.startLabel}
                      </span>
                      <span className="absolute -left-[9px] top-1.5 size-2 rounded-full border-2 border-background bg-primary/70" />
                      <Link
                        href={`/staff/new?date=${item.startKey}`}
                        className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-primary/60 bg-primary/5 px-3.5 py-2 text-xs text-primary transition-colors hover:bg-primary/10"
                      >
                        <span>
                          Свободно (престой) · паралелен час · {item.startLabel} – {item.endLabel} ({durationLabel(item.mins)})
                        </span>
                        <Plus className="size-3.5 shrink-0" strokeWidth={2.4} />
                      </Link>
                    </div>
                  </React.Fragment>
                );
              }

              const b = item.b;
              const client = b.client;
              const st = STATUS[b.status] ?? STATUS.pending;
              return (
                <React.Fragment key={b.id}>
                  {nowLine}
                  <div className="relative mb-3">
                    <span className="absolute -left-[52px] top-0 w-11 text-right text-xs font-bold tabular-nums text-muted-foreground">
                      {b.startLabel}
                    </span>
                    <span className="absolute -left-[10px] top-1.5 size-2.5 rounded-full border-2 border-background bg-primary" />
                    <div className={"rounded-2xl border p-3.5 " + st.block}>
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-semibold leading-tight">{b.serviceName}</p>
                        <span className="flex shrink-0 items-center gap-1">
                          {b.allowParallel && (
                            <span className="rounded-full border border-dashed border-primary/60 bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                              паралелен
                            </span>
                          )}
                          <span className={"rounded-full px-2 py-0.5 text-[10px] font-medium " + st.cls}>{st.label}</span>
                        </span>
                      </div>
                      {client && (
                        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-muted-foreground">
                          <ClientFileTrigger
                            clientId={client.id}
                            name={client.name}
                            className="font-medium text-foreground underline decoration-border decoration-dotted underline-offset-[3px] transition-colors hover:decoration-foreground/60"
                          />
                          {client.phone && <span>· {client.phone}</span>}
                          {client.phone && (
                            <span className="inline-flex items-center gap-1">
                              <a
                                href={`tel:${dialNumber(client.phone)}`}
                                aria-label={`Обади се на ${client.name}`}
                                title="Обади се"
                                className="inline-flex size-9 items-center justify-center rounded-full bg-primary/15 text-primary transition-colors hover:bg-primary hover:text-background"
                              >
                                <Phone className="size-3.5" strokeWidth={2.2} />
                              </a>
                              <a
                                href={`viber://chat?number=${dialNumber(client.phone)}`}
                                aria-label={`Пиши във Viber на ${client.name}`}
                                title="Viber"
                                className="inline-flex size-9 items-center justify-center rounded-full bg-primary/15 text-primary transition-colors hover:bg-primary hover:text-background"
                              >
                                <MessageCircle className="size-3.5" strokeWidth={2.2} />
                              </a>
                            </span>
                          )}
                        </div>
                      )}
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-primary">
                          {b.startLabel} – {b.endLabel} · {durationLabel(b.durationMin)}
                        </p>
                        <div className="flex shrink-0 items-center gap-1">
                          {(b.status === "confirmed" || b.status === "pending" || b.status === "arrived") && (
                            <BookingEditSheet
                              services={editServices}
                              booking={{
                                id: b.id,
                                serviceItemId: b.serviceItemId,
                                serviceName: b.serviceName,
                                clientName: client?.name ?? "",
                                clientPhone: client?.phone ?? "",
                                dateStr: b.dateStr,
                                timeStr: b.startLabel,
                                durationMin: b.durationMin,
                                activeMin: b.activeMin,
                                processingMin: b.processingMin,
                                notes: b.notes ?? "",
                              }}
                              trigger={
                                <button
                                  type="button"
                                  aria-label="Редактирай часа"
                                  title="Редактирай"
                                  className="grid size-9 place-items-center rounded-full bg-background/70 text-muted-foreground transition-colors hover:bg-foreground hover:text-background"
                                >
                                  <Pencil className="size-3.5" strokeWidth={2} />
                                </button>
                              }
                            />
                          )}
                          {(b.status === "confirmed" || b.status === "pending") && <StaffCancelButton id={b.id} />}
                        </div>
                      </div>
                      {b.startAtMs < todayEndMs && (b.status === "confirmed" || b.status === "arrived") && (
                        <BookingStatusActions id={b.id} status={b.status} />
                      )}
                      {b.notes && <p className="mt-1 text-xs text-muted-foreground">{b.notes}</p>}
                      {b.status === "completed" && (
                        <WorkPhotoSheet
                          services={photoServices}
                          booking={{ id: b.id, serviceItemId: b.serviceItemId, timeLabel: b.startLabel }}
                          label={b.hasPhoto ? "Добави още една снимка" : "Добави снимка от работата"}
                          className="mt-3 inline-flex h-12 w-full items-center justify-center gap-2.5 rounded-3xl border border-border bg-background text-sm font-medium text-foreground transition-colors hover:border-foreground/40"
                        />
                      )}
                      <p className="mt-1.5 text-[11px] text-muted-foreground/80">
                        Записан {b.sourceLabel} · {b.createdAtLabel}
                      </p>
                    </div>
                  </div>
                </React.Fragment>
              );
            })}
            {/* „Сега" в края — когато всичко за деня е минало. */}
            {isToday && nowPos === items.length && items.length > 0 && (
              <div className="relative mb-3 flex items-center" aria-label="Сега">
                <span className="absolute -left-[52px] w-11 text-right text-[10px] font-bold tabular-nums text-destructive">
                  {nowLabel}
                </span>
                <span className="absolute -left-[12px] size-3 rounded-full border-2 border-background bg-destructive" />
                <div className="h-px flex-1 bg-destructive/60" />
              </div>
            )}
          </div>
        )}
      </ScheduleSearch>
    </>
  );
}
