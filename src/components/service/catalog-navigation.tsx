"use client";

import { useRef } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, List } from "lucide-react";

interface CatalogNavigationProps {
  categories: { slug: string; title: string }[];
  currentSlug: string;
  groups: { id: string; label: string }[];
}

function CatalogLinks({ categories, currentSlug, groups, onFollow }: CatalogNavigationProps & { onFollow?: () => void }) {
  return (
    <nav aria-label="Навигация в ценоразписа" className="space-y-5">
      {groups.length > 0 && (
        <div>
          <p className="px-3 pb-2 text-xs font-medium text-muted-foreground">Групи в ценоразписа</p>
          <ul className="space-y-0.5">
            {groups.map(({ id, label }) => (
              <li key={id}>
                <a href={"#" + id} onClick={onFollow}
                  className="block rounded-md px-3 py-2 text-sm leading-snug text-foreground/85 transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className={groups.length > 0 ? "border-t border-border/60 pt-4" : undefined}>
        <p className="px-3 pb-2 text-xs font-medium text-muted-foreground">Категории услуги</p>
        <ul className="space-y-0.5">
          {categories.map(({ slug, title }) => (
            <li key={slug}>
              <Link href={"/uslugi/" + slug + "#ceni"} onClick={onFollow} aria-current={slug === currentSlug ? "page" : undefined}
                className="flex items-center justify-between gap-2 rounded-md px-3 py-2 text-sm transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary aria-[current=page]:bg-secondary aria-[current=page]:font-semibold">
                <span>{title}</span>
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}

export function CatalogNavigation(props: CatalogNavigationProps) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);

  function closeMenu() {
    if (disclosure.current) disclosure.current.open = false;
  }

  return (
    <aside className="sticky top-20 z-20 self-start bg-background py-2 lg:top-24 lg:z-auto lg:bg-transparent lg:py-0">
      <div className="hidden max-h-[calc(100dvh-7rem)] overflow-y-auto overscroll-contain rounded-xl border border-border/60 bg-secondary/20 p-3 lg:block">
        <CatalogLinks {...props} />
      </div>
      <details ref={disclosure} className="group relative lg:hidden" onKeyDown={(event) => {
        if (event.key === "Escape" && event.currentTarget.open) {
          closeMenu();
          summary.current?.focus();
        }
      }}>
        <summary ref={summary} className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg border border-border/70 bg-secondary/35 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
          <List className="size-4 shrink-0" aria-hidden="true" />
          Категории и групи
          <ChevronDown className="ml-auto size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="absolute inset-x-0 top-full mt-2 max-h-[min(60dvh,26rem)] overflow-y-auto overscroll-contain rounded-xl border border-border bg-background p-3 shadow-lg">
          <CatalogLinks {...props} onFollow={closeMenu} />
        </div>
      </details>
    </aside>
  );
}
