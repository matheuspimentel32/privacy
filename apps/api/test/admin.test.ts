import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_MATRIX, toCsv } from '@csd/shared';
import { GROUPS, ISSUER, TENANT } from '@csd/dev-idp';
import { type Client, createHarness, dep, type Harness, kit, person } from './harness.js';

let h: Harness, k: Awaited<ReturnType<typeof kit>>, admin: Client, admin2: Client, cgdp: Client, dpo: Client, act = 0;
const item = (name: string, o: Record<string, unknown> = {}) => ({ name, ...o });
beforeAll(async () => {
  h = await createHarness(); k = await kit(h); [admin, admin2, cgdp, dpo] = await Promise.all([h.login('admin', { reauth: true }), h.login('admin-2', { reauth: true }), h.login('cgdp'), h.login('encarregado')]) as [Client, Client, Client, Client];
  act = (await cgdp.post('/inventory/activities', k.activity(await dep(h, 'A'), {}, { systems: [{ id: k.ids.sysA }, { text: 'Sistema Digitado' }] }))).body.id;
});
afterAll(() => h.close());
const file = (e: { body: { id: string } }) => [...h.files.entries()].find(([x]) => x.endsWith(e.body.id))![1];

describe('listas', () => {
  it('renomear reflete nos registros, e a trilha guarda os dois nomes', async () => {
    const v = (await admin.get('/admin/lists/systems/items')).body.find((i: { id: number }) => i.id === k.ids.sysA);
    expect((await admin.put(`/admin/items/${v.id}`, item('Sistema A2', { version: v.version }))).status).toBe(200);
    expect(JSON.stringify((await dpo.get(`/inventory/activities/${act}`)).body.options.systems)).toContain('Sistema A2');
    const e = await h.c.auditEvent.findFirstOrThrow({ where: { action: 'option_renamed' } }); expect([e.before, e.after]).toEqual([{ name: 'Sistema A' }, { name: 'Sistema A2' }]);
  });
  it('item em uso não é excluído; item nunca usado, sim', async () => { expect((await admin.del(`/admin/items/${k.ids.sysA}`)).body.code).toBe('ITEM_IN_USE'); expect((await admin.del(`/admin/items/${k.ids.dlp}`)).status).toBe(204); });
  it('item desativado some do formulário e não entra em registro novo', async () => {
    const id = (await admin.post('/admin/lists/systems/items', item('Desligado'))).body.id; await admin.put(`/admin/items/${id}`, item('Desligado', { active: false, version: 0 }));
    expect((await cgdp.get('/inventory/form')).text).not.toContain('Desligado');
    expect((await cgdp.post('/inventory/activities', k.activity(await dep(h, 'A'), { name: 'N' }, { systems: [{ id }] }))).body.details[0].code).toBe('INACTIVE');
  });
  it('nome repetido é recusado, sem diferenciar acento e maiúscula', async () => { await admin.post('/admin/lists/controls/items', item('Revisão Periódica')); expect((await admin.post('/admin/lists/controls/items', item('REVISAO periodica'))).body.code).toBe('DUPLICATE'); });
  it('base legal exige alcance e confirmação', async () => {
    expect((await admin.post('/admin/lists/legalBases/items', item('Base X'))).status).toBe(422);
    const cur = (await admin.get('/admin/lists/legalBases/items')).body[0], d = item('Base Renomeada', { version: cur.version, appliesCommon: true, appliesSensitive: true, marker: cur.marker });
    expect((await admin.put(`/admin/items/${cur.id}`, d)).body.code).toBe('CONFIRM_REQUIRED'); expect((await admin.put(`/admin/items/${cur.id}`, { ...d, confirm: true })).status).toBe(200);
  });
  it('reordena', async () => { const ids = (await admin.get('/admin/lists/systems/items')).body.map((i: { id: number }) => i.id).reverse(); expect((await admin.put('/admin/lists/systems/order', { ids })).status).toBe(204); expect((await admin.get('/admin/lists/systems/items')).body.map((i: { id: number }) => i.id)).toEqual(ids); });
  it('sugestão só vira oficial com aprovação, ou é mesclada', async () => {
    const s = (await admin.get('/admin/suggestions')).body.find((x: { name: string }) => x.name === 'Sistema Digitado'); expect(s.used).toBe(1);
    expect((await admin.post(`/admin/suggestions/${s.id}/merge`, { targetId: k.ids.sysA })).status).toBe(204); expect(await h.c.activityOption.count({ where: { activityId: act, field: 'systems' } })).toBe(1);
    await h.c.optionItem.create({ data: { listKey: 'systems', name: 'Novo', nameKey: 'novo', status: 'SUGGESTED' } }); const n = (await admin.get('/admin/suggestions')).body.map((x: { id: number }) => x.id);
    expect((await admin.post('/admin/suggestions/approve', { ids: n })).body.approved).toBe(1); expect((await cgdp.get('/inventory/form')).text).toContain('Novo');
  });
  it('a lista de dados pessoais sensíveis aceita também o nome usado antes nas planilhas', async () => {
    const f = toCsv([['Lista', 'Nome'], ['Dados sensíveis', 'Nome anterior'], ['Dados pessoais sensíveis', 'Nome da lei'], ['Lista inventada', 'X']]), p = (await admin.csv('/admin/lists/import/preview', f)).body;
    expect(p).toMatchObject({ created: 2, errors: [{ line: 4, code: 'LIST_UNKNOWN' }] });
  });
  it('importa listas por CSV, com prévia e erros por linha', async () => {
    const f = toCsv([['Lista', 'Nome', 'Explicação', 'Ativo', 'Dados comuns', 'Dados sensíveis', 'Marcador'], ['Localização', 'Brasil', 'País', '', '', '', 'Brasil'], ['Bases legais', 'Sem alcance', '', '', '', '', ''], ['Bases legais', 'Com alcance', '', 'Sim', 'Sim', 'Não', ''], ['Inexistente', 'X', '', '', '', '', '']]);
    const p = await admin.csv('/admin/lists/import/preview', f); expect(p.body).toMatchObject({ created: 2 }); expect(p.body.errors.map((e: { code: string }) => e.code)).toEqual(['BASIS_SCOPE', 'LIST_UNKNOWN']);
    expect(await h.c.optionItem.count({ where: { name: 'Brasil' } })).toBe(0); expect((await admin.csv(`/admin/lists/import/confirm?digest=${p.body.digest}`, f)).body.imported).toBe(2);
    expect(await h.c.optionItem.findFirst({ where: { name: 'Brasil' } })).toMatchObject({ marker: 'brazil', listKey: 'locations' });
    const e = file(await admin.post('/admin/lists/export')); expect((await admin.csv('/admin/lists/import/preview', e)).body).toMatchObject({ created: 0, updated: 0, errors: [] });
  });
  it('o modelo traz só o cabeçalho', async () => { const r = await admin.get('/admin/lists/template'); expect(r.text.trim().split('\r\n').length).toBe(1); expect(r.headers['content-disposition']).toContain('attachment'); });
});

