import { withApiLogging } from "@/lib/api";
import { requireCurrentUser } from "@/modules/auth/current-user";

export const GET = withApiLogging(async () => {
  const user = await requireCurrentUser();
  return Response.json({
    user: {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      workerType: user.workerType,
    },
  });
});
