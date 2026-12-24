import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getEnv } from "./env";

const globalForStorage = globalThis as unknown as { s3Client?: S3Client };

export function getStorageClient() {
  if (!globalForStorage.s3Client) {
    const env = getEnv();
    globalForStorage.s3Client = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      },
    });
  }
  return globalForStorage.s3Client;
}

export async function putPrivateObject(input: { key: string; body: Uint8Array; contentType: string }) {
  await getStorageClient().send(new PutObjectCommand({
    Bucket: getEnv().S3_BUCKET,
    Key: input.key,
    Body: input.body,
    ContentType: input.contentType,
    ContentLength: input.body.byteLength,
  }));
}

export async function deletePrivateObject(key: string) {
  await getStorageClient().send(new DeleteObjectCommand({
    Bucket: getEnv().S3_BUCKET,
    Key: key,
  }));
}

export async function createPrivateObjectSignedUrl(key: string, expiresInSeconds: number) {
  return getSignedUrl(
    getStorageClient(),
    new GetObjectCommand({ Bucket: getEnv().S3_BUCKET, Key: key }),
    { expiresIn: expiresInSeconds },
  );
}

export async function fetchPrivateObjectWithSignedUrl(key: string, expiresInSeconds: number) {
  const signedUrl = await createPrivateObjectSignedUrl(key, expiresInSeconds);
  const response = await fetch(signedUrl, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Private object fetch failed with status ${response.status}`);
  }
  return response;
}
