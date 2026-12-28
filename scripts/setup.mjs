// Cria o .env local com segredos aleatórios. Não sobrescreve um arquivo existente.
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
const file = new URL('../.env', import.meta.url);
if (existsSync(file)) { console.log('.env já existe. Nada foi alterado.'); process.exit(0); }
const s = (n = 24) => randomBytes(n).toString('hex'), owner = s(), app = s(), db = 5442, s3 = 8343;
writeFileSync(file, `# Gerado por scripts/setup.mjs. Só para desenvolvimento local.
COMPOSE_PROJECT_NAME=csd-privacy
DB_PORT=${db}
DB_OWNER_PASSWORD=${owner}
DB_APP_PASSWORD=${app}
S3_PORT=${s3}
APP_ENV=DEV
APP_BASE_URL=http://localhost:5173
PORT=3100
LOG_LEVEL=info
DATABASE_URL=postgresql://csd_app:${app}@127.0.0.1:${db}/csd_privacy
MIGRATION_DATABASE_URL=postgresql://csd_owner:${owner}@127.0.0.1:${db}/csd_privacy
APP_DB_USER=csd_app
CONFIG_ENCRYPTION_KEY=k1:${randomBytes(32).toString('base64')}
SESSION_SECRET=${s(32)}
BREAKGLASS_ENABLED=true
BREAKGLASS_ADR_REF=0007
S3_ENDPOINT=http://127.0.0.1:${s3}
S3_REGION=us-east-1
S3_BUCKET=csd-privacy-files
AUDIT_BUCKET=csd-privacy-audit
S3_ACCESS_KEY_ID=${s(10)}
S3_SECRET_ACCESS_KEY=${s(20)}
DEV_IDP_URL=http://127.0.0.1:4100
`, { mode: 0o600 });
console.log('.env criado com segredos aleatórios.');
