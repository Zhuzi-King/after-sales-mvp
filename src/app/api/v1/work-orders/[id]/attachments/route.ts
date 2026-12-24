import { ApiError, withApiLogging } from "@/lib/api";
import { readFormDataWithLimit } from "@/modules/attachments/multipart";
import { uploadWorkOrderServiceAttachment } from "@/modules/attachments/work-order-attachment-service";
import { getWorkOrderAttachmentConfig } from "@/modules/attachments/work-order-attachments";
import { requireUserPermission } from "@/modules/auth/roles";

type Context = { params: Promise<{ id: string }> };

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withApiLogging<Context>(async (request, context) => {
  const actor = await requireUserPermission("work-orders:operate");
  const { id } = await context.params;
  const config = getWorkOrderAttachmentConfig();
  const formData = await readFormDataWithLimit(request, config.maxRequestBytes);
  const photos = formData.getAll("photo");
  const keys = formData.getAll("idempotencyKey");
  if (photos.length !== 1 || typeof photos[0] === "string") {
    throw new ApiError(400, "INVALID_INPUT", "每次只能上传一张现场照片");
  }
  if (keys.length !== 1 || typeof keys[0] !== "string" || !keys[0].trim()) {
    throw new ApiError(400, "INVALID_INPUT", "缺少照片上传幂等键");
  }
  const result = await uploadWorkOrderServiceAttachment(actor, id, {
    file: photos[0],
    idempotencyKey: keys[0].trim(),
  });
  return Response.json(result, {
    status: result.created ? 201 : 200,
    headers: { "Cache-Control": "no-store" },
  });
});
