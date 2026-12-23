export type SupportedImageType = {
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  extension: "jpg" | "png" | "webp";
};

function startsWithAscii(bytes: Uint8Array, offset: number, text: string) {
  if (bytes.length < offset + text.length) return false;
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[offset + index] !== text.charCodeAt(index)) return false;
  }
  return true;
}

function containsAscii(bytes: Uint8Array, start: number, text: string) {
  const first = text.charCodeAt(0);
  const limit = bytes.length - text.length;
  for (let index = start; index <= limit; index += 1) {
    if (bytes[index] !== first) continue;
    if (startsWithAscii(bytes, index, text)) return true;
  }
  return false;
}

function readUint32BE(bytes: Uint8Array, offset: number) {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function readUint32LE(bytes: Uint8Array, offset: number) {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

function isPng(bytes: Uint8Array) {
  if (bytes.length < 45) return false;
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let index = 0; index < signature.length; index += 1) {
    if (bytes[index] !== signature[index]) return false;
  }
  if (readUint32BE(bytes, 8) !== 13 || !startsWithAscii(bytes, 12, "IHDR")) return false;
  if (readUint32BE(bytes, 16) === 0 || readUint32BE(bytes, 20) === 0) return false;
  return containsAscii(bytes, 24, "IEND");
}

function isJpeg(bytes: Uint8Array) {
  if (bytes.length < 16) return false;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return false;
  const marker = bytes[3];
  if (marker < 0xc0 || marker > 0xfe || marker === 0xd8 || marker === 0xd9) return false;
  for (let index = bytes.length - 2; index >= 4; index -= 1) {
    if (bytes[index] === 0xff && bytes[index + 1] === 0xd9) return true;
  }
  return false;
}

function isWebp(bytes: Uint8Array) {
  if (bytes.length < 20) return false;
  if (!startsWithAscii(bytes, 0, "RIFF") || !startsWithAscii(bytes, 8, "WEBP")) return false;
  const riffSize = readUint32LE(bytes, 4);
  if (riffSize < 12 || riffSize + 8 > bytes.length) return false;
  if (!startsWithAscii(bytes, 12, "VP8 ") && !startsWithAscii(bytes, 12, "VP8L") && !startsWithAscii(bytes, 12, "VP8X")) {
    return false;
  }
  const chunkSize = readUint32LE(bytes, 16);
  return chunkSize > 0 && 20 + chunkSize <= bytes.length;
}

export function detectSupportedImageType(bytes: Uint8Array): SupportedImageType | null {
  if (isPng(bytes)) return { mimeType: "image/png", extension: "png" };
  if (isJpeg(bytes)) return { mimeType: "image/jpeg", extension: "jpg" };
  if (isWebp(bytes)) return { mimeType: "image/webp", extension: "webp" };
  return null;
}
