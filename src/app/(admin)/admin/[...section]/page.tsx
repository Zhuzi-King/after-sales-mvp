import { notFound } from "next/navigation";
import { PlannedPage } from "@/components/PlannedPage";
import { getVisibleBackendItem } from "@/modules/auth/navigation";
import { requireBackendPage } from "@/modules/auth/page-guards";

type Context = { params: Promise<{ section: string[] }> };

export default async function AdminPlannedPage({ params }: Context) {
  const user = await requireBackendPage();
  const { section } = await params;
  const item = getVisibleBackendItem(user.role, `/admin/${section.join("/")}`);
  if (!item) notFound();

  return (
    <PlannedPage
      label={item.label}
      description={item.description}
      task={item.plannedTask ?? "后续阶段"}
    />
  );
}