describe('departamentos e processos', () => {
  it('painel, consulta e trilha não aceitam nível de edição, e a tela mostra o nível que vale', async () => {
    const adm = await h.login('admin', { reauth: true }), roles = (await adm.get('/admin/roles')).body as { key: string; levels: Record<string, number>; name: string; departmentScoped: boolean; capabilities: Record<string, boolean>; id: number; version: number }[];
    for (const r of roles) for (const m of ['dashboard', 'lookup', 'audit']) expect(r.levels[m], `${r.name} ${m}`).toBeLessThanOrEqual(1);
    const r = roles.find((x) => x.key === 'cgdp')!, body = { name: r.name, departmentScoped: r.departmentScoped, levels: r.levels, capabilities: r.capabilities, version: r.version };
    expect(r.levels).toMatchObject({ dashboard: 1, lookup: 1, inventory: 2 });
    for (const m of ['dashboard', 'lookup', 'audit']) expect((await adm.put(`/admin/roles/${r.id}`, { ...body, levels: { ...r.levels, [m]: 2 } })).status, m).toBe(422);
    expect((await adm.put(`/admin/roles/${r.id}`, body)).status).toBeLessThan(300);
    expect((await h.c.rolePermission.findMany({ where: { roleId: r.id, module: { in: ['dashboard', 'lookup'] } } })).map((p) => p.level)).toEqual([1, 1]);
  });
  it('processo criado por quem não administra fica como sugestão até aprovar ou mesclar', async () => {
    const A = await dep(h, 'A'), B = await dep(h, 'B'), mk = async (c: Client, name: string, process: string, d = A) => (await c.post('/inventory/activities', k.activity(d, { name, process: { name: process } }))).body.id as number;
    const list = async () => (await admin.get('/admin/suggestions/processes')).body as { id: number; name: string; used: number }[], find = async (n: string) => (await list()).find((x) => x.name === n);
    await mk(admin, 'Do administrador', 'Processo oficial'); expect(await find('PROCESSO OFICIAL')).toBeUndefined();
    const act = await mk(cgdp, 'Digitada', 'Proceso oficial'), s = (await find('PROCESO OFICIAL'))!; expect(s.used).toBe(1);
    const target = await h.c.process.findFirstOrThrow({ where: { name: 'PROCESSO OFICIAL' } });
    await mk(cgdp, 'De outro', 'Outro novo', B); const other = (await find('OUTRO NOVO'))!;
    expect((await admin.post(`/admin/suggestions/processes/${other.id}/merge`, { targetId: target.id })).status).toBe(422);
    expect((await admin.post(`/admin/suggestions/processes/${target.id}/merge`, { targetId: target.id })).status).toBe(422);
    const twin = await mk(cgdp, 'Do administrador', 'Proceso oficial'); expect((await admin.post(`/admin/suggestions/processes/${s.id}/merge`, { targetId: target.id })).body.code).toBe('PROCESS_MERGE_REPEATED');
    await h.c.activity.delete({ where: { id: twin } });
    expect((await admin.post(`/admin/suggestions/processes/${s.id}/merge`, { targetId: target.id })).status).toBe(204);
    expect((await h.c.activity.findUniqueOrThrow({ where: { id: act } })).processId).toBe(target.id); expect(await h.c.process.count({ where: { id: s.id } })).toBe(0);
    expect((await admin.post('/admin/suggestions/processes/approve', { ids: [other.id] })).body.approved).toBe(1); expect(await find('OUTRO NOVO')).toBeUndefined();
    expect(await h.c.auditEvent.count({ where: { action: { in: ['process_approved', 'process_merged'] } } })).toBe(2);
  });
  it('não exclui departamento com processos nem processo com atividades', async () => {
    const d = (await admin.get('/admin/org')).body.find((x: { name: string }) => x.name === 'Departamento A');
    expect((await admin.del(`/admin/departments/${d.id}`)).body.code).toBe('DEPARTMENT_HAS_PROCESSES'); expect((await admin.del(`/admin/processes/${d.processes[0].id}`)).body.code).toBe('PROCESS_HAS_ACTIVITIES');
  });
  it('importa por CSV', async () => {
    const f = toCsv([['Departamento', 'Processo'], ['Departamento C', 'Processo 1'], ['Departamento C', 'Processo 2'], ['Departamento A', ''], ['', 'x']]), p = await admin.csv('/admin/org/import/preview', f);
    expect(p.body).toMatchObject({ created: 3, unchanged: 1 }); expect(p.body.errors.length).toBe(1); await admin.csv(`/admin/org/import/confirm?digest=${p.body.digest}`, f); expect(await h.c.process.count({ where: { department: { name: 'Departamento C' } } })).toBe(2);
  });
});

