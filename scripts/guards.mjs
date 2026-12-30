// Prova das travas: desliga uma por vez, em cópia temporária, e exige que algum teste falhe.
// Uso: npm run test:guards [-- expressão]. Leva cerca de 6 minutos; a expressão limita a parte da lista. O código do projeto não é alterado.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const root = process.cwd(), filter = new RegExp(process.argv[2] ?? ''), PARALLEL = 5;
const G = 'auth/guard.ts', S = 'auth/saml.service.ts', D = 'dpia/dpia.service.ts', L = 'dpia/link.ts', Q = 'requests/requests.service.ts', A = 'admin/security.service.ts', R = 'auth/root.service.ts', B = 'admin/backup.service.ts', E = 'exports/export.service.ts', I = 'inventory/inventory.service.ts', SS = 'auth/session.service.ts';
/** [trava, arquivo, trecho original, trecho desligado, testes] */
const LIST = [
  ['permissão por módulo', G, 'if (!ok) await this.deny();', '', 'security'],
  ['rota sem regra negada', G, 'if (!r) throw notFound();', 'if (!r) return true;', 'barriers'],
  ['token CSRF', G, "if (unsafe && !safeEqual(", 'if (false && !safeEqual(', 'security'],
  ['origem da requisição', G, "if (unsafe && r.csrf !== 'none')", 'if (false)', 'security root'],
  ['bloqueio da root até concluir', G, "if (st.session.stage !== 'READY')", 'if (false)', 'root security'],
  ['confirmação de identidade', G, 'if (reauth && (', 'if (false && (', 'security admin'],
  ['limite por endereço', G, "if (!buckets.hit(`ip:", 'if (false && !buckets.hit(`ip:', 'barriers'],
  ['limite de requisições', G, "if (!buckets.hit(`s:", 'if (false && !buckets.hit(`s:', 'barriers'],
  ['SAML: DTD', S, 'if (/<!DOCTYPE|<!ENTITY/i.test(xml))', 'if (false)', 'saml'],
  ['SAML: uma só assertion', S, 'if (list.length !== 1 || list[0]!.parentNode !== root ||', 'if (', 'saml'],
  ['SAML: algoritmo', S, /if \(all\(d, NS\.ds, 'SignatureMethod'\).*fail\('algorithm'\);/, '', 'saml'],
  ['SAML: destino', S, "if (attr(root, 'Destination') !== this.acsUrl)", 'if (false)', 'saml'],
  ['SAML: pedido do mesmo navegador', S, 'if (!req || !browser || req.browserHash !== sha256(browser))', 'if (!req)', 'saml'],
  ['SAML: tenant', S, "if (values(TENANT_CLAIM)[0]?.toLowerCase() !== c.tenantId)", 'if (false)', 'saml'],
  ['SAML: destinatário', S, "if (attr(conf, 'Recipient') !== this.acsUrl)", 'if (false)', 'saml'],
  ['SAML: assinatura', S, 'const signed = profile?.getAssertionXml?.();', "const signed = new (await import('@xmldom/xmldom')).XMLSerializer().serializeToString(all(parseXml(Buffer.from(samlResponse, 'base64').toString('utf8')), NS.a, 'Assertion')[0]! as never);", 'saml', [['} catch { return fail(\'signature_or_conditions\'); }', '} catch { /* desligada */ }']]],
  ['SAML: uso único', S, "if (req.usedAt || req.expiresAt < new Date())", 'if (false)', 'saml', [["count !== 1) fail('request_used')", "count > 1) fail('request_used')"], ["count !== 1) fail('replay')", "count > 1) fail('replay')"]]],
  ['sessão: usuário inativo', SS, 'if (!s.user?.active || s.user.deletedAt)', 'if (false)', 'barriers'],
  ['sessão: revalidação', SS, 'if (now - s.validatedAt.getTime() > p.revalidateMinutes * 60_000)', 'if (false)', 'security saml'],
  ['sessão: vencimento', SS, 'if (s.expiresAt.getTime() <= now || ', 'if (false && ', 'security saml root'],
  ['root desligada pelo parâmetro do servidor', SS, "return this.env.BREAKGLASS_ENABLED || (await this.db.client.ssoConfig.count({ where: { status: 'ACTIVE' } })) === 0;", 'return true;', 'root'],
  ['root: bloqueio por tentativas', R, 'if (r.lockedUntil && r.lockedUntil > new Date())', 'if (false)', 'root'],
  ['root: senha fraca', R, 'if (weakPassword(password) || (await this.check(password)).ok)', 'if (false)', 'root'],
  ['root: confirmação com a senha', R, "if (!(await this.check(d.password)).ok) return this.failed('reauth');", '', 'root'],
  ['DPIA: ligado segue o departamento da atividade', L, "{ activity: { process: { departmentId: { in: s } } } }] }", '{ activityId: { not: null } }] }', 'dpia'],
  ['DPIA: um por atividade', D, "if (await this.links.live(tx, a.id)) throw refuse('ACTIVITY_HAS_DPIA');", '', 'dpia'],
  ['DPIA: atividade fora do alcance', D, 'const a = await this.links.activity(tx, access.edit.dpia, activityId);', "const a = await this.links.activity(tx, 'all', activityId);", 'dpia'],
  ['DPIA: vínculo com atividade fora do alcance', D, 'const a = await this.links.activity(tx, access.edit.dpia, d.activityId);', "const a = await this.links.activity(tx, 'all', d.activityId);", 'dpia'],
  ['DPIA: rascunho incompleto não é enviado', D, ".filter((m) => !d.draft || m.code === 'INVALID')", ".filter((m) => m.code === 'INVALID')", 'dpia'],
  ['DPIA: cancelar rascunho pede justificativa', L, "if (!reason) throw refuse('DPIA_DRAFT_OPEN');", '', 'dpia'],
  ['DPIA: cancelado não é editado', D, "if (cur.status === 'CANCELED') throw refuse('DPIA_CANCELED');", '', 'dpia'],
  ['DPIA: só rascunho é salvo sem envio', D, "if (d.draft && cur.status !== 'DRAFT') throw refuse('DPIA_NOT_DRAFT');", '', 'dpia'],
  ['DPIA: CSV não cancela rascunho', 'inventory/import.service.ts', "if (current && input.dpiaNeed === 'NOT_REQUIRED' && drafts.has(current.id))", 'if (false)', 'dpia'],
  ['DPIA: autoaprovação', D, 'if (cur.submittedBy === userId)', 'if (false)', 'dpia'],
  ['DPIA: substituto só na ausência', D, 'if (substituteOff(officer, userId)) return', 'if (false) return', 'dpia'],
  ['DPIA: decisão não oferecida ao substituto', D, 'decide: waiting && !off && ', 'decide: waiting && ', 'dpia'],
  ['aviso de devolução só ao autor', 'dashboard/dashboard.service.ts', 'on.returned && mine(a.editedBy)', 'on.returned', 'inventory'],
  ['perfil: módulo só de consulta', A, 'if (d.levels[m] > maxLevel(m)) throw', 'if (false) throw', 'admin'],
  ['processo novo vira sugestão', 'inventory/inventory.service.ts', "? 'OFFICIAL' : 'SUGGESTED'", "? 'OFFICIAL' : 'OFFICIAL'", 'admin inventory'],
  ['mescla de processo no mesmo departamento', 'admin/catalog.service.ts', ' || from.departmentId !== to.departmentId) throw', ') throw', 'admin'],
  ['mescla de processo sem atividade repetida', 'admin/catalog.service.ts', "throw refuse('PROCESS_MERGE_REPEATED')", 'void 0', 'admin'],
  ['DPIA: base legal incompatível', D, 'if (list.some((b) => !(ids.sensitiveData.length ? b.appliesSensitive : b.appliesCommon)))', 'if (false)', 'dpia'],
  ['DPIA: risco residual', D, 'if (residual && !residualAllowed(inherent, ids.controls.length, residual))', 'if (false)', 'dpia', [['if (missing.length)', "if (missing.some((m) => m.field !== 'residualRisk'))"]]],
  ['DPIA: identidade em risco alto', D, 'if (approve && level >= 4 && !recentAuth(reauthMinutes))', 'if (false)', 'dpia'],
  ['risco: aceite exigido pelo residual', D, 'const needs = approve && level >=', 'const needs = false && level >=', 'risk'],
  ['risco: parecer mínimo do Encarregado', D, 'if (needs && d.opinion.length < OPINION_MIN)', 'if (false)', 'risk'],
  ['risco: quem participou não analisa', D, "if (involved(cur).includes(userId)) return this.denyStep('dpia_risk_analyzed'", "if (false) return this.denyStep('dpia_risk_analyzed'", 'risk'],
  ['risco: quem participou não aceita', D, 'if (involved(cur).includes(userId)) return this.denyStep(action', 'if (false) return this.denyStep(action', 'risk'],
  ['risco: quem analisou conta como participante', D, "['APPROVED', 'ADJUSTED', 'RISK_FAVORABLE'].includes(x.decision)).map", "['APPROVED', 'ADJUSTED'].includes(x.decision)).map", 'risk'],
  ['risco: aceite só no próprio departamento', D, 'if (dep === null || !access.departmentIds.includes(dep)) return', 'if (false) return', 'risk'],
  ['risco: prazo máximo do aceite', D, 'if (ok && (d.reassessOn <= today() ||', 'if (false && (d.reassessOn <= today() ||', 'risk'],
  ['risco: identidade na análise', 'controllers.ts', "@CanDo('dpia', 'analyzeRisk') @Reauth()", "@CanDo('dpia', 'analyzeRisk')", 'risk'],
  ['risco: identidade no aceite', 'controllers.ts', "@CanDo('dpia', 'acceptRisk') @Reauth()", "@CanDo('dpia', 'acceptRisk')", 'risk'],
  ['risco: DPIA em análise não é editado', D, "if (DPIA_LOCKED.includes(cur.status)) throw refuse('DPIA_PENDING');", '', 'risk dpia'],
  ['risco: aceito gera nova versão', D, 'DPIA_DONE.includes(cur.status))', "cur.status === 'APPROVED')", 'risk'],
  ['risco: aviso de departamento sem quem aceite', D, '!people.some(', 'false && !people.some(', 'risk'],
  ['DPIA: outro departamento', D, 'where: { AND: [{ id }, this.where()] }', 'where: { id }', 'dpia security'],
  ['DPIA: parecer obrigatório', D, 'if ((!approve || adjusted) && !d.opinion)', 'if (false)', 'dpia'],
  ['inventário: edição em outro departamento', I, 'if (!inScope(access.edit.inventory, a.departmentId)) throw notFound();', '', 'barriers'],
  ['inventário: lista de outro departamento', I, 'this.reader.lines(scope, noDpia', "this.reader.lines('all', noDpia", 'inventory security', [["findMany({ where: scope === 'all' ? {} : { id: { in: scope } }, orderBy", 'findMany({ orderBy']]],
  ['inventário: autorrevisão', I, 'OR: [{ editedBy: null }, { editedBy: { not: userId } }]', '', 'inventory', [['if (a.editedBy === userId) {', 'if (false) {']]],
  ['consulta: outro departamento', 'lookup/lookup.service.ts', 'this.reader.load(scope, this.where(only)', "this.reader.load('all', this.where(only)", 'inventory security'],
  ['somas do inventário: outro departamento', 'inventory/reader.ts', "return scope === 'all' ? Prisma.sql`true`", 'return scope ? Prisma.sql`true`', 'inventory security'],
  ['importação: outro departamento', 'inventory/import.service.ts', 'if (!dep || !inScope(scope, dep.id))', 'if (!dep)', 'inventory security'],
  ['titulares: CPF e e-mail', Q, 'if (!bad.length) return;', 'return;', 'requests'],
  ['titulares: identidade antes da resposta', Q, 'if (reply && p.requireIdentity && !r.identityConfirmedAt)', 'if (false)', 'requests'],
  ['titulares: modelo não preenchido', Q, 'if (reply && hasPlaceholder(d.text))', 'if (false)', 'requests'],
  ['perfis: administrador não decide', A, 'if (d.levels.admin === 2 && DECISIONS', 'if (false && DECISIONS', 'admin'],
  ['perfis: próprio perfil', A, 'if (id !== null && access.roleIds.includes(id))', 'if (false)', 'admin'],
  ['perfis: próprio grupo', A, 'if (actor().session.groups.includes(objectId))', 'if (false)', 'admin'],
  ['perfis: último administrador', A, 'if (!(await tx.groupRole.count({ where: ADMIN_GROUP }))) throw refuse(\'LAST_ADMIN\');', '', 'admin'],
  ['SSO: ativação sem teste', A, 'if (!d.testedAt)', 'if (false)', 'root admin'],
  ['SSO: endereço dos metadados', A, 'if (!entra && !dev)', 'if (false)', 'barriers'],
  ['cópia: assinatura', B, 'if (!this.crypto.verify(canonical(body), keyId, hmac))', 'if (false)', 'admin'],
  ['exportação de outra pessoa', E, 'f.userId !== actor().userId ||', '', 'inventory security admin'],
  ['exportação: limite por pessoa', E, 'if (running >= p.maxExportsPerUser)', 'if (false)', 'barriers'],
  ['gravação da trilha na mesma transação', 'core/db.ts', 'await appendEvents(tx, events);', 'try { await tx.$executeRawUnsafe("SAVEPOINT x"); await appendEvents(tx, events); } catch { await tx.$executeRawUnsafe("ROLLBACK TO x"); }', 'security'],
  ['conflito de edição', 'core/db.ts', /if \(r\.count !== 1\)|if \(count !== 1\)|if \(!r\.count\)|if \(x\.count !== 1\)/, 'if (false)', 'inventory dpia admin'],
  ['trilha: recusa registrada', 'core/http.ts', 'if (event) await', 'if (false && event) await', 'trail'],
  ['trilha: recusas repetidas agrupadas', 'core/refusals.ts', 'if (++b.n > PER_MINUTE)', 'if (++b.n > 1e9)', 'trail'],
  ['trilha: nome de campo inventado', 'core/refusals.ts', "? f : 'outro')", '? f : f)', 'trail'],
  ['trilha: e-mail no endereço', 'core/audit.ts', ".replace(/[^/@]+@[^/@]+/g, '[removido]')", '', 'trail'],
  ['trilha: número de documento no endereço', 'core/audit.ts', /\.replace\(\/\\d\{3\}.*?'\[removido\]'\)/, '', 'trail'],
  ['trilha: leitura registrada', 'core/db.ts', "await this.log({ severity: 2, ...(typeof e === 'function' ? e(r) : e) });", '', 'trail'],
  ['trilha: download registrado', E, "await this.db.log({ module: 'system', action: 'export_downloaded'", "void ({ module: 'system', action: 'export_downloaded'", 'trail'],
  ['trilha: código HTTP coberto pela cadeia', 'core/audit.ts', '...(e.httpStatus !== null ? { http_status: e.httpStatus } : {}),', '', 'trail'],
  ['trilha: aviso só para quem consulta a trilha', 'dashboard/dashboard.service.ts', 'if (access.levels.audit) for', 'for', 'trail'],
  ['logotipo: bloco adulterado', 'admin/png.ts', /\|\| crc32\(raw\.subarray\(at \+ 4, end - 4\)\) !== raw\.readUInt32BE\(end - 4\)/, '', 'brand'],
  ['logotipo: imagem diferente do anunciado', 'admin/png.ts', 'if (pixels.length !== expected) throw bad();', '', 'brand'],
  ['logotipo: arquivo original descartado', 'admin/png.ts', 'return { body, width, height };', 'return { body: raw, width, height };', 'brand'],
  ['logotipo: confirmação de identidade', 'controllers.ts', "@Put('brand/:slot') @CanEdit('admin') @Reauth()", "@Put('brand/:slot') @CanEdit('admin')", 'brand'],
  ['titular: nome só para quem responde', 'requests/requests.service.ts', 'holderName: this.canEdit() ? r.holderName : null', 'holderName: r.holderName', 'requests'],
  ['titular: e-mail só para quem responde', 'requests/requests.service.ts', 'holderEmail: edit ? r.holderEmail : null', 'holderEmail: r.holderEmail', 'requests'],
  ['titular: nome oculto nas respostas', 'requests/requests.service.ts', "hideName(s, r.holderName, '[titular]')", 's', 'requests'],
  ['titular: em aberto não perde o contato', 'requests/requests.service.ts', 'const where = { status: { notIn: open }, ', 'const where = { ', 'requests'],
  ['titular: prazo de guarda respeitado', 'requests/requests.service.ts', 'addYears(today(), -holderRetentionYears)', 'today()', 'requests'],
  ['titular: nome removido dos textos', 'requests/requests.service.ts', "hideName(s, r.holderName, MASK)", 's', 'requests'],
  ['titular: trocar o e-mail pede nova confirmação', 'requests/requests.service.ts', '...(reset ? { identityConfirmedAt: null, identityConfirmedBy: null } : {}),', '', 'requests'],
  ['siem: certificado conferido', 'siem/send.ts', 'rejectUnauthorized: true', 'rejectUnauthorized: false', 'siem'],
  ['siem: metadados da nuvem', 'siem/send.ts', "['169.254.0.0', 16], ", '', 'siem'],
  ['siem: IPv4 disfarçado de IPv6', 'siem/send.ts', "(f === 'ipv6' && disguised.check(ip, f))", 'false', 'siem'],
  ['siem: chave não segue para outro endereço', 'siem/siem.service.ts', 'cur.url === next.url && ', '', 'siem'],
  ['siem: só liga depois do teste', 'siem/siem.service.ts', 'if (d.enabled) await this.attempt({ ...next, keys });', '', 'siem'],
  ['siem: uma instância por vez', 'siem/siem.service.ts', '{ leaseUntil: { lt: now } }', '{ id: 1 }', 'siem'],
  ['siem: quebra de linha no evento', 'siem/format.ts', "[k, flat(String(v))]", '[k, String(v)]', 'siem'],
  ['siem: confirmação de identidade', 'controllers.ts', "@Put('siem') @HttpCode(204) @CanEdit('admin') @Reauth()", "@Put('siem') @HttpCode(204) @CanEdit('admin')", 'siem'],
  ['transferência: garantia de cada país', 'inventory/inventory.service.ts', "if (missing.length) throw invalid(missing.map((m) => ({ field: m.field, code: m.code })));", '', 'transfer'],
  ['transferência: país fora da localização', 'inventory/inventory.service.ts', "if (!i || rows.has(`i${i.id}`)) throw invalid([{ field: 'transfers', code: 'INVALID' }]);", 'if (!i) continue;', 'transfer'],
  ['transferência: reconhecimento conferido no cadastro', 'inventory/inventory.service.ts', "recognized: i.recognition !== ''", 'recognized: true', 'transfer'],
  ['transferência: planilha pede a garantia', 'inventory/import.service.ts', "if (lack) return bad(", 'if (false && lack) return bad(', 'transfer'],
  ['transferência: contrato fora da trilha', 'core/audit.ts', "'contractRef', 'explanation', ", '', 'transfer'],
  ['transferência: só país é reconhecido', 'admin/catalog.service.ts', "key === 'locations' ? raw :", 'true ? raw :', 'transfer'],
  ['e-mail: domínio autorizado', 'mail/mail.service.ts', ": c.domains.includes(email.slice(email.lastIndexOf('@') + 1).toLowerCase()) ? null : 'DOMAIN'", ': null', 'mail'],
  ['e-mail: pessoa ativa na hora do envio', 'mail/mail.service.ts', 'where: { id: m.userId, active: true, deletedAt: null }', 'where: { id: m.userId }', 'mail'],
  ['e-mail: aviso não se repete', 'mail/mail.service.ts', 'fresh = due.filter((o) => !had.has(o.key))', "fresh = due.map((o) => ({ ...o, key: o.key + Math.random() }))", 'mail'],
  ['e-mail: uma reserva por mensagem', 'mail/mail.service.ts', "where: { id: m.id, status: 'QUEUED' }, data: { status: 'SENDING'", "where: { id: m.id }, data: { status: 'SENDING'", 'mail'],
  ['e-mail: simulado não chama a Microsoft', 'mail/mail.service.ts', "if (!error && this.real) error =", 'if (!error) error =', 'mail'],
  ['e-mail: chave corresponde ao certificado', 'mail/graph.ts', "if (key.asymmetricKeyType !== 'rsa' || !createPublicKey(key).equals(cert.publicKey))", 'if (false)', 'mail'],
  ['e-mail: confirmação de identidade', 'controllers.ts', "@Put('mail') @HttpCode(204) @CanEdit('admin') @Reauth()", "@Put('mail') @HttpCode(204) @CanEdit('admin')", 'mail'],
  ['dossiê: exige Exportar', 'controllers.ts', "@Post('inventory/activities/:id/dossier') @HttpCode(200) @CanDo('inventory', 'export')", "@Post('inventory/activities/:id/dossier') @HttpCode(200) @CanView('inventory')", 'dossier'],
  ['dossiê: limite por departamento', 'dossier/dossier.service.ts', '!inScope(access.view.inventory, a.process.departmentId)', 'false', 'dossier'],
  ['dossiê: exige ver os DPIAs', 'dossier/dossier.service.ts', '!inScope(access.view.dpia, a.process.departmentId)', 'false', 'dossier'],
  ['dossiê: CPF e e-mail fora do texto', 'dossier/dossier.service.ts', "typeof v === 'string' ? maskHolderData(v) : v", 'v', 'dossier'],
  ['dossiê: aviso de trilha adulterada', 'dossier/dossier.service.ts', "...(chain.ok ? [] : [{ warning: t('dossier.chainBroken') }])", '', 'dossier'],
  ['dossiê: só PDF', 'dossier/dossier.service.ts', "!Buffer.isBuffer(raw) || !raw.subarray(0, 5).equals(Buffer.from('%PDF-'))", '!Buffer.isBuffer(raw)', 'dossier'],
  ['migração: certificado do banco conferido', 'cli/migrate.ts', "u.searchParams.set('sslaccept', 'strict');", '', 'migrate'],
  ['migração: banco remoto só com verify-full', 'cli/migrate.ts', "u.searchParams.get('sslmode') !== 'verify-full') throw", 'false) throw', 'migrate'],
  ['ciclo: data de início respeitada', 'inventory/reader.ts', 'reviewValidUntil(reviewed, p)', "reviewValidUntil(reviewed, { ...p, reviewCycleStart: '' })", 'inventory'],
].filter(([n]) => filter.test(n));
const base = mkdtempSync(join(tmpdir(), 'csd-travas-')); let bad = 0;
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { rmSync(base, { recursive: true, force: true }); process.exit(1); });
/** Cada trabalhador tem a própria cópia do servidor. */
async function worker(n, queue) {
  const dir = join(base, String(n)), api = join(dir, 'apps/api');
  cpSync(join(root, 'apps/api'), api, { recursive: true, filter: (f) => !/\/(dist|coverage|node_modules)$/.test(f) });
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules')); cpSync(join(root, '.env'), join(dir, '.env')); cpSync(join(root, 'tsconfig.base.json'), join(dir, 'tsconfig.base.json'));
  for (let m; (m = queue.shift());) {
    const [name, file, from, to, tests, more = []] = m, path = join(api, 'src', file), original = readFileSync(path, 'utf8'); let code = original, found = true;
    for (const [f, t] of [[from, to], ...more]) { const next = code.replace(f, () => t); if (next === code) found = false; code = next; }
    if (!found) { bad++; console.log(`TRECHO NÃO ENCONTRADO  ${name}`); continue; }
    writeFileSync(path, code);
    const { status, out } = await new Promise((done) => { let out = ''; const p = spawn(process.execPath, [join(root, 'node_modules/vitest/vitest.mjs'), 'run', '--bail=1', ...tests.split(' ').map((t) => `test/${t}.test.ts`)], { cwd: api, env: { ...process.env, LOG_LEVEL: 'silent' } }); p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d)); p.on('exit', (status) => done({ status, out })); });
    writeFileSync(path, original);
    const hit = /(?:FAIL|×)\s+(.+)/.exec(out.replace(/\u001b\[[0-9;]*m/g, ''))?.[1] ?? '';
    if (status === 0) { bad++; console.log(`SEM TESTE  ${name}`); } else console.log(`ok  ${name}  <-  ${hit.replace(/^test\//, '').slice(0, 110)}`);
  }
}
// Com um teste já quebrado, toda trava pareceria provada: antes, tudo precisa passar.
const files = [...new Set(LIST.flatMap((m) => m[4].split(' ')))], clean = spawnSync(process.execPath, [join(root, 'node_modules/vitest/vitest.mjs'), 'run', ...files.map((t) => `test/${t}.test.ts`)], { cwd: join(root, 'apps/api'), env: { ...process.env, LOG_LEVEL: 'silent' }, encoding: 'utf8' });
if (clean.status !== 0) { console.log(clean.stdout.slice(-2000)); console.log('Há teste falhando sem nenhuma trava desligada. Corrija antes.'); rmSync(base, { recursive: true, force: true }); process.exit(1); }
const queue = [...LIST];
try { await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, (_, i) => worker(i, queue))); } finally { rmSync(base, { recursive: true, force: true }); }
console.log(`\n${LIST.length - bad} de ${LIST.length} travas com teste que falha quando são desligadas.`); process.exit(bad ? 1 : 0);
