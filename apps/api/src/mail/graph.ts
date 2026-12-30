import { constants, createHash, createPrivateKey, createPublicKey, type KeyObject, randomUUID, sign, X509Certificate } from 'node:crypto';
import type { MailFailure } from '@csd/shared';

export class MailError extends Error { override readonly name = 'MailError'; constructor(readonly code: MailFailure) { super(code); } }
export interface Credential { cert: X509Certificate; key: KeyObject }
export interface Outgoing { sender: string; tenantId: string; clientId: string; to: string; subject: string; body: string }
const TIMEOUT = 15_000, LOGIN = 'https://login.microsoftonline.com', GRAPH = 'https://graph.microsoft.com';

/** Certificado e chave no mesmo PEM, em base64, vindos do cofre. Confere se um corresponde ao outro. */
export function readCredential(value: string): Credential {
  const pem = Buffer.from(value, 'base64').toString('utf8'), cert = new X509Certificate(pem), key = createPrivateKey(pem);
  if (key.asymmetricKeyType !== 'rsa' || !createPublicKey(key).equals(cert.publicKey)) throw new Error('certificado inválido');
  return { cert, key };
}
const b64 = (v: string | Buffer): string => Buffer.from(v).toString('base64url');
/** Prova de identidade do aplicativo, assinada com o certificado (PS256). Vale 5 minutos e um só uso. */
export function assertion(c: Credential, tenantId: string, clientId: string, now = Date.now()): string {
  const at = Math.floor(now / 1000), header = { alg: 'PS256', typ: 'JWT', 'x5t#S256': b64(createHash('sha256').update(c.cert.raw).digest()) };
  const claims = { aud: `${LOGIN}/${tenantId}/oauth2/v2.0/token`, iss: clientId, sub: clientId, jti: randomUUID(), iat: at, nbf: at, exp: at + 300 };
  const text = `${b64(JSON.stringify(header))}.${b64(JSON.stringify(claims))}`;
  return `${text}.${b64(sign('sha256', Buffer.from(text), { key: c.key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }))}`;
}
/** Os endereços são fixos no código: a configuração não consegue levar o certificado nem o aviso para outro servidor. */
async function post(url: string, headers: Record<string, string>, body: string, http: typeof fetch): Promise<Response> {
  let r: Response;
  try { r = await http(url, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT) }); } catch (e) { throw new MailError((e as { name?: string } | null)?.name === 'TimeoutError' ? 'TIMEOUT' : 'CONNECT'); }
  if (r.ok) return r;
  await r.body?.cancel().catch(() => undefined);
  if (r.status === 429) throw new MailError('BUSY');
  throw new MailError(r.status >= 500 ? 'CONNECT' : url.startsWith(LOGIN) || r.status === 401 ? 'AUTH' : r.status === 403 ? 'DENIED' : 'REJECTED');
}
/** Envia pelo Microsoft Graph, só como aplicativo com certificado. Não existe envio com usuário e senha. */
export async function sendGraph(c: Credential, m: Outgoing, http: typeof fetch = fetch): Promise<void> {
  const form = new URLSearchParams({ client_id: m.clientId, scope: `${GRAPH}/.default`, grant_type: 'client_credentials', client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: assertion(c, m.tenantId, m.clientId) });
  const answer = (await (await post(`${LOGIN}/${m.tenantId}/oauth2/v2.0/token`, { 'Content-Type': 'application/x-www-form-urlencoded' }, form.toString(), http)).json().catch(() => null)) as { access_token?: unknown } | null, token = answer?.access_token;
  if (typeof token !== 'string') throw new MailError('AUTH');
  await post(`${GRAPH}/v1.0/users/${encodeURIComponent(m.sender)}/sendMail`, { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, JSON.stringify({ message: { subject: m.subject, body: { contentType: 'Text', content: m.body }, toRecipients: [{ emailAddress: { address: m.to } }] }, saveToSentItems: false }), http);
}
