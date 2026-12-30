import { Inject, Injectable } from '@nestjs/common';
import { DEFAULT_MATRIX, DEFAULT_PARAMETERS, fold, PARAMETERS, type ParameterKey } from '@csd/shared';
import { diff } from '../core/audit.js';
import { actor } from '../core/context.js';
import { canonical, CryptoService, sha256 } from '../core/crypto.js';
import { Db, LOCKS, lock, type Prisma, type Tx } from '../core/db.js';
import { invalid, refuse } from '../core/errors.js';
import { currentMatrix } from '../dpia/dpia.service.js';

type Rows = Record<string, unknown>[];
const CONFIG = ['optionList', 'optionItem', 'customField', 'fieldConfig', 'stepLabel', 'parameter', 'riskMatrixVersion'] as const;
const RECORDS = ['department', 'process', 'activity', 'activityOption', 'activityTransfer', 'activityReview', 'dpia', 'dpiaOption', 'dpiaDecision', 'subjectRequest', 'subjectInteraction', 'customValue'] as const;
type Table = (typeof CONFIG)[number] | (typeof RECORDS)[number];
/** Muda quando a estrutura das tabelas copiadas muda. A cópia de outra versão é recusada. */
const VERSION = 5;
interface Backup { format: 'csd-privacy'; version: number; kind: 'full' | 'config'; createdAt: string; author: number | null; data: Partial<Record<Table, Rows>>; keyId: string; hmac: string }
interface Delegate { findMany(a?: unknown): Promise<Rows>; createMany(a: { data: Rows; skipDuplicates?: boolean }): Promise<unknown>; deleteMany(): Promise<unknown>; count(): Promise<number> }
const table = (tx: Tx, t: Table): Delegate => tx[t] as unknown as Delegate;
const ORDER: Partial<Record<Table, object>> = { activityOption: [{ activityId: 'asc' }, { field: 'asc' }, { position: 'asc' }], activityTransfer: [{ activityId: 'asc' }, { itemId: 'asc' }], dpiaOption: [{ dpiaId: 'asc' }, { field: 'asc' }, { position: 'asc' }], optionList: { key: 'asc' }, parameter: { key: 'asc' }, stepLabel: { module: 'asc' }, fieldConfig: [{ module: 'asc' }, { field: 'asc' }] };
/** Tabelas com numeração própria, reposicionada depois de restaurar. */
const SERIAL: [string, string][] = [['optionItem', 'option_item'], ['customField', 'custom_field'], ['riskMatrixVersion', 'risk_matrix_version'], ['department', 'department'], ['process', 'process'], ['activity', 'activity'], ['activityReview', 'activity_review'], ['dpia', 'dpia'], ['dpiaDecision', 'dpia_decision'], ['subjectRequest', 'subject_request'], ['subjectInteraction', 'subject_interaction'], ['customValue', 'custom_value']];

/** Não substitui o backup do banco. Não leva trilha, usuários, sessões, perfis, SSO nem segredos. */
@Injectable()
export class BackupService {
  constructor(@Inject(Db) private readonly db: Db, @Inject(CryptoService) private readonly crypto: CryptoService) {}

