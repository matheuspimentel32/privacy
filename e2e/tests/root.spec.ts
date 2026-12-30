import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { accessible, fits, login, watch } from './helpers.js';

test('instalação: root troca a senha, configura e ativa o SSO', async ({ page }) => {
  test.setTimeout(60_000);
  const problems = watch(page), first = readFileSync(fileURLToPath(new URL('../../.dev/e2e-root.txt', import.meta.url)), 'utf8').trim(), password = ['frase', 'longa', 'de', 'teste', '7'].join(' ');
  await page.goto('/'); await expect(page.getByText('ainda não foi configurado')).toBeVisible(); await accessible(page, 'entrada');
  await page.getByLabel('Usuário').fill('root'); await page.getByLabel('Senha').fill('errada'); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page.getByText('Usuário ou senha inválidos.')).toBeVisible();
  await page.getByLabel('Senha').fill(first); await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByText('O sistema permanece bloqueado até a troca.')).toBeVisible(); await expect(page.getByRole('navigation')).toHaveCount(0); await accessible(page, 'troca de senha');
  await page.getByLabel('Nova senha', { exact: true }).fill(password); await page.getByLabel('Repita a nova senha').fill(password); await page.getByRole('button', { name: 'Salvar nova senha' }).click();
  await expect(page.getByText('Conta root em uso.')).toBeVisible();
  await page.goto('/meu-acesso'); await expect(page.getByText('A conta root tem acesso fixo')).toBeVisible(); await expect(page.getByText('grupos da sua conta Microsoft')).toHaveCount(0); await accessible(page, 'meu acesso da root');
  // A senha acabou de ser definida: vale como confirmação de identidade.
  await page.goto('/administracao/seguranca?aba=groups'); await expect(page.getByText('Identidade confirmada.')).toBeVisible(); const d = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Vincular grupo' }).click(); await d.getByLabel(/^Nome do grupo/).fill('Grupo fictício'); await d.getByLabel(/^Object ID/).fill('00000000-0000-4000-8000-000000000001'); await d.getByLabel('Perfil').selectOption({ index: 1 }); await d.getByRole('button', { name: 'Salvar' }).click(); await expect(page.getByText('Alterações salvas.')).toBeVisible();
  await page.goto('/administracao/autenticacao'); await expect(page.getByRole('button', { name: 'Ativar' })).toBeDisabled();
  await page.getByLabel('URL de metadados de federação').fill('http://127.0.0.1:4100/federationmetadata.xml'); await page.getByRole('button', { name: 'Ler metadados' }).click(); await expect(page.getByLabel('ID do tenant')).toHaveValue(/^2000/);
  await page.getByRole('button', { name: 'Salvar rascunho' }).click(); await expect(page.getByText('Ainda não testado.')).toBeVisible(); await page.getByRole('button', { name: 'Testar' }).click(); await page.locator('button[value="admin"]').click();
  await expect(page.getByText('Teste concluído.')).toBeVisible(); await fits(page, 'autenticação');
  await page.getByRole('button', { name: 'Ativar' }).click(); await d.getByLabel('Digite ATIVAR para confirmar').fill('ATIVAR'); await d.getByRole('button', { name: 'Ativar' }).click();
  // A root segue como conta de emergência: a sessão continua e, na entrada, os campos dela ficam acima do botão da Microsoft.
  await expect(page.getByText('Configuração ativada.')).toBeVisible(); await expect(page.getByText('Conta root em uso.')).toBeVisible(); await page.getByRole('button', { name: 'Sair', exact: true }).click();
  await expect(page).toHaveURL(/entrar/); await expect(page.getByRole('link', { name: 'Entrar com a Microsoft' })).toBeVisible(); await expect(page.getByLabel('Usuário')).toBeVisible(); await accessible(page, 'conta de emergência'); await fits(page, 'entrada'); await page.getByLabel('Usuário').fill('root'); await page.getByLabel('Senha').fill(password); await page.getByRole('button', { name: 'Entrar' }).click(); await expect(page.getByText('Conta root em uso.')).toBeVisible(); await page.getByRole('button', { name: 'Sair', exact: true }).click(); await expect(page).toHaveURL(/entrar/);
  await login(page, 'admin'); expect(problems).toEqual([]);
});
