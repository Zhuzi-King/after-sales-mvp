export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { assertValidEnv } = await import("./lib/env");
    const { logger } = await import("./lib/logger");
    assertValidEnv();
    logger.info("environment validated");
  }
}
