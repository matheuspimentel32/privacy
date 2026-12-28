/** Página de entrada fictícia: uma pessoa por perfil. Escuta só em 127.0.0.1. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { buildResponse, createKeyPair, ISSUER, type KeyPair, USERS } from './saml.js';

const dir = fileURLToPath(new URL('../../../.dev/', import.meta.url)), file = `${dir}idp.json`, port = Number(new URL(process.env.DEV_IDP_URL ?? 'http://127.0.0.1:4100').port), base = `http://127.0.0.1:${port}`;
/** Só estes endereços recebem a resposta: evita que a página vire um emissor aberto. */
const ACS = new Set((process.env.DEV_IDP_ACS ?? 'http://localhost:5173,http://localhost:3100,http://localhost:3200,http://localhost:3201').split(',').map((o) => `${o.trim()}/api/auth/saml/acs`));
if (!existsSync(file)) { mkdirSync(dir, { recursive: true }); writeFileSync(file, JSON.stringify(createKeyPair()), { mode: 0o600 }); }
const keys = JSON.parse(readFileSync(file, 'utf8')) as KeyPair;
const cert = keys.cert.replace(/-----[A-Z ]+-----|\s/g, ''), esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (body: string) => `<!DOCTYPE html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>IdP de desenvolvimento</title><style>body{font:16px Arial;max-width:560px;margin:40px auto;padding:0 16px;color:#323232}button{display:block;width:100%;padding:12px;margin:8px 0;font:inherit;text-align:left;border:1px solid #bbb;border-radius:8px;background:#fff;cursor:pointer}small{color:#555}</style><body>${body}</body></html>`;

createServer((req, res) => {
  const u = new URL(req.url ?? '/', base), html = (b: string, status = 200) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(page(b)); };
  if (u.pathname === '/federationmetadata.xml') {
    res.writeHead(200, { 'Content-Type': 'application/xml' });
    res.end(`<EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${ISSUER}"><IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"><KeyDescriptor use="signing"><KeyInfo xmlns="http://www.w3.org/2000/09/xmldsig#"><X509Data><X509Certificate>${cert}</X509Certificate></X509Data></KeyInfo></KeyDescriptor><SingleLogoutService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${base}/logout"/><SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${base}/sso"/></IDPSSODescriptor></EntityDescriptor>`);
    return;
  }
  if (u.pathname === '/logout') { html('<h1>Saída concluída</h1><p>A sessão no IdP de desenvolvimento foi encerrada.</p>'); return; }
  if (u.pathname !== '/sso') { html('<h1>Não encontrado</h1>', 404); return; }
  let xml = '';
  try { xml = inflateRawSync(Buffer.from(u.searchParams.get('SAMLRequest') ?? '', 'base64'), { maxOutputLength: 50_000 }).toString('utf8'); } catch { /* pedido inválido, tratado abaixo */ }
  const get = (n: string) => new RegExp(`\\b${n}="([^"]*)"`).exec(xml)?.[1] ?? '', id = get('ID'), acs = get('AssertionConsumerServiceURL'), audience = /Issuer[^>]*>([^<]+)</.exec(xml)?.[1] ?? '';
  if (!id || !ACS.has(acs)) { html('<h1>Pedido inválido</h1>', 400); return; }
  const chosen = USERS.find((x) => x.login === u.searchParams.get('user'));
  if (!chosen) {
    html(`<h1>IdP de desenvolvimento</h1><p>${get('ForceAuthn') === 'true' ? 'Confirme sua identidade.' : 'Escolha uma pessoa fictícia para entrar.'}</p><form method="get" action="/sso"><input type="hidden" name="SAMLRequest" value="${esc(u.searchParams.get('SAMLRequest') ?? '')}">${USERS.map((x) => `<button name="user" value="${x.login}">${esc(x.name)}<br><small>${esc(x.profile)}</small></button>`).join('')}</form>`);
    return;
  }
  const value = buildResponse({ acs, audience, inResponseTo: id, user: chosen, keys });
  html(`<form method="post" action="${esc(acs)}"><input type="hidden" name="SAMLResponse" value="${value}"><button autofocus>Continuar</button></form><script>document.forms[0].submit()</script>`);
}).listen(port, '127.0.0.1', () => console.log(`IdP de desenvolvimento em ${base}`));
