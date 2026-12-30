import { expect, type Page, test as setup } from '@playwright/test';
import { EVIL, login, state } from './helpers.js';

/** Texto malicioso gravado em cadastros, atividade, DPIA e solicitação: toda tela é aberta depois disso. */
setup('sessões e texto malicioso gravado', async ({ browser }) => {
  setup.setTimeout(90_000); const pages: Record<string, Page> = {};
  for (const u of ['admin', 'encarregado', 'cgdp', 'colaborador-a', 'colaborador-b', 'auditoria']) { const c = await browser.newContext(), p = await c.newPage(); await login(p, u, '/meu-acesso'); await c.storageState({ path: state(u) }); pages[u] = p; }
  const send = async (u: string, path: string, data: unknown, method: 'post' | 'put' = 'post'): Promise<{ id: number }> => { const r = pages[u]!.request, csrf = ((await (await r.get('/api/auth/me')).json()) as { csrfToken: string }).csrfToken, x = await r[method](`/api${path}`, { data, headers: { 'X-CSRF-Token': csrf } }); expect(x.ok(), `${path}: ${await x.text()}`).toBe(true); return x.json() as Promise<{ id: number }>; };
  const form = async (u: string, path: string) => (await (await pages[u]!.request.get(`/api${path}`)).json()) as { lists: Record<string, { id: number; name: string }[]>; departments: { id: number }[] }, one = (l: { id: number; name: string }[], n = '') => [{ id: l.find((i) => i.name.startsWith(n))!.id }];
  await send('admin', '/admin/lists/systems/items', { name: `Sistema ${EVIL}`, description: EVIL }); const dep = (await send('admin', '/admin/departments', { name: `Área ${EVIL}` })).id; await send('admin', '/admin/processes', { name: `Processo ${EVIL}`, departmentId: dep });
  const f = await form('colaborador-a', '/inventory/form'), l = f.lists;
  const own = await send('colaborador-a', '/inventory/activities', { departmentId: f.departments[0]!.id, process: { name: `Processo ${EVIL}` }, name: `Atividade ${EVIL}`, description: EVIL, role: 'CONTROLLER', essential: true, options: { personalData: [{ text: `Dado ${EVIL}` }], subjects: one(l.subjects!), purposes: one(l.purposes!), legalBases: one(l.legalBases!, 'Obrigação'), systems: one(l.systems!, 'Sistema "') } });
  const d = (await form('cgdp', '/dpias/form')).lists;
  const draft = await send('cgdp', '/dpias', { activityId: own.id });
  await send('cgdp', `/dpias/${draft.id}`, { version: 0, processName: `Processo ${EVIL}`, activityName: `Atividade ${EVIL}`, startDate: '2026-01-10', role: 'CONTROLLER', internationalTransfer: false, allDataNecessary: true, inherent: { p: 3, i: 3 }, residual: { p: 2, i: 2 }, justification: `Texto de justificativa ${EVIL}`, options: { personalData: one(d.personalData!), subjects: one(d.subjects!), volume: one(d.volumes!), purposes: one(d.purposes!), legalBasis: one(d.legalBases!, 'Obrigação'), sharing: one(d.sharing!, 'Sem'), retention: one(d.retentionDpia!), risks: one(d.risks!), impacts: one(d.impacts!), controls: one(d.controls!) } }, 'put');
  const q = (await form('encarregado', '/requests/form')).lists;
  await send('encarregado', '/requests', { holderName: `Titular ${EVIL}`.slice(0, 120), holderEmail: 'titular@example.com', linkId: q.subjects![0]!.id, natureId: q.requestNatures![0]!.id, channelId: q.requestChannels![0]!.id, receivedAt: '2026-12-20', description: EVIL });
});