describe('campos', () => {
  it('campo essencial não é ocultado', async () => { for (const [m, f] of [['inventory', 'personalData'], ['inventory', 'name'], ['dpia', 'inherentRisk'], ['dpia', 'justification'], ['requests', 'nature']]) expect((await admin.put(`/admin/fields/${m}/${f}`, { visible: false, required: true, version: 0 })).body.code).toBe('FIELD_LOCKED'); });
  it('ocultar um campo obrigatório libera o cadastro', async () => {
    await admin.put('/admin/fields/inventory/purposes', { visible: false, required: true, version: 0 }); expect((await cgdp.post('/inventory/activities', k.activity(await dep(h, 'A'), { name: 'Sem finalidade' }, { purposes: [] }))).status).toBe(201);
    expect((await admin.put('/admin/fields/inventory/purposes', { visible: true, required: true, version: 0 })).status).toBe(409); await admin.put('/admin/fields/inventory/purposes', { visible: true, required: true, version: 1 });
  });
  it('campo adicional: obrigatório, escolha única e desativação com valor preservado', async () => {
    const id = (await admin.post('/admin/custom-fields', { module: 'inventory', step: 0, name: 'Volume', type: 'SINGLE', required: true, options: ['Baixo', 'Alto'] })).body.id, A = await dep(h, 'A');
    expect((await cgdp.post('/inventory/activities', k.activity(A, { name: 'C1' }))).body.details).toEqual([{ field: `custom:${id}`, code: 'REQUIRED' }]);
    const o = (await cgdp.get('/inventory/form')).body.lists[`custom:${id}`]; const a = (await cgdp.post('/inventory/activities', k.activity(A, { name: 'C1', custom: { [id]: [{ id: o[0].id }] } }))).body.id;
    await admin.put(`/admin/custom-fields/${id}`, { name: 'Volume', required: true, active: false, version: 0 });
    expect((await cgdp.post('/inventory/activities', k.activity(A, { name: 'C2' }))).status).toBe(201); expect((await cgdp.get(`/inventory/activities/${a}`)).body.custom[0].item.name).toBe('Baixo');
  });
  it('a quantidade de etapas é fixa', async () => { expect((await admin.put('/admin/steps/dpia', { names: ['1', '2', '3', '4', '5'], version: 0 })).status).toBe(422); expect((await admin.put('/admin/steps/inventory', { names: ['1', '2', '3', '4', '5'], version: 0 })).status).toBe(204); });
  it('recusa matriz fora do formato', async () => { for (const m of [{ ...DEFAULT_MATRIX, cells: DEFAULT_MATRIX.cells.slice(1) }, { ...DEFAULT_MATRIX, levels: DEFAULT_MATRIX.levels.map((l) => ({ ...l, color: 'red;background:url(x)' })) }]) expect((await admin.put('/admin/matrix', { matrix: m, version: 0 })).status).toBe(422); });
});

