import { withApiLogging } from "@/lib/api";

export const GET = withApiLogging(async (_request, _context, { requestId }) => {
  return Response.json({ status: "ok", requestId });
});
