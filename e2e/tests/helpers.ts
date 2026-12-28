import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';

export async function login(page: Page, user: string, to = '/'): Promise<void> {
  await page.goto(`/entrar?returnTo=${encodeURIComponent(to)}`);
  await page.getByRole('link', { name: 'Entrar com a conta Microsoft' }).click();
  await page.locator(`button[value="${user}"]`).click();
  await expect(page.getByRole('button', { name: 'Sair', exact: true })).toBeVisible();
}
/** Menu com digitação: escolhe itens existentes ou inclui um novo. */
export async function choose(scope: Page | Locator, name: string, ...items: string[]): Promise<void> {
  const box = scope.getByRole('combobox', { name, exact: true });
  for (const i of items) { await box.fill(i); await box.press('Enter'); }
  await box.press('Escape');
}
export const yes = (page: Page, question: RegExp, answer = 'Sim') => page.getByRole('group', { name: question }).getByRole('radio', { name: answer }).check();
export async function accessible(page: Page, where: string): Promise<void> {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(r.violations.map((v) => `${where}: ${v.id} em ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}
export async function fits(page: Page, where: string): Promise<void> {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(scroll, `${where}: rolagem horizontal da página`).toBeLessThanOrEqual(width!);
}
/** Falha em erro de JavaScript ou recurso barrado pela CSP. */
export function watch(page: Page): string[] {
  const out: string[] = [];
  page.on('pageerror', (e) => out.push(`erro: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of (401|403|404|409|422)/.test(m.text())) out.push(m.text()); });
  return out;
}
/** Listas fictícias, carregadas pela própria tela de importação. */
export const LISTS = `Lista;Nome;Explicação;Explicação para dado sensível;Ativo;Dados comuns;Dados sensíveis;Marcador
Dados pessoais;Nome completo;Identifica a pessoa;;Sim;;;
Dados pessoais;Endereço;;;Sim;;;
Dados sensíveis;Biometria;;;Sim;;;
Titulares e vínculos;Pessoa funcionária;;;Sim;;;
Titulares e vínculos;Criança dependente;;;Sim;;;Crianças e adolescentes
Finalidades;Controle de acesso;;;Sim;;;
Bases legais;Obrigação legal;Comum;Sensível;Sim;Sim;Sim;
Bases legais;Interesse legítimo;Comum;;Sim;Sim;Não;Legítimo interesse
Origem;A própria pessoa;;;Sim;;;
Sistemas e repositórios;Sistema Fictício;;;Sim;;;
Compartilhamento;Sem compartilhamento;;;Sim;;;Não há compartilhamento
Compartilhamento;Fornecedor fictício;;;Sim;;;
Controles;Controle de senha;;;Sim;;;
Controles;Cópia de segurança;;;Sim;;;
Localização;País local;;;Sim;;;Brasil
Localização;País distante;;;Sim;;;
Como o titular acessa;Pelo canal interno;;;Sim;;;
Justificativas de não essencialidade;Exigência antiga;;;Sim;;;
Retenção (inventário);5 anos;;;Sim;;;
Retenção (DPIA);5 anos;;;Sim;;;
Quantidade de titulares;Até 100;;;Sim;;;
Riscos;Acesso indevido;;;Sim;;;
Impactos aos titulares;Constrangimento;;;Sim;;;
Naturezas de solicitação;Acesso aos dados;;;Sim;;;
Canais de recebimento;E-mail;;;Sim;;;
Lista que não existe;Item;;;Sim;;;
`;
/** Sessão guardada de cada pessoa fictícia, para não repetir a entrada em cada tela. */
export const state = (user: string): string => `test-results/sessao-${user}.json`;
export const EVIL = '"><img src=x onerror=window.__xss=1><script>window.__xss=1</script>';
