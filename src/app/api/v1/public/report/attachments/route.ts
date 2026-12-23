import { ApiError, withApiLogging } from "@/lib/api";
import { readFormDataWithLimit } from "@/modules/attachments/multipart";
import { getPublicUploadConfig } from "@/modules/attachments/public-upload-config";
import { enforcePublicUploadRateLimit, uploadPublicReportPhotos } from "@/modules/attachments/public-upload-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withApiLogging(async (request) => {
  const config = getPublicUploadConfig();
  await enforcePublicUploadRateLimit(request.headers, config);
  const formData = await readFormDataWithLimit(request, config.maxRequestBytes);
  const entries = formData.getAll("photos");
  if (entries.some((entry) => typeof entry === "string")) {
    throw new ApiError(400, "INVALID_INPUT", "照片字段必须是文件");
  }
  const result = await uploadPublicReportPhotos(entries as File[], config);
  return Response.json(result, {
    status: 201,
    headers: { "Cache-Control": "no-store" },
  });
});
