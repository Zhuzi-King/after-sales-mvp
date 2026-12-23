import { redirect } from "next/navigation";
import { getCurrentUser } from "@/modules/auth/current-user";
import { getHomePathForRole } from "@/modules/auth/navigation";

export default async function Home() {
  const user = await getCurrentUser();
  redirect(user ? getHomePathForRole(user.role) : "/report");
}
