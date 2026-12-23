import { auth } from "../../auth";
import { ApiError } from "../../lib/api";
import { getSessionUser } from "./service";

export async function getCurrentUser() {
  const session = await auth();
  const user = session?.user;
  if (!user?.id) return null;
  return getSessionUser(user.id, user.sessionVersion);
}

export async function requireCurrentUser() {
  const user = await getCurrentUser();
  if (!user) {
    throw new ApiError(401, "UNAUTHENTICATED", "请先登录或重新登录");
  }
  return user;
}
