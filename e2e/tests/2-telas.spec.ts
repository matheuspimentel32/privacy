import { expect, test } from '@playwright/test';
import { accessible, fits, login, watch } from './helpers.js';

/** Pasta opcional para guardar capturas das telas. */
const SHOTS = process.env.E2E_SHOTS;
const ALL = ['/', '/inventario', '/consulta', '/dpias', '/titulares', '/avisos', '/meu-acesso', '/nao-existe'];
const ROUTES: Record<string, string[]> = {
  encarregado: [...ALL, '/inventario/1', '/dpias/1', '/titulares/1', '/titulares/nova'],
  cgdp: ['/inventario/1/editar', '/inventario/importar', '/inventario/conferir-dossie', '/inventario/nova', '/dpias/1/editar', '/dpias/novo'],
  admin: ['/administracao', '/administracao/cadastros', '/administracao/cadastros?aba=org', '/administracao/cadastros?aba=suggestions', '/administracao/cadastros/legalBases', '/administracao/configuracoes', '/administracao/configuracoes?aba=matrix', '/administracao/configuracoes?aba=requests', '/administracao/configuracoes?aba=deadlines', '/administracao/configuracoes?aba=officer', '/administracao/autenticacao', '/administracao/seguranca', '/administracao/seguranca?aba=groups', '/administracao/seguranca?aba=users', '/administracao/seguranca?aba=session', '/administracao/seguranca?aba=siem', '/administracao/notificacoes', '/administracao/identidade', '/administracao/copia', '/administracao/trilha'],
};
for (const [user, routes] of Object.entries(ROUTES)) test(`${user}: acessibilidade, largura e CSP em todas as telas`, async ({ page }) => {
  test.setTimeout(150_000);
  const problems = watch(page); await login(page, user);
  for (const r of routes) {
    await page.goto(r); await expect(page.locator('h1').first()).toBeVisible(); await expect(page.getByText('Carregando', { exact: true })).toHaveCount(0);
    for (const width of [390, 768, 1366, 1920]) { await page.setViewportSize({ width, height: 900 }); await fits(page, `${r} em ${width}`); if (width === 390 || width === 1366) { await accessible(page, `${r} em ${width}`); if (SHOTS) await page.screenshot({ path: `${SHOTS}/${r.replace(/\W+/g, '_') || 'painel'}-${width}.png`, fullPage: true }); } }
  }
  expect(problems).toEqual([]);
});
