import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { connect } from 'node:tls';
import type { SiemFailure } from '@csd/shared';

export class SiemError extends Error { override readonly name = 'SiemError'; constructor(readonly code: SiemFailure) { super(code); } }
const TIMEOUT = 10_000;

/** Endereços que nunca são destino: o próprio servidor, metadados da nuvem, multicast e reservados. */
const forbidden = new BlockList(), local = new BlockList(), disguised = new BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['169.254.0.0', 16], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) forbidden.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::', 128], ['fe80::', 10], ['ff00::', 8], ['fd00:ec2::', 32]] as const) forbidden.addSubnet(a, n, 'ipv6');
// IPv4 escrito como IPv6. A lista é separada porque o Node aplica esta faixa também ao IPv4 comum.
for (const a of ['::ffff:0:0', '64:ff9b::']) disguised.addSubnet(a, 96, 'ipv6');
local.addSubnet('127.0.0.0', 8, 'ipv4'); local.addAddress('::1', 'ipv6');
export function blocked(ip: string, dev: boolean): boolean {
  const f = isIP(ip) === 6 ? 'ipv6' : 'ipv4';
  return !isIP(ip) || forbidden.check(ip, f) || (f === 'ipv6' && disguised.check(ip, f)) || (!dev && local.check(ip, f));
}
/** Resolve uma vez e conecta no endereço conferido: uma segunda resposta do DNS não muda o destino. */
async function resolve(host: string, dev: boolean): Promise<string> {
  const all = await lookup(host, { all: true }).catch(() => { throw new SiemError('DNS'); });
  if (!all.length) throw new SiemError('DNS');
  if (all.some((a) => blocked(a.address, dev))) throw new SiemError('ADDRESS');
  return all[0]!.address;
}
function failure(e: unknown): SiemError {
  if (e instanceof SiemError) return e;
  const code = String((e as { code?: unknown } | null)?.code ?? ''), name = (e as { name?: unknown } | null)?.name;
  if (name === 'AbortError' || name === 'TimeoutError' || ['ETIMEDOUT', 'ABORT_ERR'].includes(code)) return new SiemError('TIMEOUT');
  if (/CERT|SELF_SIGNED|ALTNAME|UNABLE_TO|ISSUER|SSL|TLS|EPROTO/.test(code)) return new SiemError('CERTIFICATE');
  return new SiemError('CONNECT');
}
const trust = (ca: string) => ({ minVersion: 'TLSv1.2' as const, rejectUnauthorized: true, ...(ca ? { ca } : {}) });

/** O syslog não confirma o recebimento de cada evento: a entrega vale quando a conexão conferida aceita e encerra sem erro. */
export async function sendSyslog(d: { host: string; port: number; ca: string; dev: boolean }, body: Buffer): Promise<void> {
  const ip = await resolve(d.host, d.dev);
  await new Promise<void>((ok, no) => {
    let sent = false, grace: NodeJS.Timeout | undefined;
    const s = connect({ host: ip, port: d.port, ...(isIP(d.host) ? {} : { servername: d.host }), ...trust(d.ca) });
    const limit = setTimeout(() => s.destroy(new SiemError('TIMEOUT')), TIMEOUT);
    const end = (e?: unknown) => { clearTimeout(limit); clearTimeout(grace); if (e) no(failure(e)); else ok(); };
    s.once('secureConnect', () => s.end(body, () => { sent = true; grace = setTimeout(() => { s.destroy(); }, 1_500); }));
    s.on('data', () => undefined);
    s.once('error', (e) => { end(e); s.destroy(); });
    s.once('close', () => { end(sent ? undefined : new SiemError('CONNECT')); });
  });
}
/** POST com certificado conferido, sem seguir redirecionamento. Só a resposta 2xx confirma. */
export async function sendHttps(d: { url: string; headers: Record<string, string>; ca: string; dev: boolean }, body: string): Promise<void> {
  const u = new URL(d.url), host = u.hostname.replace(/^\[|\]$/g, ''), ip = await resolve(host, d.dev), data = Buffer.from(body, 'utf8');
  await new Promise<void>((ok, no) => {
    const r = request({ host: ip, port: u.port || 443, path: u.pathname, method: 'POST', agent: false, ...(isIP(host) ? {} : { servername: host }), ...trust(d.ca), signal: AbortSignal.timeout(TIMEOUT), headers: { ...d.headers, Host: u.host, 'Content-Type': 'application/json', 'Content-Length': data.length } }, (res) => {
      const s = res.statusCode ?? 0; res.resume(); r.on('error', () => undefined);
      if (s >= 200 && s < 300) ok(); else no(new SiemError(s === 401 || s === 403 ? 'AUTH' : 'REJECTED'));
      res.destroy();
    });
    r.once('error', (e) => { no(failure(e)); }); r.end(data);
  });
}
