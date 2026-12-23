import { withApiLogging } from "@/lib/api";
import { getEnv } from "@/lib/env";
import { getPrismaClient } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApiLogging(async (_request, _context, { requestId }) => {
  getEnv();
  await getPrismaClient().$queryRaw`SELECT 1`;
  return Response.json({ status: "ok", checks: { database: "up" }, requestId });
});
