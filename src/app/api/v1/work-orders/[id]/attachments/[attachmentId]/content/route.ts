import { withApiLogging } from "@/lib/api";
import { openWorkOrderAttachment } from "@/modules/attachments/work-order-attachment-service";
import { requireCurrentUser } from "@/modules/auth/current-user";

type Context = { params: Promise<{ id: string; attachmentId: string }> };

function contentDisposition(originalName: string) {
  const encoded = encodeURIComponent(originalName)
    .replace(/'/g, "%27")
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29");
  return `inline; filename="attachment"; filename*=UTF-8''${encoded}`;
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApiLogging<Context>(async (_request, context) => {
  const actor = await requireCurrentUser();
  const { id, attachmentId } = await context.params;
  const result = await openWorkOrderAttachment(actor, id, attachmentId);
  return new Response(result.body, {
    status: 200,
    headers: {
      "Content-Type": result.attachment.mimeType,
      "Content-Length": String(result.attachment.sizeBytes),
      "Content-Disposition": contentDisposition(result.attachment.originalName),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