describe('perfis, grupos e pessoas', () => {
  const role = async (key: string) => (await admin.get('/admin/roles')).body.find((r: { key: string }) => r.key === key);
  const body = (r: { name: string; departmentScoped: boolean; levels: object; capabilities: object; version: number }, o: object = {}) => ({ name: r.name, departmentScoped: r.departmentScoped, levels: r.levels, capabilities: r.capabilities, version: r.version, ...o });
  it('ação crítica exige reautenticação recente', async () => {
    await h.c.session.updateMany({ where: { userId: admin.userId }, data: { reauthAt: new Date(Date.now() - 6 * 60_000) } }); const r = await role('cgdp');
    for (const x of [admin.put(`/admin/roles/${r.id}`, body(r)), admin.put('/admin/groups', { objectId: GROUPS.cgdp, name: 'x', roleId: r.id, departmentId: null }), admin.put('/admin/matrix', { matrix: DEFAULT_MATRIX, version: 0 }), admin.post('/admin/backup/export/full'), admin.post('/admin/sso/activate', { confirmation: 'ATIVAR' }), admin.put('/admin/parameters/security', { version: 0, value: {} })]) expect((await x).body.code).toBe('REAUTH_REQUIRED');
    await h.reauth(admin);
  });
  it('ninguém altera o próprio perfil, grupo ou conta', async () => {
    const r = await role('admin'); expect((await admin.put(`/admin/roles/${r.id}`, body(r))).body.code).toBe('OWN_ROLE'); expect((await admin.del(`/admin/groups/${GROUPS.admin}`)).body.code).toBe('OWN_GROUP');
    expect((await admin.del(`/admin/users/${admin.userId}`)).body.code).toBe('OWN_USER');
  });
  it('administrador não pode ganhar revisão nem aprovação', async () => { const r = await role('cgdp'); expect((await admin.put(`/admin/roles/${r.id}`, body(r, { levels: { ...r.levels, admin: 2 } }))).body.code).toBe('ADMIN_CANNOT_DECIDE'); });
  it('mudança de perfil vale na requisição seguinte', async () => {
    const r = await role('cgdp'); await admin.put(`/admin/roles/${r.id}`, body(r, { levels: { ...r.levels, dpia: 0 } })); expect((await cgdp.get('/dpias')).status).toBe(404); await admin.put(`/admin/roles/${r.id}`, body(r, { version: r.version + 1 })); expect((await cgdp.get('/dpias')).status).toBe(200);
  });
  it('o último grupo de administradores não é removido, nem em pedidos simultâneos', async () => {
    const r = await role('admin'), g1 = '00000000-0000-4000-8000-0000000000a1', g2 = '00000000-0000-4000-8000-0000000000a2';
    for (const objectId of [g1, g2]) await h.c.groupRole.create({ data: { objectId, name: objectId, roleId: r.id } });
    const [x, y] = await Promise.all([h.login('auditoria', { groups: [g1] }), h.login('substituto', { groups: [g2] })]); await Promise.all([h.reauth(x), h.reauth(y)]); await h.c.groupRole.delete({ where: { objectId: GROUPS.admin } });
    const res = await Promise.all([x.del(`/admin/groups/${g2}`), y.del(`/admin/groups/${g1}`)]);
    expect(res.filter((q) => q.status === 204).length).toBeLessThanOrEqual(1); expect(await h.c.groupRole.count({ where: { roleId: r.id } })).toBeGreaterThanOrEqual(1);
    await h.c.groupRole.create({ data: { objectId: GROUPS.admin, name: 'admin', roleId: r.id } });
  });
  it('dois administradores não se desativam ao mesmo tempo', async () => {
    const r = await Promise.all([admin.put(`/admin/users/${admin2.userId}/active`, { active: false, version: 0 }), admin2.put(`/admin/users/${admin.userId}/active`, { active: false, version: 0 })]);
    expect(r.filter((x) => x.status === 204).length).toBe(1); await h.c.appUser.updateMany({ data: { active: true } }); [admin, admin2] = [await h.login('admin', { reauth: true }), await h.login('admin-2', { reauth: true })];
  });
  it('excluir apaga nome, e-mail e Object ID e mantém o número', async () => {
    const c = await h.login('colaborador-b'); expect((await admin.del(`/admin/users/${c.userId}`)).status).toBe(204);
    expect(await h.c.appUser.findUnique({ where: { id: c.userId! } })).toMatchObject({ name: null, email: null, objectId: null, active: false }); expect((await c.get('/auth/me')).status).toBe(401);
    expect(await h.c.auditEvent.count({ where: { actorUserId: c.userId } })).toBeGreaterThan(0);
  });
});

