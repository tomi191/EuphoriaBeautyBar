import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Plus } from "lucide-react";
import { db, schema } from "@/lib/db";
import { eq } from "drizzle-orm";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/admin/page-header";
import { ServiceItemForm } from "@/components/admin/service-item-form";
import { PriceListImport } from "@/components/admin/price-list-import";
import { ServiceImageDialog } from "@/components/admin/service-image-dialog";
import { BulkServiceImages } from "@/components/admin/bulk-service-images";
import { getBundledServiceImages, getServiceImages } from "@/lib/images/service-image-storage";
import { serviceImageFor } from "@/lib/booking/length-icon";
import { DeleteButton } from "@/components/admin/delete-button";
import { ServiceSelection, SelectService, SelectAllServices } from "@/components/admin/service-selection";
import { deleteServiceItem } from "@/lib/actions/service-items";
import { formatAmount } from "@/lib/booking/price";

export const maxDuration = 120;

interface Params {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ edit?: string }>;
}

function durLabel(min: number): string {
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} ч ${m} мин` : `${h} ч`;
}

export default async function CategoryEditPage({ params, searchParams }: Params) {
  const { id } = await params;
  const { edit } = await searchParams;
  const category = await db.query.serviceCategories.findFirst({ where: (c, { eq }) => eq(c.id, id) });
  if (!category) notFound();

  const [items, images, campaignLinks, bundledImages] = await Promise.all([
    db.query.serviceItems.findMany({
      where: (i, { eq }) => eq(i.categoryId, id),
      orderBy: (i, { asc }) => [asc(i.groupTitle), asc(i.sortOrder)],
    }),
    getServiceImages(),
    db.selectDistinct({ id: schema.campaignServices.serviceItemId })
      .from(schema.campaignServices)
      .innerJoin(schema.serviceItems, eq(schema.serviceItems.id, schema.campaignServices.serviceItemId))
      .where(eq(schema.serviceItems.categoryId, id)),
    getBundledServiceImages().catch(() => new Set<string>()),
  ]);
  const catalogImage = (item: (typeof items)[number]) => {
    const path = serviceImageFor(item.name, item.groupTitle);
    return images[item.id] ?? (path && bundledImages.has(path) ? path : null);
  };
  const missingImages = items.filter((item) => !catalogImage(item)).map(({ id, name }) => ({ id, name }));
  const restrictedIds = new Set(campaignLinks.map((item) => item.id));
  const showTiming = category.slug !== "kozmetika";
  const selectionItems = items.map((item) => ({
    id: item.id, canDelete: !restrictedIds.has(item.id), visible: item.bookableOnline,
  }));
  const priceRows = items.map(({ id, name, groupTitle, price, priceMax, priceFrom, currency, bookableOnline }) =>
    ({ id, name, groupTitle, price, priceMax, priceFrom, currency, bookableOnline }));

  const groupTitles = Array.from(new Set(items.map((i) => i.groupTitle)));

  return (
    <>
      <Link href="/admin/services" className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Към категориите
      </Link>

      <PageHeader
        title={category.title}
        subtitle={`${items.length} услуги · на сайта: /uslugi/${category.slug}`}
        action={
          <div className="flex flex-wrap gap-2">
            <PriceListImport categoryId={category.id} items={priceRows} groups={groupTitles} showTiming={showTiming} />
            <BulkServiceImages categoryId={category.id} items={missingImages} />
            <ServiceItemForm
              categoryId={category.id}
              groupTitles={groupTitles}
              showTiming={showTiming}
              trigger={
                <Button className="bg-foreground text-background hover:bg-foreground/90">
                  <Plus className="size-4" /> Нова услуга
                </Button>
              }
            />
          </div>
        }
      />

      <ServiceSelection categoryId={category.id} categoryTitle={category.title} items={selectionItems}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10"><SelectAllServices /></TableHead>
              <TableHead>Група</TableHead>
              <TableHead className="min-w-44">Услуга</TableHead>
              <TableHead>Цена</TableHead>
              {showTiming && <TableHead>Времетраене</TableHead>}
              <TableHead>Описание</TableHead>
              <TableHead className="text-right whitespace-nowrap sticky right-0 z-[1] bg-background">Действия</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((i) => {
              const del = deleteServiceItem.bind(null, i.id);
              return (
                <TableRow key={i.id} className="group">
                  <TableCell><SelectService id={i.id} name={i.name} /></TableCell>
                  <TableCell className="whitespace-normal text-xs uppercase tracking-wider text-muted-foreground">{i.groupTitle}</TableCell>
                  <TableCell className="min-w-44 whitespace-normal font-medium">
                    <div className="flex items-center gap-2">
                      {images[i.id] && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={images[i.id]} alt="" loading="lazy" className="size-9 shrink-0 rounded-md object-cover" />
                      )}
                      <span>
                        {i.name}
                        {!i.bookableOnline && <span className="block text-xs font-normal text-muted-foreground">Скрита от сайта</span>}
                        {restrictedIds.has(i.id) && <span className="block text-xs font-normal text-muted-foreground">Свързана с промоция</span>}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="font-display text-base font-medium">
                    {i.priceFrom && <span className="text-xs text-muted-foreground">от </span>}
                    {formatAmount(i.price)}
                    {i.priceMax && <span className="text-muted-foreground">–{formatAmount(i.priceMax)}</span>}
                    <span className="ml-1 text-xs text-muted-foreground">{i.currency}</span>
                  </TableCell>
                  {showTiming && <TableCell className="whitespace-nowrap text-sm">
                    {durLabel(i.durationMin)}
                    <span className="block text-[11px] text-muted-foreground">
                      {i.processingMin > 0
                        ? `${i.activeMin} акт. + ${i.processingMin} престой`
                        : i.bufferMin > 0
                          ? `+${i.bufferMin} мин буфер`
                          : "без буфер"}
                    </span>
                  </TableCell>}
                  <TableCell className="max-w-xs">
                    <p className="truncate text-xs text-muted-foreground" title={i.description ?? undefined}>{i.description ?? "-"}</p>
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap sticky right-0 z-[1] bg-background group-hover:bg-[color-mix(in_oklab,var(--muted)_50%,var(--background))] shadow-[-10px_0_10px_-10px_rgba(0,0,0,0.18)] lg:shadow-none">
                    <div className="flex justify-end gap-1">
                      <ServiceImageDialog serviceId={i.id} name={i.name} currentImage={catalogImage(i)} />
                      <ServiceItemForm
                        categoryId={category.id}
                        groupTitles={groupTitles}
                        showTiming={showTiming}
                        initial={i}
                        defaultOpen={edit === i.id}
                        trigger={<Button variant="outline" size="sm">Редакция</Button>}
                      />
                      {!restrictedIds.has(i.id) && <DeleteButton action={del} />}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
            {items.length === 0 && (
              <TableRow>
                <TableCell colSpan={showTiming ? 7 : 6} className="py-12 text-center text-muted-foreground">
                  Все още няма услуги в тази категория.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </ServiceSelection>
    </>
  );
}
