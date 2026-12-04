import { revalidatePath } from "next/cache";

export function revalidateCatalog(categoryId?: string) {
  revalidatePath("/admin/services");
  if (categoryId) revalidatePath("/admin/services/" + categoryId);
  revalidatePath("/uslugi");
  revalidatePath("/uslugi/[slug]", "page");
  revalidatePath("/uslugi/[slug]/[service]", "page");
  revalidatePath("/uslugi/boyadisvane-na-kosa-varna");
  revalidatePath("/uslugi/kichuri-varna");
  revalidatePath("/uslugi/balayazh-varna");
  revalidatePath("/uslugi/pochistvane-na-litse-varna");
  revalidatePath("/uslugi/kola-maska-varna");
  revalidatePath("/uslugi/vezhdi-i-migli-varna");
  revalidatePath("/");
  revalidatePath("/zapazi-chas");
}
