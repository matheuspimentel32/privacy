/** Prepara o ambiente local: só os baldes de arquivos. Não cria pessoa, grupo nem departamento. Recusa rodar fora de DEV. */
import { CreateBucketCommand, HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { loadEnv } from '../src/core/env.js';

const env = loadEnv();
if (env.APP_ENV !== 'DEV') throw new Error('Comando exclusivo de desenvolvimento');
const s3 = new S3Client({ region: env.S3_REGION, endpoint: env.S3_ENDPOINT, forcePathStyle: true, maxAttempts: 10, credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY } });
for (const [Bucket, locked] of [[env.S3_BUCKET, false], [env.AUDIT_BUCKET, true]] as const) {
  try { await s3.send(new HeadBucketCommand({ Bucket })); } catch { await s3.send(new CreateBucketCommand({ Bucket, ObjectLockEnabledForBucket: locked })); }
}
process.stdout.write('Ambiente de desenvolvimento pronto.\n');
