/** Só para os testes de tela, em banco próprio (csd_privacy_e2e): SSO de teste, grupos e dois departamentos fictícios. */
import { GROUPS, ISSUER, TENANT } from '@csd/dev-idp';
import { fold, MAIL_TYPES, MODULES } from '@csd/shared';
import { CLAIMS, normalizeCert } from '../src/auth/saml.service.js';
import { Db } from '../src/core/db.js';
import { loadEnv } from '../src/core/env.js';

const env = loadEnv();
if (env.APP_ENV !== 'DEV' || new URL(env.DATABASE_URL).pathname !== '/csd_privacy_e2e') throw new Error('Comando exclusivo dos testes de tela');
const idp = process.env.DEV_IDP_URL ?? 'http://127.0.0.1:4100', xml = await (await fetch(`${idp}/federationmetadata.xml`)).text();
const cert = normalizeCert(/<X509Certificate>([^<]+)</.exec(xml)?.[1] ?? '');
const db = new Db(env);
await db.tx(async (tx, log) => {
  const config = { metadataUrl: `${idp}/federationmetadata.xml`, idpIssuer: ISSUER, loginUrl: `${idp}/sso`, logoutUrl: `${idp}/logout`, tenantId: TENANT, certificates: [cert], claims: CLAIMS };
  const cur = await tx.ssoConfig.findFirst({ where: { status: 'ACTIVE' } });
  if (cur) await tx.ssoConfig.update({ where: { id: cur.id }, data: config }); else await tx.ssoConfig.create({ data: { ...config, status: 'ACTIVE', testedAt: new Date(), activatedAt: new Date() } });
  // Perfil fictício para testar o aceite. Em uso real, o administrador dá a permissão "Aceitar risco" ao perfil que escolher.
  const owner = { name: 'Responsável pelo risco', departmentScoped: true, acceptRisk: true };
  await tx.role.upsert({ where: { key: 'riskOwner' }, update: {}, create: { ...owner, key: 'riskOwner', permissions: { create: MODULES.map((module) => ({ module, level: ['dashboard', 'inventory', 'lookup', 'dpia'].includes(module) ? 1 : 0 })) } } });
  for (const [key, objectId, name] of [['admin', GROUPS.admin, 'Grupo Administradores'], ['dpo', GROUPS.officer, 'Grupo Encarregado'], ['cgdp', GROUPS.cgdp, 'Grupo CGDP'], ['staff', GROUPS.staff, 'Grupo Colaboradores'], ['auditor', GROUPS.auditor, 'Grupo Auditoria'], ['risk', GROUPS.risk, 'Grupo Riscos'], ['riskOwner', GROUPS.riskOwner, 'Grupo Responsáveis pelo risco']] as const) {
    const role = await tx.role.findFirstOrThrow({ where: { key } });
    await tx.groupRole.upsert({ where: { objectId }, create: { objectId, name, roleId: role.id }, update: {} });
  }
  for (const [objectId, name] of [[GROUPS.departmentA, 'Departamento A'], [GROUPS.departmentB, 'Departamento B']] as const) {
    const d = await tx.department.upsert({ where: { nameKey: fold(name) }, create: { name, nameKey: fold(name) }, update: {} });
    await tx.groupDepartment.upsert({ where: { objectId }, create: { objectId, name: `Grupo ${name}`, departmentId: d.id }, update: {} });
  }
  // Envio simulado, só para as pessoas fictícias.
  await tx.mailConfig.upsert({ where: { id: 1 }, update: {}, create: { domains: ['example.com'], types: [...MAIL_TYPES], updatedAt: new Date() } });
  log({ module: 'admin', action: 'sso_activated', actorType: 'system', reason: 'dev', severity: 9 });
});
await db.client.$disconnect();
process.stdout.write('Pessoas e grupos fictícios prontos para os testes de tela.\n');
