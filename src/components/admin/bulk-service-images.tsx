"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { processMissingServiceImage } from "@/lib/actions/service-images";

type MissingImage = { id: string; name: string };
const PARALLEL_IMAGES = 3;
const POLL_INTERVAL = 6_000;
const TASK_WAIT_LIMIT = 10 * 60_000;

export function BulkServiceImages({ categoryId, items }: { categoryId: string; items: MissingImage[] }) {
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [finished, setFinished] = useState<string[]>([]);
  const [progress, setProgress] = useState({ total: 0, stored: 0, present: 0 });
  const [failures, setFailures] = useState<{ id: string; name: string; error: string }[]>([]);
  const [notice, setNotice] = useState("");
  const pause = useRef(false);
  const missing = items.filter((item) => !finished.includes(item.id));

  useEffect(() => () => { pause.current = true; }, []);

  async function generateMissing() {
    if (running || !missing.length) return;
    pause.current = false;
    setRunning(true);
    setPausing(false);
    setProgress({ total: missing.length, stored: 0, present: 0 });
    setFailures([]);
    setNotice("");
    let cursor = 0;

    async function worker() {
      while (!pause.current && cursor < missing.length) {
        const item = missing[cursor++];
        const storageKey = "service-image:" + item.id;
        let currentToken: string | undefined;
        try { currentToken = sessionStorage.getItem(storageKey) ?? undefined; } catch { /* Optional browser storage. */ }
        function clearToken() {
          try {
            if (currentToken && sessionStorage.getItem(storageKey) === currentToken) sessionStorage.removeItem(storageKey);
          } catch { /* Optional browser storage. */ }
        }
        const startedAt = Date.now();
        let start = true;
        try {
          while (!pause.current) {
            const result = await processMissingServiceImage(categoryId, item.id, start, currentToken);
            if (result.state === "stored" || result.state === "present") {
              const state = result.state;
              setProgress((p) => ({ ...p, [state]: p[state] + 1 }));
              setFinished((ids) => [...ids, item.id]);
              clearToken();
              break;
            }
            if (result.state === "failed" || Date.now() - startedAt > TASK_WAIT_LIMIT) {
              const error = result.state === "failed" ? result.error : "Kie.ai още генерира. Продължи от същата задача.";
              setFailures((rows) => [...rows, { ...item, error }]);
              if (result.state === "failed" && "forgetToken" in result && result.forgetToken) clearToken();
              if (result.state === "failed" && "stop" in result && result.stop) {
                pause.current = true;
                setNotice(result.error);
              }
              break;
            }
            if (result.state === "pending") start = false;
            if (!pause.current) await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL));
          }
        } catch {
          pause.current = true;
          setNotice("Връзката прекъсна. Натисни „Продължи с липсващите“, за да провериш започнатите задачи.");
        }
      }
    }

    try {
      await Promise.all(Array.from({ length: Math.min(PARALLEL_IMAGES, missing.length) }, () => worker()));
    } finally {
      setRunning(false);
      setPausing(false);
    }
  }

  const processed = progress.stored + progress.present + failures.length;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" disabled={!missing.length && !progress.total}>
          <ImagePlus className="size-4" />
          Генерирай липсващите снимки{missing.length > 0 ? " (" + missing.length + ")" : ""}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Генерирай липсващите снимки</DialogTitle>
          <DialogDescription>
            GPT Image 2.5 Sunburst през Kie.ai генерира по една снимка за всяка услуга без снимка. Готовите се добавят автоматично. Генерирането използва кредити в Kie.ai.
          </DialogDescription>
        </DialogHeader>
        {progress.total > 0 ? (
          <div className="space-y-2" role="status">
            <p className="text-sm font-medium">Обработени {processed} от {progress.total}</p>
            <progress aria-label="Обработени услуги" value={processed} max={progress.total} className="h-2 w-full accent-primary" />
            <p className="text-sm text-muted-foreground">
              Нови снимки {progress.stored} · Със снимка {progress.present} · За проверка {failures.length}
            </p>
            {running && <p className="text-sm text-muted-foreground">Остави страницата отворена, за да се обработи целият списък.</p>}
          </div>
        ) : <p className="text-sm font-medium">Услуги без снимка {missing.length}</p>}
        {notice && <p className="text-sm text-muted-foreground" role="alert">{notice}</p>}
        {failures.length > 0 && (
          <ul className="max-h-44 space-y-2 overflow-y-auto rounded-md border border-border p-3 text-sm">
            {failures.map((item) => (
              <li key={item.id}><strong>{item.name}</strong><p className="text-muted-foreground">{item.error}</p></li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>Затвори</Button>
          {running ? (
            <Button type="button" variant="outline" disabled={pausing} onClick={() => {
              pause.current = true;
              setPausing(true);
              setNotice("На пауза. При продължаване се проверяват и вече започнатите задачи.");
            }}>
              {pausing && <Loader2 className="size-4 animate-spin" />}
              {pausing ? "Пауза…" : "Пауза"}
            </Button>
          ) : (
            <Button type="button" disabled={!missing.length} onClick={generateMissing}>
              {progress.total ? "Продължи с липсващите" : "Генерирай и добави"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
