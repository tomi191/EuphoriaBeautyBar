"use client";

import { useEffect, useId, useState } from "react";
import { FileImage, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { extractPriceList, savePriceList } from "@/lib/actions/price-list";
import { euroPrice, normalizedLabel, parsePriceText, proposePriceListTarget, PRICE_LIST_IMAGE_LIMIT, PRICE_LIST_ROW_LIMIT,
  type ExistingPriceRow, type ExtractedPriceRow, type ImportPriceList } from "@/lib/admin/price-list";
import { formatServicePrice } from "@/lib/booking/price";
import { validatePrice, validateServiceTiming } from "@/lib/booking/service-rules";

type ReviewRow = {
  source: ExtractedPriceRow;
  sourceFile: string;
  target: string;
  existing?: ExistingPriceRow;
  candidateIds: string[];
  checkMatch: boolean;
  selected: boolean;
  name: string;
  groupTitle: string;
  price: string;
  priceMax: string;
  priceFrom: boolean;
  currency: string;
  duration: string;
  bookableOnline: boolean;
};

const NEW_SERVICE = "new";
const MAX_PHOTOS = 10;
const selectClass = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
const asText = (value: number | null) => value == null ? "" : String(value).replace(".", ",");

function timingError(durationMin: number) {
  return validateServiceTiming({ durationMin, bufferMin: 10, activeMin: 0, processingMin: 0 });
}

function reviewRow(
  row: ExtractedPriceRow & { suggestedId?: string },
  sourceFile: string,
  items: ExistingPriceRow[],
): ReviewRow {
  const proposal = proposePriceListTarget(row, items, row.suggestedId);
  const match = proposal.kind === "existing" ? proposal.item : undefined;
  const knownGroup = items.find((item) => row.groupTitle && normalizedLabel(item.groupTitle) === normalizedLabel(row.groupTitle));
  const duration = row.durationMin == null || timingError(row.durationMin) ? "" : String(row.durationMin);
  const review: ReviewRow = {
    source: row, sourceFile, target: match?.id ?? (proposal.kind === "new" ? NEW_SERVICE : ""),
    existing: match, name: row.name,
    candidateIds: proposal.kind === "unclear" ? proposal.candidates : [],
    checkMatch: proposal.kind === "unclear" || (proposal.kind === "existing" && proposal.needsReview),
    groupTitle: knownGroup?.groupTitle ?? row.groupTitle ?? match?.groupTitle ?? "",
    selected: false,
    price: asText(row.price), priceMax: asText(row.priceMax), priceFrom: row.priceFrom, currency: row.currency ?? "",
    duration, bookableOnline: proposal.kind === "new" && !!duration && !row.needsReview,
  };
  review.selected = !row.needsReview && !review.checkMatch && !reviewError(review);
  return review;
}

function sourceKey(source: ExtractedPriceRow) {
  return JSON.stringify([
    normalizedLabel(source.name), normalizedLabel(source.groupTitle ?? ""), source.price, source.priceMax,
    source.priceFrom, source.currency,
  ]);
}

async function preparePhoto(file: File): Promise<File> {
  if (file.size <= PRICE_LIST_IMAGE_LIMIT && /\.(jpe?g|png|webp)$/i.test(file.name)) return file;
  const bitmap = await createImageBitmap(file);
  try {
    const ratio = Math.min(1, 3000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error();
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.92, 0.8, 0.65]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (blob && blob.size <= PRICE_LIST_IMAGE_LIMIT) return new File([blob], file.name + ".jpg", { type: blob.type });
    }
    throw new Error();
  } finally {
    bitmap.close();
  }
}

function reviewError(row: ReviewRow): string | null {
  if (!row.target || (!row.existing && row.target !== NEW_SERVICE)) return "Избери съществуваща услуга или „Създай нова услуга“.";
  if (row.groupTitle.trim().length < 2) return "Въведи група.";
  if (!row.existing && row.name.trim().length < 2) return "Въведи име на услугата.";
  const price = parsePriceText(row.price);
  const priceMax = parsePriceText(row.priceMax);
  if (price == null) return "Въведи валидна цена.";
  if (row.priceMax.trim() && priceMax == null) return "Въведи валидна максимална цена.";
  const priceError = validatePrice(price, priceMax);
  if (priceError) return priceError;
  if (row.currency !== "€" && row.currency !== "лв") return "Избери валута.";
  if (!row.existing && row.bookableOnline && !row.duration.trim()) return "Въведи времетраене, за да покажеш услугата на сайта.";
  if (!row.existing && row.duration.trim()) return timingError(Number(row.duration));
  return null;
}

