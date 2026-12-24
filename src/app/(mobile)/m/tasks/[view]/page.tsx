import { notFound } from "next/navigation";
import { requireMobilePage } from "@/modules/auth/page-guards";
import { getMobileTaskBoard } from "@/modules/work-orders/mobile-task-service";
import { parseMobileTaskBucket } from "@/modules/work-orders/mobile-tasks";
import { MobileTaskList } from "../MobileTaskList";

type Context = { params: Promise<{ view: string }> };

export default async function MobileTaskViewPage({ params }: Context) {
  const user = await requireMobilePage();
  const { view } = await params;
  const bucket = parseMobileTaskBucket(view);
  if (!bucket) notFound();
  const board = await getMobileTaskBoard(user, bucket);
  return <MobileTaskList board={board} />;
}
