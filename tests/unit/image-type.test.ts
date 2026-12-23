import { describe, expect, it } from "vitest";
import { detectSupportedImageType } from "../../src/modules/attachments/image-type";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function makeJpeg(payload: number[] = [0x00, 0x00, 0x00, 0x00]) {
  return Uint8Array.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10,
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    ...payload,
    0xff, 0xd9,
  ]);
}

function makeWebp() {
  const chunk = Uint8Array.from([
    0x56, 0x50, 0x38, 0x20,
    0x0a, 0x00, 0x00, 0x00,
    0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a,
  ]);
  const bytes = new Uint8Array(12 + chunk.length);
  bytes.set(Buffer.from("RIFF"), 0);
  new DataView(bytes.buffer).setUint32(4, bytes.length - 8, true);
  bytes.set(Buffer.from("WEBP"), 8);
  bytes.set(chunk, 12);
  return bytes;
}

describe("supported public image type detection", () => {
  it("detects JPEG, PNG and WebP by their real file content", () => {
    expect(detectSupportedImageType(PNG_1X1)).toEqual({ mimeType: "image/png", extension: "png" });
    expect(detectSupportedImageType(makeJpeg())).toEqual({ mimeType: "image/jpeg", extension: "jpg" });
    expect(detectSupportedImageType(makeWebp())).toEqual({ mimeType: "image/webp", extension: "webp" });
  });

  it("rejects disguised text, archives and other image formats", () => {
    expect(detectSupportedImageType(Buffer.from("this is not an image"))).toBeNull();
    expect(detectSupportedImageType(Buffer.from("<html><script>alert(1)</script></html>"))).toBeNull();
    expect(detectSupportedImageType(Buffer.from("GIF89a\u0001\u0000\u0001\u0000"))).toBeNull();
    expect(detectSupportedImageType(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x00, 0x00]))).toBeNull();
    expect(detectSupportedImageType(Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>"))).toBeNull();
  });

  it("rejects truncated or malformed containers", () => {
    expect(detectSupportedImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]))).toBeNull();
    expect(detectSupportedImageType(Uint8Array.from([...makeJpeg()].slice(0, -2)))).toBeNull();
    expect(detectSupportedImageType(PNG_1X1.subarray(0, 24))).toBeNull();
    const badPng = Uint8Array.from(PNG_1X1);
    badPng.fill(0, 16, 20);
    expect(detectSupportedImageType(badPng)).toBeNull();
    expect(detectSupportedImageType(Buffer.from("RIFF\u0010\u0000\u0000\u0000AVI LIST"))).toBeNull();
  });
});
