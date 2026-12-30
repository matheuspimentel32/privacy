import { randomBytes } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { buildResponse, type DevUser, GROUPS, ISSUER, type ResponseOptions, TENANT, USERS } from '@csd/dev-idp';
import { fold, type ListKey, MODULES } from '@csd/shared';
import pg from 'pg';
import request, { type Test } from 'supertest';
import { inject } from 'vitest';
import { createApp } from '../src/app.js';
import { buckets } from '../src/auth/guard.js';
import { CLAIMS, normalizeCert } from '../src/auth/saml.service.js';
import { Db } from '../src/core/db.js';
import { type Env, loadEnv } from '../src/core/env.js';
import { Storage } from '../src/exports/storage.js';

export const BASE = 'http://localhost:5173', ACS = `${BASE}/api/auth/saml/acs`, AUDIENCE = `${BASE}/api/auth/saml/metadata`;
export type Login = 'admin' | 'encarregado' | 'cgdp' | 'colaborador-a' | 'colaborador-b' | 'auditoria' | 'substituto' | 'admin-2' | 'sem-grupo' | 'riscos' | 'gestor-a' | 'gestor-b';
export const person = (l: Login): DevUser => USERS.find((u) => u.login === l)!;
const cookies = (r: { headers: Record<string, unknown> }) => ((r.headers['set-cookie'] as string[] | undefined) ?? []).map((c) => c.split(';')[0]!).filter((c) => !c.endsWith('='));

export interface Client { get(u: string): Test; post(u: string, b?: unknown): Test; put(u: string, b?: unknown): Test; del(u: string): Test; csv(u: string, text: string | Buffer): Test; raw(u: string, b: Buffer): Test; cookie: string; csrf: string; userId: number | null }
export class Harness {
  readonly files = new Map<string, Buffer>();
  readonly locked = new Map<string, Buffer>();
  constructor(readonly app: NestExpressApplication, readonly db: Db, readonly owner: pg.Client, readonly env: Env) {}
  get http() { return this.app.getHttpServer() as import('node:http').Server; }
  get c() { return this.db.client; }
  service<T>(t: new (...a: never[]) => T): T { return this.app.get(t); }

  /** Pedido iniciado pelo sistema. Devolve o que o Entra ID receberia. */
  async start(path = '/api/auth/login', cookie = ''): Promise<{ id: string; browser: string; xml: string; location: string }> {
    const r = await request(this.http).get(path).set('Cookie', cookie);
    const q = new URL(r.headers.location as string, BASE).searchParams.get('SAMLRequest');
    if (!q) return { id: '', browser: '', xml: '', location: r.headers.location as string };
    const xml = inflateRawSync(Buffer.from(q, 'base64')).toString();
    return { id: /ID="([^"]+)"/.exec(xml)![1]!, browser: cookies(r).find((c) => c.startsWith('__Host-csd_saml'))!, xml, location: r.headers.location as string };
  }
  respond(id: string, who: ResponseOptions['user'], o: Partial<ResponseOptions> = {}): string { return buildResponse({ acs: ACS, audience: AUDIENCE, inResponseTo: id, user: who, keys: inject('keys'), ...o }); }
  acs(value: string, browser: string) { return request(this.http).post('/api/auth/saml/acs').set('Cookie', browser).type('form').send({ SAMLResponse: value }); }
  client(cookie: string, csrf: string, userId: number | null = null): Client {
    const h = (t: Test) => t.set('Cookie', cookie).set('X-CSRF-Token', csrf), a = request(this.http);
    return {
      cookie, csrf, userId, get: (u) => h(a.get(`/api${u}`)), post: (u, b) => h(a.post(`/api${u}`)).send((b ?? {}) as object), put: (u, b) => h(a.put(`/api${u}`)).send((b ?? {}) as object), del: (u) => h(a.delete(`/api${u}`)),
      csv: (u, t) => h(a.post(`/api${u}`)).set('Content-Type', 'text/csv').send(t), raw: (u, b) => h(a.post(`/api${u}`)).set('Content-Type', 'application/octet-stream').send(b),
    };
  }
  async login(l: Login, o: { reauth?: boolean; groups?: string[] } = {}): Promise<Client> {
    const s = await this.start(), who = { ...person(l), ...(o.groups ? { groups: o.groups } : {}) };
    const r = await this.acs(this.respond(s.id, who), s.browser), cookie = cookies(r).find((c) => c.startsWith('__Host-csd_session'));
    if (!cookie) throw new Error(`entrada recusada: ${r.text}`);
    const me = await request(this.http).get('/api/auth/me').set('Cookie', cookie);
    const c = this.client(cookie, me.body.csrfToken as string, me.body.userId as number);
    if (o.reauth) await this.reauth(c);
    return c;
  }
  /** Atalho: marca a sessão como reautenticada. O fluxo completo é testado em saml.test.ts. */
  async reauth(c: Client): Promise<void> { await this.c.session.updateMany({ where: { userId: c.userId }, data: { reauthAt: new Date() } }); }

  async items(listKey: ListKey, ...names: (string | { name: string; marker?: string; common?: boolean; sensitive?: boolean })[]): Promise<number[]> {
    const ids: number[] = [];
    for (const [i, n] of names.entries()) {
      const x = typeof n === 'string' ? { name: n } : n;
      ids.push((await this.c.optionItem.create({ data: { listKey, name: x.name, nameKey: fold(x.name), position: i + 1, marker: x.marker ?? null, appliesCommon: x.common ?? listKey === 'legalBases', appliesSensitive: x.sensitive ?? false } })).id);
    }
    return ids;
  }
  async close(): Promise<void> { await this.app.close(); await this.owner.end(); }
}

