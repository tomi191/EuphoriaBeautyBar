"use client";

import * as React from "react";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LabelWithHint } from "@/components/ui/field-hint";
import { FIELD_HINTS } from "@/lib/data/field-hints";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { createServiceItem, suggestServiceDescription, updateServiceDescription, updateServiceItem, type ServiceItemInput } from "@/lib/actions/service-items";
import type { ServiceItem } from "@/lib/db/schema";

interface Props {
  trigger: React.ReactNode;
  categoryId: string;
  groupTitles: string[];
  initial?: ServiceItem;
  /** Отворена още при зареждане («Какво да попълниш» води направо тук с ?edit=<id>). */
  defaultOpen?: boolean;
  showTiming?: boolean;
}

export function ServiceItemForm({ trigger, categoryId, groupTitles, initial, defaultOpen = false, showTiming = true }: Props) {
  const [open, setOpen] = React.useState(defaultOpen);
  const [submitting, setSubmitting] = React.useState(false);
  const [generating, setGenerating] = React.useState(false);
  const [proposal, setProposal] = React.useState<{ context: string; description: string } | null>(null);

  const [groupTitle, setGroupTitle] = React.useState(initial?.groupTitle ?? groupTitles[0] ?? "");
  const [name, setName] = React.useState(initial?.name ?? "");
  const [price, setPrice] = React.useState<number | "">(initial?.price ?? "");
  const [priceMax, setPriceMax] = React.useState<number | "">(initial?.priceMax ?? "");
  const [priceFrom, setPriceFrom] = React.useState(initial?.priceFrom ?? false);
  const [currency, setCurrency] = React.useState(initial?.currency ?? "€");
  const [duration, setDuration] = React.useState(initial?.duration ?? "");
  const [description, setDescription] = React.useState(initial?.description ?? "");
  const [durationMin, setDurationMin] = React.useState<number>(initial?.durationMin ?? 30);
  const [bufferMin, setBufferMin] = React.useState<number>(initial?.bufferMin ?? 10);
  const [activeMin, setActiveMin] = React.useState<number>(initial?.activeMin ?? 0);
  const [processingMin, setProcessingMin] = React.useState<number>(initial?.processingMin ?? 0);
  const [bookableOnline, setBookableOnline] = React.useState<boolean>(initial?.bookableOnline ?? true);
  const descriptionId = React.useId();
  const serviceNameId = React.useId();
  const descriptionInput = { categoryId, groupTitle: groupTitle.trim(), name: name.trim(), notes: description.trim().slice(0, 1200) };
  const proposalContext = JSON.stringify(descriptionInput);
  const preview = proposal?.context === proposalContext ? proposal.description : null;

  async function generateDescription() {
    if (generating || submitting || descriptionInput.name.length < 2) return;
    setGenerating(true);
    try {
      const result = await suggestServiceDescription(descriptionInput);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setProposal({ context: proposalContext, description: result.description });
    } catch {
      toast.error("Генерирането прекъсна. Опитай отново.");
    } finally {
      setGenerating(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (generating || submitting) return;
    setSubmitting(true);
    if (price === "") {
      toast.error("Въведи цена.");
      setSubmitting(false);
      return;
    }
    const payload: ServiceItemInput = {
      categoryId,
      groupTitle,
      name,
      price,
      priceMax: priceMax === "" ? null : Number(priceMax),
      priceFrom,
      currency,
      duration: duration || null,
      description: description || null,
      durationMin,
      bufferMin,
      activeMin,
      processingMin,
      bookableOnline,
    };
    try {
      const { description: nextDescription, ...details } = payload;
      const descriptionOnly = initial && Object.entries(details).every(([key, value]) => value === initial[key as keyof typeof details]);
      const res = initial
        ? descriptionOnly
          ? await updateServiceDescription(categoryId, initial.id, initial.description, nextDescription ?? null)
          : await updateServiceItem(initial.id, payload)
        : await createServiceItem(payload);
      if (!res.ok) {
        // Валидационна причина от сървъра (напр. престой 5 мин) — не общо „Грешка".
        toast.error(res.error);
        return;
      }
      toast.success(initial ? "Услугата е обновена." : "Услугата е добавена.");
      setProposal(null);
      setOpen(false);
    } catch {
      toast.error("Грешка при запазване.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {/* Не DialogTrigger asChild: в голям ред RSC подава бутона като мързелива връзка ($L…), Slot я
          приема за «не елемент» и не рисува нищо. Както в team-form и resource-form. */}
      <span className="contents" onClick={() => {
        if (initial) setDescription(initial.description ?? "");
        setProposal(null);
        setOpen(true);
      }}>
        {trigger}
      </span>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" description="Редакция на името, групата, цената и описанието на услугата.">
        <DialogHeader>
          <DialogTitle>{initial ? "Редакция на услуга" : "Нова услуга"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <LabelWithHint htmlFor="si-group" label="Група" hint={FIELD_HINTS.group} />
              <Input id="si-group" list="groups" value={groupTitle} onChange={(e) => setGroupTitle(e.target.value)} required />
              <datalist id="groups">
                {groupTitles.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </div>
            <div className="space-y-2">
              <LabelWithHint htmlFor="si-currency" label="Валута" hint={FIELD_HINTS.currency} />
              <Select value={currency} onValueChange={setCurrency}>
                <SelectTrigger id="si-currency"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="€">€</SelectItem>
                  {/* „лв" остава избираемо за легаси данни, но priceEur snapshot-ът вече
                      конвертира лв→€ (toEur) — левова цена няма да надуе оборота. */}
                  <SelectItem value="лв">лв</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor={serviceNameId}>Име на услугата</Label>
            <Input id={serviceNameId} name="serviceName" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <LabelWithHint htmlFor="si-price" label="Цена" hint={FIELD_HINTS.priceCatalog} />
              <Input id="si-price" type="number" step="any" value={price} onChange={(e) => setPrice(e.target.value === "" ? "" : Number(e.target.value))} required />
            </div>
            <div className="space-y-2">
              <LabelWithHint htmlFor="si-pricemax" label="Макс. цена (опц.)" hint={FIELD_HINTS.priceMax} />
              <Input id="si-pricemax" type="number" step="any" value={priceMax} onChange={(e) => setPriceMax(e.target.value === "" ? "" : Number(e.target.value))} />
            </div>
            <div className="flex items-end justify-between rounded-lg border border-border p-3">
              <LabelWithHint htmlFor="from" label={<>&quot;от&quot; цена</>} hint={FIELD_HINTS.priceFrom} className="text-xs" />
              <Switch id="from" checked={priceFrom} onCheckedChange={setPriceFrom} />
            </div>
          </div>
          {showTiming && <div className="space-y-2">
            <LabelWithHint htmlFor="si-durtext" label="Продължителност (опц.)" hint={FIELD_HINTS.durationText} />
            <Input id="si-durtext" value={duration} onChange={(e) => setDuration(e.target.value)} placeholder="напр. 90 мин" />
          </div>}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor={descriptionId}>Описание (опц.)</Label>
              <Button type="button" size="sm" variant="outline" aria-busy={generating}
                disabled={generating || submitting || descriptionInput.name.length < 2} onClick={generateDescription}>
                {generating ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                {generating ? "Генериране…" : "Генерирай описание"}
              </Button>
            </div>
            <Textarea id={descriptionId} name="description" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
            {preview && (
              <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3" aria-live="polite">
                <p className="text-xs font-medium text-muted-foreground">Предложение от Gemini 4 Neon</p>
                <p className="text-sm leading-relaxed">{preview}</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" disabled={generating || submitting} onClick={() => {
                    setDescription(preview);
                    setProposal(null);
                  }}>Използвай текста</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setProposal(null)}>Скрий предложението</Button>
                </div>
              </div>
            )}
          </div>

          {showTiming && <div className="rounded-lg border border-border p-3">
            <p className="mb-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">За онлайн записване</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <LabelWithHint htmlFor="si-duration" label="Времетраене (мин)" hint={FIELD_HINTS.durationMin} />
                <Input id="si-duration" type="number" min={5} step={5} value={durationMin} onChange={(e) => setDurationMin(Number(e.target.value))} required />
              </div>
              <div className="space-y-2">
                <LabelWithHint htmlFor="si-buffer" label="Буфер / почистване (мин)" hint={FIELD_HINTS.bufferMin} />
                <Input id="si-buffer" type="number" min={0} step={5} value={bufferMin} onChange={(e) => setBufferMin(Number(e.target.value))} required />
              </div>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <LabelWithHint htmlFor="si-active" label="Активни минути" hint={FIELD_HINTS.activeMin} />
                <Input id="si-active" type="number" min={0} step={5} value={activeMin} onChange={(e) => setActiveMin(Number(e.target.value))} />
              </div>
              <div className="space-y-2">
                <LabelWithHint htmlFor="si-processing" label="Минути престой" hint={FIELD_HINTS.processingMin} />
                <Input id="si-processing" type="number" min={0} step={5} value={processingMin} onChange={(e) => setProcessingMin(Number(e.target.value))} />
              </div>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
              Нужни са за онлайн записването и за паралелните часове.
            </p>
          </div>}
          <div className="flex items-center justify-between rounded-md border border-border p-3">
            {showTiming
              ? <LabelWithHint htmlFor="bookable" label="Показва се на сайта и в онлайн записването" hint={FIELD_HINTS.catalogVisible} className="cursor-pointer text-sm" />
              : <Label htmlFor="bookable" className="cursor-pointer text-sm">Показва се на сайта</Label>}
            <Switch id="bookable" checked={bookableOnline} onCheckedChange={setBookableOnline} />
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Отказ</Button>
            <Button type="submit" disabled={submitting || generating} className="bg-foreground text-background hover:bg-foreground/90">
              {submitting ? <><Loader2 className="size-4 animate-spin" /> Запазване</> : "Запази"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
