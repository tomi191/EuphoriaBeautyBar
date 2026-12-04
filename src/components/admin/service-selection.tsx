"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { Eye, Loader2, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { deleteServiceItems, saveServiceDescriptions, showServiceItems, suggestServiceDescriptions } from "@/lib/actions/service-items";

type SelectionControls = {
  checked: boolean | "indeterminate";
  canSelect: (id: string) => boolean;
  isSelected: (id: string) => boolean;
  toggleAll: (checked: boolean) => void;
  toggle: (id: string, checked: boolean) => void;
  disabled: boolean;
};

const SelectionContext = createContext<SelectionControls | null>(null);

type DescriptionBatch = Extract<Awaited<ReturnType<typeof suggestServiceDescriptions>>, { ok: true }>;
type DescriptionRow = DescriptionBatch["rows"][number];

export function ServiceSelection({ categoryId, categoryTitle, items, children }: {
  categoryId: string;
  categoryTitle: string;
  items: { id: string; canDelete: boolean; visible: boolean }[];
  children: ReactNode;
}) {
  const [selection, setSelection] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const [descriptionRows, setDescriptionRows] = useState<DescriptionRow[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [descriptionError, setDescriptionError] = useState("");
  const selectableIds = items.map((item) => item.id);
  const selectable = new Set(selectableIds);
  const selected = new Set(selection.filter((id) => selectable.has(id)));
  const count = selected.size;
  const allSelected = count > 0 && count === selectableIds.length;
  const deletable = items.filter((item) => item.canDelete && selected.has(item.id));
  const hidden = items.filter((item) => !item.visible && selected.has(item.id));
  const ready = descriptionRows.flatMap((row) => row.status === "ready" && row.description.trim() ? [row] : []);
  const skipped = descriptionRows.filter((row) => row.status === "skipped").length;

  const controls: SelectionControls = {
    checked: allSelected ? true : count > 0 ? "indeterminate" : false,
    canSelect: (id) => selectable.has(id),
    isSelected: (id) => selected.has(id),
    toggleAll: (checked) => setSelection(checked ? selectableIds : []),
    toggle: (id, checked) => setSelection((ids) => checked ? [...new Set([...ids, id])] : ids.filter((entry) => entry !== id)),
    disabled: pending || !selectableIds.length,
  };

  async function remove() {
    if (pending || !deletable.length) return;
    setPending(true);
    setError("");
    try {
      const result = await deleteServiceItems(categoryId, deletable.map((item) => item.id));
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setSelection([]);
      setOpen(false);
      toast.success(result.deleted === 1 ? "Услугата е изтрита." : result.deleted + " услуги са изтрити.");
    } catch {
      setError("Изтриването не завърши. Провери списъка и опитай отново.");
    } finally {
      setPending(false);
    }
  }

  async function showSelected() {
    if (pending || !hidden.length) return;
    setPending(true);
    try {
      const result = await showServiceItems(categoryId, hidden.map((item) => item.id));
      if (!result.ok) toast.error(result.error);
      else toast.success(result.shown + " услуги са показани в сайта.");
    } catch {
      toast.error("Показването в сайта не завърши. Опитай отново.");
    } finally {
      setPending(false);
    }
  }

  async function generateDescriptions() {
    if (pending || !count) return;
    const ids = [...selected];
    setPending(true);
    setDescriptionRows([]);
    setDescriptionError("");
    setProgress(0);
    try {
      for (let offset = 0; offset < ids.length; offset += 4) {
        const batch = ids.slice(offset, offset + 4);
        const result = await suggestServiceDescriptions(categoryId, batch);
        if (!result.ok) {
          setDescriptionError(result.error);
          break;
        }
        setDescriptionRows((rows) => [...rows, ...result.rows]);
        setProgress(offset + batch.length);
      }
    } catch {
      setDescriptionError("Генерирането прекъсна. Можеш да запазиш готовите описания.");
    } finally {
      setPending(false);
    }
  }

  async function saveDescriptions() {
    if (!ready.length || pending) return;
    setPending(true);
    setDescriptionError("");
    try {
      const result = await saveServiceDescriptions(categoryId, ready);
      if (!result.ok) {
        setDescriptionError(result.error);
        return;
      }
      const saved = new Set(result.saved);
      setDescriptionRows((rows) => rows.filter((row) => !saved.has(row.id)));
      if (saved.size) toast.success(saved.size + " описания са записани.");
      if (saved.size < ready.length) setDescriptionError("Част от услугите са редактирани междувременно. Опресни списъка и ги провери.");
      else if (descriptionRows.every((row) => row.status !== "failed")) setDescriptionOpen(false);
    } catch {
      setDescriptionError("Описанията не се записаха. Опитай отново.");
    } finally {
      setPending(false);
    }
  }

  return (
    <SelectionContext.Provider value={controls}>
      {selectableIds.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={controls.disabled}
            onClick={() => controls.toggleAll(!allSelected)}>
            {allSelected ? "Премахни всички отметки" : "Маркирай всички"}
          </Button>
          <Dialog open={descriptionOpen} onOpenChange={(next) => {
            if (pending) return;
            setDescriptionOpen(next);
            if (next) {
              setDescriptionRows([]);
              setDescriptionError("");
              setProgress(null);
            }
          }}>
            <DialogTrigger asChild>
              <Button type="button" variant="outline" size="sm" disabled={!count || pending}>
                <Sparkles className="size-4" /> Генерирай описания{count > 0 ? " (" + count + ")" : ""}
              </Button>
            </DialogTrigger>
            <DialogContent showCloseButton={!pending} className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
              <DialogHeader>
                <DialogTitle>Описания за {count} избрани услуги</DialogTitle>
                <DialogDescription>Gemini 4 Neon предлага текст за услугите с празно описание. Прегледай предложенията и запази готовите.</DialogDescription>
              </DialogHeader>
              {progress !== null && <p role="status" className="text-sm text-muted-foreground">
                Проверени {progress} от {count}{skipped > 0 ? " · С готово описание " + skipped : ""}
              </p>}
              {descriptionError && <p role="alert" className="text-sm text-destructive">{descriptionError}</p>}
              {descriptionRows.map((row) => row.status !== "skipped" && (
                <div key={row.id} className="space-y-1">
                  <label htmlFor={"description-" + row.id} className="block text-sm font-medium">{row.name}</label>
                  {row.status === "ready" ? (
                    <Textarea id={"description-" + row.id} value={row.description} maxLength={420} rows={2}
                      disabled={pending} onChange={(event) => {
                        const description = event.target.value;
                        setDescriptionRows((rows) => rows.map((item) => item.id === row.id ? { ...row, description } : item));
                      }} />
                  ) : <p className="text-xs text-muted-foreground">{row.error}</p>}
                </div>
              ))}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={pending} onClick={() => setDescriptionOpen(false)}>Затвори</Button>
                {progress === null ? (
                  <Button type="button" onClick={generateDescriptions}>Генерирай</Button>
                ) : (
                  <Button type="button" disabled={pending || !ready.length} onClick={saveDescriptions}>
                    {pending && <Loader2 className="size-4 animate-spin" />}
                    Запази описанията{ready.length > 0 ? " (" + ready.length + ")" : ""}
                  </Button>
                )}
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Button type="button" variant="outline" size="sm" disabled={!hidden.length || pending} onClick={showSelected}>
            <Eye className="size-4" /> Покажи в сайта{hidden.length > 0 ? " (" + hidden.length + ")" : ""}
          </Button>
          <Dialog open={open} onOpenChange={(next) => {
            if (pending) return;
            setOpen(next);
            setError("");
          }}>
            <DialogTrigger asChild>
              <Button type="button" variant="outline" size="sm" disabled={!deletable.length || pending} className="text-destructive">
                <Trash2 className="size-4" /> Изтрий избраните{deletable.length > 0 ? " (" + deletable.length + ")" : ""}
              </Button>
            </DialogTrigger>
            <DialogContent showCloseButton={!pending}>
              <DialogHeader>
                <DialogTitle>Изтриване от „{categoryTitle}“</DialogTitle>
                <DialogDescription>
                  Окончателно изтриване на {deletable.length} {deletable.length === 1 ? "услуга" : "услуги"} и индивидуалните оферти към тях.
                  Записаните часове запазват имената и цените от момента на записване.
                </DialogDescription>
              </DialogHeader>
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>Отказ</Button>
                <Button type="button" variant="destructive" disabled={pending || !deletable.length} onClick={remove}>
                  {pending ? <><Loader2 className="size-4 animate-spin" /> Изтриване…</> : "Изтрий окончателно"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      )}
      <div className="overflow-hidden rounded-2xl border border-border bg-background">{children}</div>
    </SelectionContext.Provider>
  );
}

export function SelectAllServices() {
  const selection = useContext(SelectionContext);
  if (!selection) return null;
  return <Checkbox aria-label="Маркирай всички услуги" checked={selection.checked} disabled={selection.disabled}
    onCheckedChange={(checked) => selection.toggleAll(checked === true)} />;
}

export function SelectService({ id, name }: { id: string; name: string }) {
  const selection = useContext(SelectionContext);
  if (!selection) return null;
  return <Checkbox aria-label={"Маркирай " + name} checked={selection.isSelected(id)}
    disabled={selection.disabled || !selection.canSelect(id)} onCheckedChange={(checked) => selection.toggle(id, checked === true)} />;
}
