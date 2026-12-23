import { notFound } from "next/navigation";
import { PlannedPage } from "@/components/PlannedPage";
import { getMobilePage } from "@/modules/auth/navigation";
import { requireMobilePage } from "@/modules/auth/page-guards";

type Context = { params: Promise<{ section: string[] }> };

export default async function MobilePlannedPage({ params }: Context) {
  await requireMobilePage();
  const { section } = await params;
  const page = getMobilePage(`/m/${section.join("/")}`);
  if (!page || page.plannedTask === null) notFound();

  return <PlannedPage label={page.label} description={page.description} task={page.plannedTask} />;
}