describe('SSO pela tela', () => {
  const draft = async (o: object = {}) => { const s = (await admin.get('/admin/sso')).body; return { metadataUrl: '', idpIssuer: ISSUER, loginUrl: 'http://127.0.0.1:4100/sso', logoutUrl: '', tenantId: TENANT, certificates: s.active.certificates.map((c: { value: string }) => c.value), claims: s.defaultClaims, version: s.draft?.version ?? 0, ...o }; };
  it('não ativa sem teste com sucesso; ativa depois do teste e da confirmação', async () => {
    expect((await admin.post('/admin/sso/activate', { confirmation: 'ATIVAR' })).body.code).toBe('SSO_NO_DRAFT'); expect((await admin.put('/admin/sso', await draft())).status).toBe(204);
    expect((await admin.post('/admin/sso/activate', { confirmation: 'ATIVAR' })).body.code).toBe('SSO_NOT_TESTED');
    const t = await admin.post('/admin/sso/test'), browser = String((t.headers['set-cookie'] as unknown as string[])[0]).split(';')[0]!, id = (await h.c.samlRequest.findFirstOrThrow({ orderBy: { createdAt: 'desc' } })).id;
    expect((await h.acs(h.respond(id, person('admin')), browser)).text).toContain('teste=ok'); expect((await admin.post('/admin/sso/activate', { confirmation: 'sim' })).status).toBe(422);
    expect((await admin.post('/admin/sso/activate', { confirmation: 'ATIVAR' })).status).toBe(204); expect((await admin.get('/auth/me')).status).toBe(401); admin = await h.login('admin', { reauth: true });
    expect(await h.c.ssoConfig.count({ where: { status: 'ACTIVE' } })).toBe(1);
  });
  it('recusa chave privada', async () => expect((await admin.put('/admin/sso', await draft({ certificates: ['-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----'] }))).body.code).toBe('CERTIFICATE_INVALID'));
  it.each(['https://mal.example/x', 'http://169.254.169.254/latest/meta-data', 'https://login.microsoftonline.com.mal.example/x', 'http://login.microsoftonline.com/x', 'https://login.microsoftonline.com:8443/x', 'http://127.0.0.1:5432/', 'https://login.microsoftonline.com@mal.example/', 'file:///etc/passwd'])('metadados: não busca %s', async (url) => expect((await admin.post('/admin/sso/metadata', { url })).status).toBe(422));
});

