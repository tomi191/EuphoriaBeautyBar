"use client";

import { useEffect, useState } from "react";
import { ImagePlus, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { beginServiceImage, checkServiceImage, publishServiceImage } from "@/lib/actions/service-images";

export function ServiceImageDialog({ serviceId, name, currentImage }: {
  serviceId: string;
  name: string;
  currentImage: string | null;
}) {
  const storageKey = "service-image:" + serviceId;
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState("");
  const [polling, setPolling] = useState(false);
  const [error, setError] = useState("");

  function remember(next: string) {
    setToken(next);
    try {
      if (next) sessionStorage.setItem(storageKey, next);
      else sessionStorage.removeItem(storageKey);
    } catch {
      // The dialog works in memory when browser storage is unavailable.
    }
  }

  function changeOpen(next: boolean) {
    if (next && !token) {
      try {
        const previous = sessionStorage.getItem(storageKey);
        if (previous) {
          setToken(previous);
          setPolling(true);
        }
      } catch {
        // The dialog works in memory when browser storage is unavailable.
      }
    }
    setOpen(next);
  }

  useEffect(() => {
    if (!open || !token || !polling) return;
    let cancelled = false;
    let delay = 4000;
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();

    async function check() {
      try {
        const result = await checkServiceImage(serviceId, token);
        if (cancelled) return;
        if (!result.ok) {
          setError(result.error);
          setPolling(false);
        } else if (result.state === "ready") {
          setPreview(result.url);
          setPolling(false);
        } else if (result.state === "failed") {
          setError("Задачата в Kie.ai е неуспешна или е изтекла. Можеш да генерираш отново.");
          setToken("");
          setPolling(false);
          try { sessionStorage.removeItem(storageKey); } catch { /* Optional browser storage. */ }
        } else if (Date.now() - started > 6 * 60_000) {
          setError("Kie.ai още обработва задачата. Можеш да провериш отново.");
          setPolling(false);
        } else {
          delay = Math.min(15_000, Math.round(delay * 1.4));
          timer = setTimeout(check, delay);
        }
      } catch {
        if (cancelled) return;
        setError("Проверката прекъсна. Опитай пак със същата задача.");
        setPolling(false);
      }
    }

    timer = setTimeout(check, 1000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, polling, serviceId, storageKey, token]);

  async function generate() {
    if (busy || polling) return;
    setError("");
    setBusy("Изпращане към Kie.ai…");
    try {
      const result = await beginServiceImage(serviceId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      remember(result.token);
      setPreview("");
      setPolling(true);
    } catch {
      setError("Връзката се прекъсна при стартиране на задачата.");
    } finally {
      setBusy("");
    }
  }

  async function publish() {
    if (busy || !preview || !token) return;
    setBusy("Публикуване…");
    setError("");
    try {
      const result = await publishServiceImage(serviceId, token);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      remember("");
      setPreview("");
      setOpen(false);
    } catch {
      setError("Публикуването прекъсна. Провери текущата снимка преди повторен опит.");
    } finally {
      setBusy("");
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="icon-sm" aria-label={"Снимка за " + name} title="Снимка за услугата">
          <ImagePlus className="size-4" />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:!max-w-2xl">
        <DialogHeader className="pr-6">
          <DialogTitle>Снимка за услугата</DialogTitle>
          <DialogDescription>{name} · GPT Image 2.5 Sunburst през Kie.ai</DialogDescription>
        </DialogHeader>
        {(preview || currentImage) && (
          <figure className="space-y-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview || currentImage || undefined} alt={"Снимка за " + name}
              referrerPolicy="no-referrer" className="aspect-[4/3] w-full rounded-lg bg-muted object-cover" />
            <figcaption className="text-sm text-muted-foreground">{preview ? "Преглед преди публикуване" : "Текуща снимка"}</figcaption>
          </figure>
        )}
        <div className="min-h-5 text-sm" aria-live="polite">
          {(busy || polling) && <span className="inline-flex items-center gap-2">
            <Loader2 className="size-4 animate-spin" />{busy || "Kie.ai генерира снимката…"}
          </span>}
          {error && <span className="text-destructive">{error}</span>}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {token && !preview && !polling ? (
            <Button type="button" variant="outline" disabled={!!busy} onClick={() => { setError(""); setPolling(true); }}>Провери задачата</Button>
          ) : (
            <Button type="button" variant={preview ? "outline" : "default"} disabled={!!busy || polling} onClick={generate}>
              {preview ? "Генерирай друга" : "Генерирай снимка"}
            </Button>
          )}
          {preview && <Button type="button" disabled={!!busy || polling} onClick={publish}>Публикувай снимката</Button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
