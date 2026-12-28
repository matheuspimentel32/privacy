import { Inject, Injectable } from '@nestjs/common';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { ENV, type Env } from '../core/env.js';

@Injectable()
export class Storage {
  private readonly s3: S3Client;
  constructor(@Inject(ENV) private readonly env: Env) {
    this.s3 = new S3Client({
      region: env.S3_REGION, maxAttempts: 3, requestHandler: { requestTimeout: 30_000, connectionTimeout: 5_000 } as never,
      // Sem chave configurada, usa a identidade da própria instância (AWS).
      ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT, forcePathStyle: true } : {}),
      ...(env.S3_ACCESS_KEY_ID ? { credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY } } : {}),
    });
  }
  async put(key: string, body: Buffer, mime: string): Promise<void> { await this.s3.send(new PutObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key, Body: body, ContentType: mime })); }
  async get(key: string): Promise<Buffer> { const r = await this.s3.send(new GetObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key })); return Buffer.from(await r.Body!.transformToByteArray()); }
  async remove(key: string): Promise<void> { await this.s3.send(new DeleteObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key })); }
  /** Cópia da trilha com Object Lock: nem o administrador da conta apaga antes do prazo. */
  async putLocked(key: string, body: Buffer, until: Date): Promise<void> {
    await this.s3.send(new PutObjectCommand({ Bucket: this.env.AUDIT_BUCKET, Key: key, Body: body, ContentType: 'application/x-ndjson', ObjectLockMode: 'COMPLIANCE', ObjectLockRetainUntilDate: until, ChecksumAlgorithm: 'SHA256' }));
  }
}