describe('cópia e restauração', () => {
  const state = async () => { const { rows } = await h.owner.query("SELECT (SELECT json_agg(a ORDER BY a.id)::text FROM activity a) || (SELECT json_agg(o ORDER BY o.activity_id, o.field, o.position)::text FROM activity_option o) || (SELECT json_agg(i ORDER BY i.id)::text FROM option_item i) || (SELECT json_agg(c ORDER BY c.id)::text FROM custom_value c) || (SELECT json_agg(d ORDER BY d.id)::text FROM dpia d) || (SELECT json_agg(p ORDER BY p.dpia_id, p.field, p.position)::text FROM dpia_option p) AS t"); return rows[0].t as string; };
  it('restaura o estado da cópia, guarda o anterior e não toca na trilha, perfis nem SSO', async () => {
    await admin.put('/admin/parameters/deadlines', { version: 0, value: { reviewValidityDays: 200, reviewWarningDays: 10, dpiaValidityDays: 300 } }); const author = await h.login('cgdp'); await k.sent(author); await k.draft(author);
    const before = await state(), copy = file(await admin.post('/admin/backup/export/full')), trail = await h.c.auditEvent.findMany({ orderBy: { id: 'asc' } }), groups = await h.c.groupRole.count();
    for (const secret of ['csrf', 'object_id', 'objectId', 'passwordHash', 'nameId', 'certificates']) expect(copy.toString()).not.toContain(secret);
    await h.c.dpia.deleteMany({}); await h.c.activity.deleteMany({}); await admin.post('/admin/lists/systems/items', item('Depois da cópia')); const p = await admin.raw('/admin/backup/preview', copy); expect(p.status).toBe(200); expect(p.body.changes.find((c: { table: string }) => c.table === 'activity').current).toBe(0);
    expect((await admin.raw('/admin/backup/restore?confirmation=nao', copy)).status).toBe(422); expect((await admin.raw('/admin/backup/restore?confirmation=RESTAURAR', copy)).status).toBe(200);
    expect(await state()).toBe(before); expect(await h.c.backupSnapshot.count()).toBe(1); expect(await h.c.groupRole.count()).toBe(groups);
    const now = await h.c.auditEvent.findMany({ orderBy: { id: 'asc' }, take: trail.length }); expect(now).toEqual(trail); expect((await admin.post('/audit/verify')).body.ok).toBe(true);
    // A numeração continua depois da restauração.
    expect((await admin.post('/admin/lists/systems/items', item('Depois de restaurar'))).status).toBe(201);
  });
  it('recusa arquivo adulterado, de outra chave ou malformado', async () => {
    const copy = file(await admin.post('/admin/backup/export/config')).toString(), j = JSON.parse(copy);
    for (const [f, code] of [[copy.replace('"kind":"config"', '"kind":"full"'), 'BACKUP_SIGNATURE'], [JSON.stringify({ ...j, keyId: 'outra' }), 'BACKUP_SIGNATURE'], [JSON.stringify({ ...j, hmac: '0'.repeat(64) }), 'BACKUP_SIGNATURE'], ['{', 'BACKUP_INVALID'], ['null', 'BACKUP_INVALID'], ['{"__proto__":{"admin":1}}', 'BACKUP_INVALID']] as const) for (const u of ['/admin/backup/preview', '/admin/backup/restore?confirmation=RESTAURAR']) expect((await admin.raw(u, Buffer.from(f))).body.code).toBe(code);
  });
  it('só a configuração: atualiza listas e parâmetros sem mexer nos registros', async () => {
    const copy = file(await admin.post('/admin/backup/export/config')), n = await h.c.activity.count(); await h.c.optionItem.updateMany({ where: { name: 'Finalidade A' }, data: { description: 'mudou' } });
    expect((await admin.raw('/admin/backup/restore?confirmation=RESTAURAR', copy)).status).toBe(200); expect((await h.c.optionItem.findFirstOrThrow({ where: { name: 'Finalidade A' } })).description).toBe(''); expect(await h.c.activity.count()).toBe(n);
  });
  it('configuração padrão preserva listas, registros, perfis e SSO', async () => {
    const n = [await h.c.optionItem.count(), await h.c.activity.count(), await h.c.groupRole.count(), await h.c.ssoConfig.count()]; expect((await admin.post('/admin/backup/defaults', { confirmation: 'RESTAURAR' })).status).toBe(204);
    expect([await h.c.optionItem.count(), await h.c.activity.count(), await h.c.groupRole.count(), await h.c.ssoConfig.count()]).toEqual(n); expect((await admin.get('/admin/parameters/deadlines')).body.value.reviewValidityDays).toBe(365); expect((await admin.get('/admin/fields/inventory')).body.steps.names).toBeNull();
  });
});