export async function createHarness(overrides: Record<string, string> = {}, sso = true): Promise<Harness> {
  const owner = new URL(inject('owner')), app = new URL(inject('app')), template = inject('template'), name = `${template.slice(0, -2)}_${randomBytes(3).toString('hex')}`;
  const admin = new pg.Client(owner.toString()); await admin.connect();
  // Cópias simultâneas do mesmo modelo precisam esperar a vez.
  await admin.query('SELECT pg_advisory_lock(99)'); await admin.query(`CREATE DATABASE ${name} TEMPLATE ${template}`); await admin.end();
  owner.pathname = app.pathname = `/${name}`;
  const env = loadEnv({
    APP_ENV: 'DEV', APP_BASE_URL: BASE, LOG_LEVEL: 'silent', DATABASE_URL: app.toString(), CONFIG_ENCRYPTION_KEY: `t1:${randomBytes(32).toString('base64')}`, SESSION_SECRET: randomBytes(32).toString('hex'),
    S3_REGION: 'us-east-1', S3_BUCKET: 'x', AUDIT_BUCKET: 'y', JOBS_ENABLED: 'false', ...overrides,
  });
  const nest = await createApp(env), o = new pg.Client(owner.toString()); await o.connect();
  const h = new Harness(nest, nest.get(Db), o, env), s = nest.get(Storage);
  s.put = async (k, b) => { h.files.set(k, b); }; s.get = async (k) => h.files.get(k)!; s.remove = async (k) => { h.files.delete(k); }; s.putLocked = async (k, b) => { h.locked.set(k, b); };
  await nest.init(); await nest.listen(0, '127.0.0.1'); buckets.clear();
  if (sso) {
    await h.c.ssoConfig.create({ data: { status: 'ACTIVE', metadataUrl: '', idpIssuer: ISSUER, loginUrl: 'http://127.0.0.1:4100/sso', logoutUrl: 'http://127.0.0.1:4100/logout', tenantId: TENANT, certificates: [normalizeCert(inject('keys').cert)], claims: CLAIMS, testedAt: new Date(), activatedAt: new Date() } });
    await h.c.role.create({ data: { key: 'riskOwner', name: 'Responsável pelo risco', departmentScoped: true, acceptRisk: true, permissions: { create: MODULES.map((module) => ({ module, level: ['dashboard', 'inventory', 'lookup', 'dpia'].includes(module) ? 1 : 0 })) } } });
    for (const [key, objectId] of [['admin', GROUPS.admin], ['dpo', GROUPS.officer], ['cgdp', GROUPS.cgdp], ['staff', GROUPS.staff], ['auditor', GROUPS.auditor], ['risk', GROUPS.risk], ['riskOwner', GROUPS.riskOwner]] as const) await h.c.groupRole.create({ data: { objectId, name: key, roleId: (await h.c.role.findFirstOrThrow({ where: { key } })).id } });
    for (const [n, objectId] of [['Departamento A', GROUPS.departmentA], ['Departamento B', GROUPS.departmentB]] as const) await h.c.groupDepartment.create({ data: { objectId, name: n, departmentId: (await h.c.department.create({ data: { name: n, nameKey: fold(n) } })).id } });
  }
  return h;
}
export const dep = async (h: Harness, l: 'A' | 'B'): Promise<number> => (await h.c.department.findUniqueOrThrow({ where: { nameKey: `departamento ${l.toLowerCase()}` } })).id;
let serial = 0;
/** Conteúdo pronto para cadastrar uma atividade ou um DPIA. */
export async function kit(h: Harness) {
  const [cpf, name] = await h.items('personalData', 'Dado A', 'Dado B'), [health] = await h.items('sensitiveData', 'Dado sensível A'), [people, minors] = await h.items('subjects', 'Titular A', { name: 'Titular B', marker: 'minors' });
  const [purpose] = await h.items('purposes', 'Finalidade A'), [law, legit, consent] = await h.items('legalBases', { name: 'Base A', common: true, sensitive: true }, { name: 'Base B', common: true, marker: 'legitimateInterest' }, { name: 'Base C', common: false, sensitive: true });
  const [sysA, sysB] = await h.items('systems', 'Sistema A', 'Sistema B'), [reason] = await h.items('nonEssentialReasons', 'Motivo A'), [none, board] = await h.items('sharing', { name: 'Sem compartilhamento', marker: 'noSharing' }, 'Destino A');
  const [volume] = await h.items('volumes', 'Até 100'), [keep] = await h.items('retentionDpia', 'Até 1 ano'), [risk] = await h.items('risks', 'Risco A'), [impact] = await h.items('impacts', 'Impacto A'), [mfa, dlp] = await h.items('controls', 'Controle A', 'Controle B');
  const [nature] = await h.items('requestNatures', 'Acesso'), [channel] = await h.items('requestChannels', 'Canal A'), ref = (...ids: (number | undefined)[]) => ids.map((id) => ({ id: id! }));
  const ids = { cpf: cpf!, name: name!, health: health!, people: people!, minors: minors!, purpose: purpose!, law: law!, legit: legit!, consent: consent!, sysA: sysA!, sysB: sysB!, reason: reason!, none: none!, board: board!, volume: volume!, keep: keep!, risk: risk!, impact: impact!, mfa: mfa!, dlp: dlp!, nature: nature!, channel: channel! };
  return {
    ids, ref,
    activity: (departmentId: number, o: Record<string, unknown> = {}, options: Record<string, unknown> = {}) => ({ departmentId, process: { name: 'Processo A' }, name: 'Atividade A', description: 'Descrição da atividade', role: 'CONTROLLER', essential: true, options: { personalData: ref(cpf), subjects: ref(people), purposes: ref(purpose), legalBases: ref(law), systems: ref(sysA), ...options }, ...o }),
    dpia: (o: Record<string, unknown> = {}, options: Record<string, unknown> = {}) => ({ processName: 'Processo D', activityName: 'Atividade D', startDate: '2026-01-10', role: 'CONTROLLER', internationalTransfer: false, allDataNecessary: true, inherent: { p: 4, i: 4 }, residual: { p: 2, i: 3 }, justification: 'O controle reduz a probabilidade do evento.',
      options: { personalData: ref(cpf), subjects: ref(people), volume: ref(volume), purposes: ref(purpose), legalBasis: ref(law), sharing: ref(none), retention: ref(keep), risks: ref(risk), impacts: ref(impact), controls: ref(mfa), ...options }, ...o }),
    /** DPIA novo: cadastra a atividade e cria o rascunho a partir dela. */
    async draft(c: Client, name = `Atividade D${++serial}`, l: 'A' | 'B' = 'A', options: Record<string, unknown> = {}): Promise<{ id: number; activityId: number }> {
      const a = await c.post('/inventory/activities', this.activity(await dep(h, l), { name, process: { name: 'Processo D' } }, options)), r = await c.post('/dpias', { activityId: a.body.id });
      if (!r.body.id) throw new Error(JSON.stringify([a.body, r.body])); return { id: r.body.id as number, activityId: a.body.id as number };
    },
    /** DPIA novo já enviado para aprovação. */
    async sent(c: Client, o: Record<string, unknown> = {}, options: Record<string, unknown> = {}, l: 'A' | 'B' = 'A'): Promise<number> {
      const { id } = await this.draft(c, o.activityName as string | undefined, l), r = await c.put(`/dpias/${id}`, this.dpia({ version: 0, ...o }, options));
      if (r.status !== 200) throw new Error(JSON.stringify(r.body)); return id;
    },
    request: (o: Record<string, unknown> = {}) => ({ holderName: 'Titular Fictício', holderEmail: 'titular@example.com', linkId: people, natureId: nature, channelId: channel, receivedAt: '2026-12-20', description: 'Pede acesso aos dados.', ...o }),
  };
}