function toImportRow(row: ReviewRow): ImportPriceList["rows"][number] {
  const { existing } = row;
  return {
    name: existing?.name ?? row.name,
    groupTitle: row.groupTitle,
    price: parsePriceText(row.price)!,
    priceMax: parsePriceText(row.priceMax),
    priceFrom: row.priceFrom,
    currency: row.currency === "лв" ? "лв" : "€",
    existing: existing ?? null,
    durationMin: !existing && row.duration.trim() ? Number(row.duration) : null,
    bookableOnline: row.bookableOnline,
  };
}

function SourcePhoto({ file }: { file: File }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  return url ? (
    <a className="break-all underline underline-offset-2" href={url} target="_blank" rel="noreferrer">{file.name}</a>
  ) : null;
}

export function PriceListImport({ categoryId, items, groups, showTiming = true }: {
  categoryId: string;
  items: ExistingPriceRow[];
  groups: string[];
  showTiming?: boolean;
}) {
  const fieldId = useId();
  const [open, setOpen] = useState(false);
  const [photos, setPhotos] = useState<File[]>([]);
  const [sources, setSources] = useState<File[]>([]);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [archiveIds, setArchiveIds] = useState<string[]>([]);
  const [importedIds, setImportedIds] = useState<string[]>([]);
  const selectedCount = rows.filter((row) => row.selected).length;
  const alreadyOnList = new Set([
    ...importedIds,
    ...rows.flatMap((row) => [...row.candidateIds, ...(row.existing ? [row.existing.id] : [])]),
  ]);
  const missing = photos.length === 0
    ? items.filter((item) => item.bookableOnline && !alreadyOnList.has(item.id))
    : [];
  const archive = missing.filter((item) => archiveIds.includes(item.id));
  const change = (index: number, patch: Partial<ReviewRow>) => {
    setRows((current) => current.map((row, i) => i === index ? { ...row, ...patch } : row));
  };

  async function readPhotos() {
    if (!photos.length || busy) return;
    setError("");
    setSuccess("");
    setArchiveIds([]);
    const nextRows = [...rows];
    const nextNotes = [...notes];
    const failed: File[] = [];
    const reviewedPhotos: File[] = [];
    const seen = new Set(rows.map((row) => sourceKey(row.source)));
    for (const [index, photo] of photos.entries()) {
      setBusy("Разчитане на снимка " + (index + 1) + " от " + photos.length + "…");
      try {
        const form = new FormData();
        form.set("photo", await preparePhoto(photo));
        const result = await extractPriceList(categoryId, form);
        if (!result.ok) {
          failed.push(photo);
          nextNotes.push(photo.name + " · " + result.error);
          continue;
        }
        reviewedPhotos.push(form.get("photo") as File);
        nextNotes.push(...result.data.notes.map((note) => photo.name + " · " + note));
        if (!result.data.rows.length) nextNotes.push(photo.name + " · Няма разчетени услуги.");
        for (const row of result.data.rows) {
          const key = sourceKey(row);
          if (seen.has(key)) continue;
          const review = reviewRow(showTiming ? row : { ...row, durationMin: null }, photo.name, items);
          if (review.existing && nextRows.some((previous) => previous.existing?.id === review.existing?.id)) {
            review.selected = false;
            review.checkMatch = true;
          }
          nextRows.push(review);
          seen.add(key);
        }
      } catch {
        failed.push(photo);
        nextNotes.push(photo.name + " · Качването прекъсна или форматът не се поддържа.");
      }
    }
    setPhotos(failed);
    setSources((current) => [...current, ...reviewedPhotos]);
    setRows(nextRows);
    setNotes(nextNotes);
    setBusy("");
  }

  async function saveSelected() {
    if (busy) return;
    const pending = rows.filter((row) => row.selected);
    if (!pending.length && !archive.length) return;
    if (pending.length > PRICE_LIST_ROW_LIMIT) {
      setError("Избери най-много " + PRICE_LIST_ROW_LIMIT + " реда за запис.");
      return;
    }
    if (archive.length > PRICE_LIST_ROW_LIMIT) {
      setError("Избери най-много " + PRICE_LIST_ROW_LIMIT + " услуги за скриване наведнъж.");
      return;
    }
    const payload = [];
    for (const row of pending) {
      const invalid = reviewError(row);
      if (invalid) {
        setError(row.source.name + " · " + invalid);
        return;
      }
      payload.push(toImportRow(row));
    }

    setBusy("Записване…");
    setError("");
    setSuccess("");
    try {
      const result = await savePriceList({ categoryId, rows: payload, archive });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setRows((current) => current.filter((row) => !row.selected));
      setImportedIds((current) => [...current, ...result.savedIds]);
      setArchiveIds([]);
      setSuccess("Записани услуги: " + result.saved + (result.archived ? ". Скрити услуги: " + result.archived : "") + ".");
    } catch {
      setError("Записването прекъсна. Провери каталога преди повторен запис.");
    } finally {
      setBusy("");
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline"><FileImage className="size-4" /> Качи ценоразпис</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] !max-w-3xl overflow-y-auto p-4 sm:p-6">
        <DialogHeader className="pr-6">
          <DialogTitle>Ценоразпис от снимки</DialogTitle>
          <DialogDescription>Качи снимки на ценоразписа и провери разчетените услуги, групи и цени преди запис.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-end gap-3">
          <label className="grid grow gap-1 text-sm font-medium">
            Снимки на ценоразписа
            <Input type="file" accept="image/jpeg,image/png,image/webp,.heic,.heif" multiple disabled={!!busy}
              onChange={(event) => {
                const picked = Array.from(event.target.files ?? []);
                setPhotos(picked.slice(0, MAX_PHOTOS));
                setError(picked.length > MAX_PHOTOS ? "Добавени са първите " + MAX_PHOTOS + " снимки." : "");
                event.target.value = "";
              }} />
          </label>
          <Button type="button" onClick={readPhotos} disabled={!!busy || !photos.length}>
            {photos.length ? "Разчети снимките (" + photos.length + ")" : "Разчети снимките"}
          </Button>
        </div>
        {photos.length > 0 && <p className="break-all text-xs text-muted-foreground">{photos.map((file) => file.name).join(", ")}</p>}
        {notes.length > 0 && <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          {notes.map((note, i) => <li key={i}>{note}</li>)}
        </ul>}

        {(rows.length > 0 || importedIds.length > 0) && (
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium">Разчетени услуги ({rows.length})</h3>
              <Button type="button" variant="ghost" size="sm" disabled={!!busy}
                onClick={() => { setRows([]); setSources([]); setNotes([]); setArchiveIds([]); setImportedIds([]); setError(""); setSuccess(""); }}>Изчисти прегледа</Button>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>Снимки за сверяване</span>
              {sources.map((file, i) => <SourcePhoto key={i} file={file} />)}
            </div>
            <p className="text-sm text-muted-foreground">Записват се базовите цени в евро. Специалистите управляват индивидуалните си цени отделно.</p>
            <datalist id={fieldId}>{groups.map((group) => <option key={group} value={group} />)}</datalist>
            <fieldset disabled={!!busy} className="grid gap-3">
              {rows.map((row, index) => {
                const item = row.existing;
                const invalid = reviewError(row);
                const newPrice = !invalid && formatServicePrice(euroPrice(toImportRow(row)));
                return (
                  <div key={index} className="grid gap-3 rounded-xl border p-3 sm:p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <label className="flex items-start gap-2 text-sm font-medium">
                        <input type="checkbox" className="mt-1 accent-foreground" checked={row.selected}
                          onChange={(event) => change(index, { selected: event.target.checked })} />
                        <span>{row.source.name}<span className="block text-xs font-normal text-muted-foreground">
                          {[row.sourceFile, row.source.groupTitle].filter(Boolean).join(" · ")}
                        </span></span>
                      </label>
                      <span className="text-xs font-medium text-muted-foreground">
                        {row.source.needsReview ? "Провери по снимката" : row.checkMatch ? "Провери съвпадението" :
                          row.target === NEW_SERVICE ? "Нова услуга" : "Обновяване на услуга"}
                      </span>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="grid gap-1 text-xs">Услуга в каталога
                        <select className={selectClass} value={row.target} onChange={(event) => {
                          const target = event.target.value;
                          const match = items.find((option) => option.id === target);
                          change(index, { target, existing: match, checkMatch: !target, selected: Boolean(target),
                            bookableOnline: target === NEW_SERVICE && !!row.duration && !timingError(Number(row.duration)),
                            groupTitle: row.source.groupTitle ? row.groupTitle : match?.groupTitle ?? row.groupTitle });
                        }}>
                          <option value="">Избери съвпадение или нова услуга</option>
                          <option value={NEW_SERVICE}>Създай нова услуга</option>
                          {items.map((option) => <option key={option.id} value={option.id}>{option.groupTitle} · {option.name}</option>)}
                        </select>
                      </label>
                      <label className="grid gap-1 text-xs">Група
                        <Input value={row.groupTitle} maxLength={140} list={fieldId}
                          onChange={(event) => change(index, { groupTitle: event.target.value })} />
                      </label>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <label className="grid gap-1 text-xs">Цена
                        <Input inputMode="decimal" value={row.price} onChange={(e) => change(index, { price: e.target.value })} />
                      </label>
                      <label className="grid gap-1 text-xs">До
                        <Input inputMode="decimal" value={row.priceMax} onChange={(e) => change(index, { priceMax: e.target.value })} />
                      </label>
                      <label className="grid gap-1 text-xs">Валута
                        <select className={selectClass} value={row.currency} onChange={(e) => change(index, { currency: e.target.value })}>
                          <option value="">Избери</option><option>€</option><option>лв</option>
                        </select>
                      </label>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                      <label className="inline-flex items-center gap-2">
                        <input type="checkbox" checked={row.priceFrom} onChange={(e) => change(index, { priceFrom: e.target.checked })} />
                        Цена „от“
                      </label>
                      {item && <span className="text-muted-foreground">Текуща · {formatServicePrice(item)}</span>}
                      {newPrice && <strong>За запис · {newPrice}</strong>}
                    </div>
                    {row.selected && invalid && <p className="text-xs text-destructive">{invalid}</p>}
                    {item?.bookableOnline === false && <label className="inline-flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={row.bookableOnline}
                        onChange={(e) => change(index, { bookableOnline: e.target.checked })} />
                      Покажи скритата услуга отново на сайта
                    </label>}
                    {row.target === NEW_SERVICE && <div className="grid gap-2 sm:grid-cols-2">
                      <label className="grid gap-1 text-xs">Име на новата услуга
                        <Input value={row.name} maxLength={240} onChange={(e) => change(index, { name: e.target.value })} />
                      </label>
                      {showTiming && <label className="grid gap-1 text-xs">Времетраене в минути
                        <Input type="number" min={5} max={600} step={5} value={row.duration}
                          onChange={(e) => change(index, { duration: e.target.value })} />
                      </label>}
                      {showTiming && <label className="inline-flex items-center gap-2 text-xs sm:col-span-2">
                        <input type="checkbox" checked={row.bookableOnline} onChange={(e) => change(index, { bookableOnline: e.target.checked })} />
                        Покажи в сайта и в онлайн записването
                      </label>}
                      {!row.bookableOnline && <p className="text-xs text-muted-foreground sm:col-span-2">
                        {showTiming
                          ? "Новата услуга ще се запази скрита. За да я покажеш, въведи времетраене и включи отметката."
                          : "Новата услуга ще се запази скрита. След записа можеш да я включиш с „Покажи в сайта“."}
                      </p>}
                    </div>}
                  </div>
                );
              })}
            </fieldset>
            {missing.length > 0 && (
              <details className="rounded-xl border p-3 sm:p-4">
                <summary className="cursor-pointer text-sm font-medium">
                  Услуги извън новия ценоразпис ({missing.length})
                </summary>
                <p className="mt-2 text-sm text-muted-foreground">
                  Отбележи услугите, които да скриеш от сайта и онлайн записването. Можеш да ги върнеш от редакцията на услугата.
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" size="sm" disabled={!!busy}
                    onClick={() => setArchiveIds(missing.map((item) => item.id))}>Отбележи всички за скриване</Button>
                  {archive.length > 0 && <Button type="button" variant="ghost" size="sm" disabled={!!busy}
                    onClick={() => setArchiveIds([])}>Изчисти отбелязаните</Button>}
                </div>
                <fieldset disabled={!!busy} className="mt-2 grid divide-y">
                  {missing.map((item) => (
                    <label key={item.id} className="flex items-start gap-2 py-2 text-sm">
                      <input type="checkbox" className="mt-1 accent-foreground" checked={archiveIds.includes(item.id)}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setArchiveIds((current) => checked ? [...current, item.id] : current.filter((id) => id !== item.id));
                        }} />
                      <span>{item.name}<span className="block text-xs text-muted-foreground">
                        {item.groupTitle} · {formatServicePrice(item)}
                      </span></span>
                    </label>
                  ))}
                </fieldset>
              </details>
            )}
          </div>
        )}

        <div className="sticky -bottom-4 flex flex-wrap items-center justify-between gap-3 border-t bg-background py-3 sm:-bottom-6">
          <div className="min-w-0 flex-1 text-sm" aria-live="polite">
            {busy && <span className="inline-flex items-center gap-2"><Loader2 className="size-4 animate-spin" />{busy}</span>}
            {error && <span className="text-destructive">{error}</span>}
            {success && <span>{success}</span>}
          </div>
          {(rows.length > 0 || archive.length > 0) && (
            <Button type="button" onClick={saveSelected} disabled={!!busy || (!selectedCount && !archive.length)}>
              {archive.length
                ? (selectedCount ? "Запази " + selectedCount + " и скрий " + archive.length : "Скрий избраните (" + archive.length + ")")
                : "Запази избраните (" + selectedCount + ")"}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
