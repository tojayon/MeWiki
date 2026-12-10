import { describe, expect, it, vi } from "vitest";
import { GetObjectCommand, HeadBucketCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { Readable } from "node:stream";
import { S3ObjectStorage } from "./researchObjectStorage.ts";

const config = {
  endpoint: "https://objects.example.test",
  region: "us-east-1",
  bucket: "private-library",
  prefix: "mewiki/attachments",
  forcePathStyle: false,
  accessKeyId: "private-access",
  secretAccessKey: "private-secret",
};

describe("S3-compatible attachment storage", () => {
  it("checks the configured private bucket without exposing credentials", async () => {
    const send = vi.fn().mockResolvedValue({});
    const storage = new S3ObjectStorage(config, { send } as never);
    await storage.checkConnection();
    expect(send.mock.calls[0][0]).toBeInstanceOf(HeadBucketCommand);
    expect(send.mock.calls[0][0].input).toEqual({ Bucket: config.bucket });
  });

  it("uses content hashes under a configured prefix and verifies object metadata", async () => {
    const send = vi.fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ ContentLength: 7, Metadata: { sha256: "a".repeat(64) } });
    const storage = new S3ObjectStorage(config, { send } as never);
    await storage.put("a".repeat(64), Readable.from(["content"]), { size: 7, mimeType: "image/png" });
    expect(send.mock.calls[0][0]).toBeInstanceOf(PutObjectCommand);
    expect(send.mock.calls[0][0].input).toMatchObject({
      Bucket: config.bucket,
      Key: "mewiki/attachments/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      ContentLength: 7,
      ContentType: "image/png",
      Metadata: { sha256: "a".repeat(64) },
    });
    await expect(storage.verify("a".repeat(64), { size: 7, sha256: "a".repeat(64) })).resolves.toBe(true);
    expect(send.mock.calls[1][0]).toBeInstanceOf(HeadObjectCommand);
  });

  it("streams original bytes from the bucket and rejects a mismatched digest", async () => {
    const body = Readable.from(["large ", "asset"]);
    const send = vi.fn().mockResolvedValue({ Body: body, ContentLength: 11, ContentType: "application/pdf" });
    const storage = new S3ObjectStorage(config, { send } as never);
    const result = await storage.get("b".repeat(64));
    expect(send.mock.calls[0][0]).toBeInstanceOf(GetObjectCommand);
    expect(result).toMatchObject({ size: 11, mimeType: "application/pdf" });
    const chunks: Buffer[] = [];
    for await (const chunk of result.stream) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks).toString()).toBe("large asset");
    expect(await storage.verify("b".repeat(64), { size: 11, sha256: "b".repeat(64) })).toBe(false);
  });
});