  private async collect(kind: 'full' | 'config', tx: Tx): Promise<Backup['data']> {
    const out: Backup['data'] = {};
    for (const t of kind === 'full' ? [...CONFIG, ...RECORDS] : CONFIG) out[t] = await table(tx, t).findMany({ orderBy: ORDER[t] ?? { id: 'asc' } });
    return JSON.parse(JSON.stringify(out)) as Backup['data'];
  }
  async build(kind: 'full' | 'config', author: number | null): Promise<Buffer> {
    const data = await this.db.client.$transaction((tx) => this.collect(kind, tx), { isolationLevel: 'RepeatableRead', timeout: 60_000 });
    const body = { format: 'csd-privacy' as const, version: VERSION, kind, createdAt: new Date().toISOString(), author, data };
    return Buffer.from(JSON.stringify({ ...body, ...this.crypto.sign(canonical(body)) }));
  }
  private open(raw: unknown): Backup {
    if (!Buffer.isBuffer(raw) || !raw.length) throw refuse('BACKUP_INVALID');
    let b: Backup;
    try { b = JSON.parse(raw.toString('utf8')) as Backup; } catch { throw refuse('BACKUP_INVALID'); }
    if (!b || typeof b !== 'object' || typeof b.keyId !== 'string' || typeof b.hmac !== 'string') throw refuse('BACKUP_INVALID');
    const { keyId, hmac, ...body } = b;
    // Assinatura antes de qualquer outra leitura do conteúdo.
    if (!this.crypto.verify(canonical(body), keyId, hmac)) throw refuse('BACKUP_SIGNATURE');
    if (b.format !== 'csd-privacy' || b.version !== VERSION || !['full', 'config'].includes(b.kind)) throw refuse('BACKUP_VERSION');
    const expected: readonly string[] = b.kind === 'full' ? [...CONFIG, ...RECORDS] : CONFIG;
    if (!b.data || Object.keys(b.data).length !== expected.length || expected.some((t) => !Array.isArray(b.data[t as Table]))) throw refuse('BACKUP_INVALID');
    return b;
  }
  async preview(raw: unknown) {
    const b = this.open(raw), changes: { table: string; current: number; file: number }[] = [];
    for (const t of Object.keys(b.data) as Table[]) if (t !== 'optionList') changes.push({ table: t, current: await table(this.db.client, t).count(), file: b.data[t]!.length });
    const deps = new Set((b.data.department ?? []).map((d) => `${String(d.id)}|${String(d.nameKey)}`));
    const lost = b.kind === 'full' ? (await this.db.client.groupDepartment.findMany({ include: { department: true } })).filter((g) => !deps.has(`${g.departmentId}|${g.department.nameKey}`)).map((g) => g.name) : [];
    await this.db.log({ module: 'admin', action: 'backup_checked', after: { kind: b.kind, createdAt: b.createdAt, file: sha256(raw as Buffer) }, severity: 5 });
    return { kind: b.kind, createdAt: b.createdAt, changes, groupsLost: lost };
  }
  async restore(raw: unknown, confirmation: string): Promise<{ kind: string }> {
    if (confirmation !== 'RESTAURAR') throw invalid([{ field: 'confirmation', code: 'INVALID' }]);
    const b = this.open(raw), userId = actor().userId;
    await this.db.tx(async (tx, log) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(746202)`;
      await lock(tx, LOCKS.options); await lock(tx, LOCKS.matrix);
      const snap = await tx.backupSnapshot.create({ data: { reason: `restore_${b.kind}`, content: (await this.collect('full', tx)) as Prisma.InputJsonValue, createdBy: userId } });
      if (b.kind === 'full') await this.full(tx, b.data); else await this.config(tx, b.data);
      log({ module: 'admin', action: 'backup_restored', entityType: 'backup_snapshot', entityId: snap.id, after: { kind: b.kind, createdAt: b.createdAt, file: sha256(raw as Buffer) }, severity: 9 });
    }, 180_000);
    return { kind: b.kind };
  }

  private async full(tx: Tx, data: Backup['data']): Promise<void> {
    const links = await tx.groupDepartment.findMany({ include: { department: true } }), officer = await tx.parameter.findUnique({ where: { key: 'officer' } });
    await tx.groupDepartment.deleteMany();
    // O aceite de risco não é excluído no uso normal. Vale só nesta transação.
    await tx.$executeRaw`SET LOCAL csd.restore = 'on'`;
    for (const t of [...RECORDS].reverse()) await table(tx, t).deleteMany();
    for (const t of ['customField', 'optionItem', 'fieldConfig', 'stepLabel', 'parameter', 'riskMatrixVersion'] as const) await table(tx, t).deleteMany();
    for (const t of [...CONFIG, ...RECORDS]) {
      const rows = data[t]!;
      for (let i = 0; i < rows.length; i += 1000) await table(tx, t).createMany({ data: rows.slice(i, i + 1000), ...(t === 'optionList' ? { skipDuplicates: true } : {}) });
    }
    // O substituto é uma pessoa deste ambiente: vale o cadastro atual.
    const saved = await tx.parameter.findUnique({ where: { key: 'officer' } });
    if (saved) await tx.parameter.update({ where: { key: 'officer' }, data: { value: { ...(saved.value as object), substituteUserId: (officer?.value as { substituteUserId?: number } | undefined)?.substituteUserId ?? null } } });
    for (const [t, name] of SERIAL) {
      const max = data[t as Table]!.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0);
      await tx.$queryRaw`SELECT setval(pg_get_serial_sequence(${name}, 'id'), ${Math.max(max, 1)}::bigint, ${max > 0})`;
    }
    const series = data.dpia!.reduce((m, r) => Math.max(m, Number(r.seriesId) || 0), 0);
    await tx.$queryRaw`SELECT setval('dpia_series_seq', ${Math.max(series, 1)}::bigint, ${series > 0})`;
    const deps = new Map((await tx.department.findMany()).map((d) => [d.id, d.nameKey]));
    const keep = links.filter((l) => deps.get(l.departmentId) === l.department.nameKey);
    if (keep.length) await tx.groupDepartment.createMany({ data: keep.map(({ department: _d, ...l }) => l) });
  }

  /** Só configuração: atualiza e inclui, casando pelo nome. Nunca exclui item nem registro. */
  private async config(tx: Tx, data: Backup['data']): Promise<void> {
    const by = actor().userId, s = (v: unknown) => String(v ?? ''), listOf = new Map<string, string>();
    for (const c of data.customField!) {
      const found = (await tx.customField.findMany({ where: { module: s(c.module) } })).find((x) => fold(x.name) === fold(s(c.name)));
      const d = { step: Number(c.step), name: s(c.name), required: c.required === true, active: c.active === true, updatedBy: by };
      const id = found ? (await tx.customField.update({ where: { id: found.id }, data: { ...d, version: { increment: 1 } } })).id : (await tx.customField.create({ data: { ...d, module: s(c.module), type: s(c.type) } })).id;
      listOf.set(`custom:${s(c.id)}`, `custom:${id}`);
      if (s(c.type) !== 'TEXT') await tx.optionList.createMany({ data: [{ key: `custom:${id}` }], skipDuplicates: true });
    }
    await tx.optionItem.updateMany({ where: { marker: { in: data.optionItem!.flatMap((i) => (i.marker ? [s(i.marker)] : [])) } }, data: { marker: null } });
    for (const i of data.optionItem!) {
      if (i.status !== 'OFFICIAL') continue;
      const listKey = s(i.listKey).startsWith('custom:') ? listOf.get(s(i.listKey)) : s(i.listKey);
      if (!listKey) continue;
      const d = { name: s(i.name), description: s(i.description), descriptionSensitive: s(i.descriptionSensitive), active: i.active === true, status: 'OFFICIAL', position: Number(i.position), appliesCommon: i.appliesCommon === true, appliesSensitive: i.appliesSensitive === true, marker: i.marker ? s(i.marker) : null, recognition: s(i.recognition), recognizedOn: i.recognizedOn ? new Date(s(i.recognizedOn)) : null, updatedBy: by };
      const nameKey = fold(d.name);
      await tx.optionItem.upsert({ where: { listKey_nameKey: { listKey, nameKey } }, create: { ...d, listKey, nameKey }, update: { ...d, version: { increment: 1 } } });
    }
    for (const f of data.fieldConfig!) { const d = { label: f.label ? s(f.label) : null, help: f.help ? s(f.help) : null, visible: f.visible === true, required: f.required === true, updatedBy: by }; const k = { module: s(f.module), field: s(f.field) }; await tx.fieldConfig.upsert({ where: { module_field: k }, create: { ...k, ...d, version: 1 }, update: { ...d, version: { increment: 1 } } }); }
    for (const x of data.stepLabel!) { const names = (x.names as unknown[]).map(s); await tx.stepLabel.upsert({ where: { module: s(x.module) }, create: { module: s(x.module), names, version: 1, updatedBy: by }, update: { names, version: { increment: 1 }, updatedBy: by } }); }
    for (const p of data.parameter!) {
      const key = s(p.key) as ParameterKey, cur = await tx.parameter.findUnique({ where: { key } });
      const v = PARAMETERS[key]?.safeParse(key === 'officer' ? { ...(p.value as object), substituteUserId: (cur?.value as { substituteUserId?: number } | undefined)?.substituteUserId ?? null } : p.value);
      if (!v?.success) throw refuse('BACKUP_INVALID');
      const value = v.data as unknown as Prisma.InputJsonValue;
      await tx.parameter.upsert({ where: { key }, create: { key, value, version: 1, updatedBy: by }, update: { value, version: { increment: 1 }, updatedBy: by } });
    }
    const m = data.riskMatrixVersion!.at(-1)?.matrix as Prisma.InputJsonValue | undefined;
    if (m && canonical(m) !== canonical((await currentMatrix(tx)).matrix)) await tx.riskMatrixVersion.create({ data: { matrix: m, createdBy: by } });
  }

  /** Campos, etapas, matriz, prazos e sessão voltam ao padrão. Listas, registros, perfis e SSO ficam como estão. */
  async resetDefaults(confirmation: string): Promise<void> {
    if (confirmation !== 'RESTAURAR') throw invalid([{ field: 'confirmation', code: 'INVALID' }]);
    await this.db.tx(async (tx, log) => {
      await lock(tx, LOCKS.matrix);
      const userId = actor().userId, cur = await currentMatrix(tx);
      await tx.backupSnapshot.create({ data: { reason: 'reset_defaults', content: (await this.collect('config', tx)) as Prisma.InputJsonValue, createdBy: userId } });
      await tx.fieldConfig.deleteMany(); await tx.stepLabel.deleteMany();
      await tx.parameter.deleteMany({ where: { key: { in: (Object.keys(DEFAULT_PARAMETERS) as ParameterKey[]).filter((k) => k !== 'officer') } } });
      if (canonical(cur.matrix) !== canonical(DEFAULT_MATRIX)) await tx.riskMatrixVersion.create({ data: { matrix: DEFAULT_MATRIX as unknown as Prisma.InputJsonValue, createdBy: userId } });
      log({ module: 'admin', action: 'defaults_restored', ...diff(null, {}), severity: 8 });
    });
  }
}
