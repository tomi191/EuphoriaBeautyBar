"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { deleteServiceItems } from "@/lib/actions/service-items";

type SelectionControls = {
  checked: boolean | "indeterminate";
  canSelect: (id: string) => boolean;
  isSelected: (id: string) => boolean;
  toggleAll: (checked: boolean) => void;
  toggle: (id: string, checked: boolean) => void;
  disabled: boolean;
};

const SelectionContext = createContext<SelectionControls | null>(null);

export function ServiceSelection({ categoryId, categoryTitle, selectableIds, hasRestricted, children }: {
  categoryId: string;
  categoryTitle: string;
  selectableIds: string[];
  hasRestricted: boolean;
  children: ReactNode;
}) {
  const [selection, setSelection] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const selectable = new Set(selectableIds);
  const selected = new Set(selection.filter((id) => selectable.has(id)));
  const count = selected.size;
  const allSelected = count > 0 && count === selectableIds.length;

  const controls: SelectionControls = {
    checked: allSelected ? true : count > 0 ? "indeterminate" : false,
    canSelect: (id) => selectable.has(id),
    isSelected: (id) => selected.has(id),
    toggleAll: (checked) => setSelection(checked ? selectableIds : []),
    toggle: (id, checked) => setSelection((ids) => checked ? [...new Set([...ids, id])] : ids.filter((entry) => entry !== id)),
    disabled: pending || !selectableIds.length,
  };

  async function remove() {
    if (pending || !count) return;
    setPending(true);
    setError("");
    try {
      const result = await deleteServiceItems(categoryId, [...selected]);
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

  return (
    <SelectionContext.Provider value={controls}>
      {(selectableIds.length > 0 || hasRestricted) && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={controls.disabled}
            onClick={() => controls.toggleAll(!allSelected)}>
            {allSelected ? "Премахни всички отметки" : "Маркирай всички"}
          </Button>
          <Dialog open={open} onOpenChange={(next) => {
            if (pending) return;
            setOpen(next);
            setError("");
          }}>
            <DialogTrigger asChild>
              <Button type="button" variant="outline" size="sm" disabled={!count || pending} className="text-destructive">
                <Trash2 className="size-4" /> Изтрий избраните{count > 0 ? " (" + count + ")" : ""}
              </Button>
            </DialogTrigger>
            <DialogContent showCloseButton={!pending}>
              <DialogHeader>
                <DialogTitle>Изтриване от „{categoryTitle}“</DialogTitle>
                <DialogDescription>
                  Окончателно изтриване на {count} {count === 1 ? "услуга" : "услуги"} и индивидуалните оферти към тях.
                  Записаните часове запазват имената и цените от момента на записване.
                </DialogDescription>
              </DialogHeader>
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>Отказ</Button>
                <Button type="button" variant="destructive" disabled={pending || !count} onClick={remove}>
                  {pending ? <><Loader2 className="size-4 animate-spin" /> Изтриване…</> : "Изтрий окончателно"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          {hasRestricted && <p className="text-xs text-muted-foreground">Услугите, свързани с промоции, се запазват.</p>}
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
