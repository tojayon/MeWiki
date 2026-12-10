import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import type { ObjectStorageConfiguration } from "../src/domain/researchObjectStorage.ts";

export interface ObjectStorageClient {
  send(command: unknown): Promise<any>;
}

export interface ObjectStorageContent {
  stream: Readable;
  size: number;
  mimeType: string;
}

export class S3ObjectStorage {
  private readonly client: ObjectStorageClient;
  private readonly configuration: ObjectStorageConfiguration;
  private readonly prefix: string;
  private readonly ownsClient: boolean;

  constructor(configuration: ObjectStorageConfiguration, client?: ObjectStorageClient) {
    this.configuration = configuration;
    this.prefix = configuration.prefix ? configuration.prefix + "/" : "";
    this.ownsClient = !client;
    this.client = client ?? new S3Client({
      endpoint: configuration.endpoint,
      region: configuration.region,
      forcePathStyle: configuration.forcePathStyle,
      credentials: {
        accessKeyId: configuration.accessKeyId,
        secretAccessKey: configuration.secretAccessKey,
      },
      maxAttempts: 3,
    });
  }

  destroy() {
    if (this.ownsClient && "destroy" in this.client) (this.client as S3Client).destroy();
  }

  private key(id: string) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("附件标识无效。");
    return this.prefix + id;
  }

  async checkConnection() {
    await this.client.send(new HeadBucketCommand({ Bucket: this.configuration.bucket }));
  }

  async checkAccess() {
    await this.checkConnection();
    const key = this.prefix + ".mewiki-check/" + randomUUID();
    const probe = Buffer.from("MeWiki S3 connection check");
    let uploaded = false;
    try {
      await this.client.send(new PutObjectCommand({ Bucket: this.configuration.bucket, Key: key, Body: probe, ContentLength: probe.length }));
      uploaded = true;
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.configuration.bucket, Key: key }));
      if (head.ContentLength !== probe.length) throw new Error();
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.configuration.bucket, Key: key }));
      const bytes = await result.Body?.transformToByteArray?.();
      if (!bytes || Buffer.compare(Buffer.from(bytes), probe) !== 0) throw new Error();
    } catch {
      throw new Error("无法读写此对象存储桶，请检查 endpoint、区域、桶名和密钥权限。");
    } finally {
      if (uploaded) await this.client.send(new DeleteObjectCommand({ Bucket: this.configuration.bucket, Key: key })).catch(() => {});
    }
  }

  async put(id: string, body: Readable, metadata: { size: number; mimeType: string }) {
    try { await this.client.send(new PutObjectCommand({
      Bucket: this.configuration.bucket,
      Key: this.key(id),
      Body: body,
      ContentLength: metadata.size,
      ContentType: metadata.mimeType,
      Metadata: { sha256: id },
    })); } catch { throw new Error("对象存储写入失败，请检查桶权限和网络连接。"); }
  }

  async verify(id: string, expected: { size: number; sha256: string }): Promise<boolean> {
    try {
      const result = await this.client.send(new HeadObjectCommand({ Bucket: this.configuration.bucket, Key: this.key(id) }));
      return result.ContentLength === expected.size && result.Metadata?.sha256 === expected.sha256;
    } catch (error) {
      if ((error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode === 404) return false;
      throw new Error("云端附件暂时无法验证，请检查对象存储设置。");
    }
  }

  async get(id: string): Promise<ObjectStorageContent> {
    try {
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.configuration.bucket, Key: this.key(id) }));
      if (!result.Body || typeof result.Body.pipe !== "function" || !Number.isSafeInteger(result.ContentLength))
        throw new Error("云端附件响应格式无效。");
      return { stream: result.Body as Readable, size: result.ContentLength, mimeType: result.ContentType ?? "application/octet-stream" };
    } catch {
      throw new Error("云端附件暂时不可用，请检查存储桶权限或恢复附件。");
    }
  }

  async delete(id: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.configuration.bucket, Key: this.key(id) }));
  }
}
