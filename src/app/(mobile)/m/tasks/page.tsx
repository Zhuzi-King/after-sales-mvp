import { requireMobilePage } from "@/modules/auth/page-guards";
import { getMobileTaskBoard } from "@/modules/work-orders/mobile-task-service";
import { MobileTaskList } from "./MobileTaskList";

export default async function MobileTasksPage() {
  const user = await requireMobilePage();
  const board = await getMobileTaskBoard(user, "all");
  return <MobileTaskList board={board} />;
}
