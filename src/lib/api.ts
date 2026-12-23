import { randomUUID } from "node:crypto";
import type { Logger } from "pino";
import { ZodError } from "zod";
import { logger } from "./logger";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers?: Record<string, string>,
  ) {
    super(message);
  }
}

type RequestLogContext = {
  requestId: string;
  log: Logger;
};

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new ApiError(400, "INVALID_JSON", "请求正文必须是有效 JSON");
  }
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  requestId: string,
  details?: unknown,
  headers?: Record<string, string>,
) {
  return Response.json(
    { error: { code, message, requestId, ...(details ? { details } : {}) } },
    { status, headers: { "x-request-id": requestId, ...headers } },
  );
}

export function withApiLogging<Context = unknown>(
  handler: (
    request: Request,
    context: Context,
    requestContext: RequestLogContext,
  ) => Promise<Response> | Response,
) {
  return async (request: Request, context: Context) => {
    const incomingId = request.headers.get("x-request-id");
    const requestId = incomingId && /^[A-Za-z0-9._:-]{1,64}$/.test(incomingId) ? incomingId : randomUUID();
    const url = new URL(request.url);
    const log = logger.child({ requestId, method: request.method, path: url.pathname });
    const startedAt = performance.now();

    try {
      const response = await handler(request, context, { requestId, log });
      response.headers.set("x-request-id", requestId);
      log.info({ status: response.status, durationMs: Math.round(performance.now() - startedAt) }, "request completed");
      return response;
    } catch (error) {
      const durationMs = Math.round(performance.now() - startedAt);
      if (error instanceof ApiError) {
        log.warn({ status: error.status, code: error.code, durationMs }, "request rejected");
        return errorResponse(error.status, error.code, error.message, requestId, undefined, error.headers);
      }
      if (error instanceof ZodError) {
        log.warn({ status: 400, durationMs }, "request validation failed");
        return errorResponse(400, "INVALID_INPUT", "请求参数校验失败", requestId, error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })));
      }
      log.error({ err: error, durationMs }, "request failed");
      return errorResponse(500, "INTERNAL_ERROR", "服务器内部错误", requestId);
    }
  };
}
