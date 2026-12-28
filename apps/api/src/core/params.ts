import { Inject, Injectable } from '@nestjs/common';
import { DEFAULT_PARAMETERS, PARAMETERS, type ParameterKey, type Parameters } from '@csd/shared';
import { Db, type Tx } from './db.js';
import { ENV, type Env } from './env.js';

@Injectable()
export class Params {
  constructor(@Inject(Db) private readonly db: Db, @Inject(ENV) private readonly env: Env) {}
  /** As variáveis de ambiente valem até a primeira alteração feita pela tela. */
  defaults<K extends ParameterKey>(key: K): Parameters[K] {
    if (key !== 'security') return DEFAULT_PARAMETERS[key];
    const e = this.env;
    return { ...DEFAULT_PARAMETERS.security, idleMinutes: e.SESSION_IDLE_TIMEOUT_MIN, absoluteMinutes: e.SESSION_ABSOLUTE_TIMEOUT_MIN,
      revalidateMinutes: e.SESSION_REVALIDATE_INTERVAL_MIN, reauthMinutes: e.REAUTH_WINDOW_MIN } as Parameters[K];
  }
  async get<K extends ParameterKey>(key: K, tx: Tx = this.db.client): Promise<Parameters[K]> { return (await this.withVersion(key, tx)).value; }
  async withVersion<K extends ParameterKey>(key: K, tx: Tx = this.db.client): Promise<{ value: Parameters[K]; version: number }> {
    const row = await tx.parameter.findUnique({ where: { key } });
    if (!row) return { value: this.defaults(key), version: 0 };
    const merged = PARAMETERS[key].safeParse({ ...this.defaults(key), ...(row.value as object) });
    return { value: (merged.success ? merged.data : this.defaults(key)) as Parameters[K], version: row.version };
  }
}
