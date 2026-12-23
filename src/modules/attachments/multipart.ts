import { ApiError } from "@/lib/api";

export async function readFormDataWithLimit(request: Request, maxBytes: number): Promise<FormData> {
  const contentType = request.headers.get("content-type") ?? "";
  const mediaType = contentType.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "multipart/form-data") {
    throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "上传接口只接受 multipart/form-data 请求");
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    if (!/^\d+$/.test(contentLengthHeader.trim())) {
      throw new ApiError(400, "INVALID_CONTENT_LENGTH", "请求正文长度无效");
    }
    if (Number(contentLengthHeader) > maxBytes) {
      throw new ApiError(413, "PAYLOAD_TOO_LARGE", "上传请求正文超过大小限制");
    }
  }

  if (!request.body) {
    throw new ApiError(400, "EMPTY_BODY", "上传请求正文不能为空");
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new ApiError(413, "PAYLOAD_TOO_LARGE", "上传请求正文超过大小限制");
    }
    chunks.push(value);
  }

  if (total === 0) {
    throw new ApiError(400, "EMPTY_BODY", "上传请求正文不能为空");
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return await new Response(body, { headers: { "content-type": contentType } }).formData();
  } catch {
    throw new ApiError(400, "INVALID_MULTIPART", "无法解析上传表单数据");
  }
}
