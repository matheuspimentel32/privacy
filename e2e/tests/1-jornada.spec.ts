import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { accessible, choose, fits, LISTS, login, watch, yes } from './helpers.js';

// Um teste usa o que o anterior cadastrou: a ordem importa, mas uma falha não esconde as seguintes.
test.describe.configure({ mode: 'default' });
const JUSTIFY = 'O controle de senha reduz a probabilidade de acesso indevido.';
let problems: string[] = [];
test.beforeEach(({ page }) => { problems = watch(page); });
test.afterEach(() => { expect(problems).toEqual([]); });
async function download(page: Page, name: string): Promise<Buffer> {
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).first().click()]);
  return readFileSync(await d.path());
}

test('administrador importa as listas: prévia não grava, linha com erro é pulada', async ({ page }) => {
  await login(page, 'admin', '/administracao/cadastros');
  await page.getByRole('button', { name: 'Importar CSV' }).click();
  const [tpl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Baixar modelo' }).click()]);
  expect(readFileSync(await tpl.path(), 'utf8')).toContain('"Lista";"Nome";"Explicação"');
  await page.getByLabel('Arquivo CSV').setInputFiles({ name: 'listas.csv', mimeType: 'text/csv', buffer: Buffer.from(LISTS) });
  await expect(page.getByText('Lista desconhecida')).toBeVisible();
  await page.getByRole('button', { name: 'Importar 25 registros' }).click();
  await expect(page.getByText('25 registros importados.')).toBeVisible();
  await page.getByRole('link', { name: 'Bases legais' }).click();
  await expect(page.getByRole('cell', { name: /^Interesse legítimo Regra/ })).toBeVisible();
});

test('colaborador cadastra atividade nas cinco etapas e não a revisa', async ({ page }) => {
  await login(page, 'colaborador-a', '/inventario/nova');
  await page.getByRole('button', { name: 'Salvar atividade' }).click();
  await expect(page.getByText('Falta preencher:')).toBeVisible();
  await expect(page.getByLabel(/^Dono do processo/)).toHaveValue(/\d+/);
  await choose(page, 'Processo', 'processo fictício');
  await page.getByLabel(/^Nome da atividade/).fill('controle fictício'); await page.getByLabel(/^Descrição/).fill('Registro de entrada e saída.');
  await choose(page, 'Dados pessoais', 'Nome completo', 'Dado inventado'); await choose(page, 'Dados pessoais sensíveis', 'Biometria'); await choose(page, 'Categoria de titulares', 'Pessoa funcionária');
  await page.getByRole('button', { name: 'Avançar' }).click();
  await page.getByRole('radio', { name: /^Controlador/ }).check(); await choose(page, 'Finalidade', 'Controle de acesso'); await yes(page, /essenciais/); await choose(page, 'Base legal', 'Interesse legítimo');
  await expect(page.getByText('não consta do art. 11')).toBeVisible();
  await page.getByRole('button', { name: 'Avançar' }).click();
  await choose(page, 'Sistemas e repositórios', 'Sistema Fictício'); await choose(page, 'Localização geográfica', 'País distante');
  // Um país fora do Brasil pede a garantia. Cláusula sem contrato é recusada, e não há como anexar arquivo.
  const abroad = page.getByRole('group', { name: 'País distante' }); await expect(abroad.getByText(/Contrato com um fornecedor|cláusulas/i).first()).toBeVisible(); await expect(page.locator('input[type=file]')).toHaveCount(0);
  await abroad.getByRole('radio', { name: /^País reconhecido pela ANPD/ }).check(); await expect(abroad.getByText(/não consta como reconhecido/)).toBeVisible();
  await abroad.getByRole('radio', { name: /^Cláusulas-padrão da ANPD/ }).check(); await page.getByRole('button', { name: 'Salvar atividade' }).click(); await expect(page.getByText('Falta preencher:')).toBeVisible();
  await abroad.getByRole('radio', { name: /^Ainda não sei/ }).check();
  await accessible(page, 'atividade'); await fits(page, 'atividade');
  await page.getByRole('button', { name: 'Salvar atividade' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'CONTROLE FICTÍCIO' })).toBeVisible();
  await expect(page.getByText('Pendente de revisão').first()).toBeVisible(); await expect(page.getByText('Completar transferência internacional')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Marcar como revisada' })).toHaveCount(0);
  await expect(page.getByText('RESTRITO')).toHaveCount(0);
});

test('teclado: menu abre, setas navegam, Enter inclui, Backspace remove e Esc fecha', async ({ page }) => {
  await login(page, 'colaborador-a', '/inventario/nova');
  const box = page.getByRole('combobox', { name: 'Dados pessoais', exact: true });
  await box.click(); await expect(page.getByRole('option', { name: /Nome completo/ })).toBeVisible();
  await box.press('ArrowDown'); await box.press('Enter');
  await expect(page.getByRole('button', { name: 'Remover Endereço' })).toBeVisible();
  await box.press('Backspace'); await expect(page.getByRole('button', { name: 'Remover Endereço' })).toHaveCount(0);
  await box.press('Escape'); await expect(page.getByRole('option').first()).toBeHidden();
  await page.getByRole('link', { name: 'DPIAs' }).click();
  await expect(page.getByRole('dialog', { name: 'Sair sem salvar' })).toBeVisible();
  await page.getByRole('button', { name: 'Continuar editando' }).click(); await expect(page).toHaveURL(/inventario\/nova/);
});

test('outro departamento não vê a atividade; o CGDP revisa', async ({ browser }) => {
  const b = await (await browser.newContext()).newPage(); await login(b, 'colaborador-b', '/inventario');
  await expect(b.getByRole('button', { name: /Departamento B/ })).toBeVisible(); await expect(b.getByText('Departamento A')).toHaveCount(0);
  await b.goto('/inventario/1'); await expect(b.getByText('Esta página não existe ou você não tem acesso a ela.')).toBeVisible();
  const c = await (await browser.newContext()).newPage(); await login(c, 'cgdp', '/inventario');
  await c.getByRole('button', { name: /Departamento A/ }).click(); await c.getByRole('button', { name: /PROCESSO FICTÍCIO/ }).click(); await c.getByRole('link', { name: 'CONTROLE FICTÍCIO' }).click();
  await expect(c.getByRole('button', { name: 'Devolver para ajuste' })).toBeDisabled();
  await c.getByRole('button', { name: 'Marcar como revisada' }).click(); await expect(c.getByText('Revisado pelo CGDP')).toBeVisible();
});

test('exportação em CSV e PDF pelo armazenamento real', async ({ page }) => {
  await login(page, 'encarregado', '/inventario');
  const csv = await download(page, 'Exportar CSV'); expect(csv.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf])); expect(csv.toString()).toContain('CONTROLE FICTÍCIO');
  expect((await download(page, 'Exportar PDF')).subarray(0, 5).toString()).toBe('%PDF-');
});

test('consulta responde onde o dado está', async ({ page }) => {
  await login(page, 'cgdp', '/consulta');
  await choose(page, 'Valor', 'Nome completo'); await expect(page).toHaveURL(/itemId=\d+/);
  await page.getByRole('button', { name: /Sistema Fictício/ }).click(); await expect(page.getByLabel('Consultar por')).toHaveValue('systems');
  await expect(page.getByRole('link', { name: 'CONTROLE FICTÍCIO' })).toBeVisible();
});

test('atividade que requer DPIA cria o rascunho ligado, que pode ser salvo incompleto', async ({ page }) => {
  await login(page, 'cgdp', '/inventario/nova');
  await page.getByLabel(/^Dono do processo/).selectOption({ label: 'Departamento A' }); await choose(page, 'Processo', 'processo fictício');
  await page.getByLabel(/^Nome da atividade/).fill('ponto fictício'); await page.getByLabel(/^Descrição/).fill('Registro de ponto.');
  await choose(page, 'Dados pessoais', 'Nome completo'); await choose(page, 'Categoria de titulares', 'Criança dependente');
  await page.getByRole('button', { name: 'Avançar' }).click(); await page.getByRole('radio', { name: /^Controlador/ }).check(); await choose(page, 'Finalidade', 'Controle de acesso'); await yes(page, /essenciais/); await choose(page, 'Base legal', 'Interesse legítimo');
  await page.getByRole('button', { name: /^5\. / }).click(); await choose(page, 'Prazo de retenção', '5 anos'); await page.getByRole('radio', { name: 'Requer DPIA' }).check();
  await page.getByRole('button', { name: 'Salvar atividade' }).click(); await expect(page.getByText('O rascunho do DPIA foi criado.')).toBeVisible();
  await expect(page.getByText('Rascunho', { exact: true })).toBeVisible(); await page.getByRole('link', { name: 'Abrir DPIA' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'PONTO FICTÍCIO' })).toBeVisible(); await expect(page.getByText('Interesse legítimo')).toBeVisible(); await expect(page.getByText('5 anos')).toBeVisible();
  await accessible(page, 'rascunho'); await fits(page, 'rascunho');
  await page.getByRole('link', { name: 'Preencher' }).click(); await page.getByLabel(/^Início do tratamento/).fill('2026-01-10');
  await page.getByRole('button', { name: /^7\. / }).click(); await expect(page.getByText('Para enviar, falta preencher:')).toBeVisible(); await expect(page.getByRole('button', { name: 'Enviar para aprovação' })).toBeDisabled();
  await page.getByRole('button', { name: 'Salvar rascunho' }).click(); await expect(page.getByText('Rascunho salvo.')).toBeVisible(); await expect(page.getByText('10/01/2026')).toBeVisible();
});

test('atividade muda: o rascunho mostra a diferença e se atualiza; "Não requer" pede justificativa', async ({ page }) => {
  await login(page, 'cgdp', '/dpias'); await page.getByRole('link', { name: 'PONTO FICTÍCIO' }).click(); await page.getByRole('link', { name: 'PONTO FICTÍCIO' }).click();
  await page.getByRole('button', { name: 'Editar', exact: true }).click(); await page.getByRole('button', { name: /^5\. / }).click(); await choose(page, 'Controles de segurança', 'Cópia de segurança');
  await page.getByRole('radio', { name: 'Não requer' }).check(); await page.getByRole('button', { name: 'Salvar atividade' }).click();
  const ask = page.getByRole('dialog', { name: 'Cancelar o rascunho do DPIA' }); await expect(ask.getByRole('button', { name: 'Salvar e cancelar o rascunho' })).toBeDisabled(); await accessible(page, 'cancelar rascunho'); await ask.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await page.getByRole('radio', { name: 'Requer DPIA' }).check(); await page.getByRole('button', { name: 'Salvar atividade' }).click(); await page.getByRole('link', { name: 'Abrir DPIA' }).click();
  await expect(page.getByText('Controles implementados.')).toBeVisible(); await page.getByRole('button', { name: 'Atualizar com os dados do inventário' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Atualizar com os dados do inventário' }).click(); await expect(page.getByText('Rascunho atualizado com o inventário.')).toBeVisible(); await expect(page.getByText('Campos diferentes:')).toHaveCount(0);
});

test('Novo DPIA começa pela escolha da atividade', async ({ page }) => {
  await login(page, 'cgdp', '/dpias/novo'); const go = page.getByRole('button', { name: 'Criar rascunho' }); await expect(go).toBeDisabled();
  await page.getByRole('combobox', { name: 'Atividade do inventário' }).fill('ponto'); await expect(page.getByRole('option', { name: 'Nenhuma opção encontrada.' })).toBeVisible();
  await accessible(page, 'novo DPIA'); await fits(page, 'novo DPIA'); await choose(page, 'Atividade do inventário', 'CONTROLE FICTÍCIO'); await go.click(); await expect(page).toHaveURL(/dpias\/\d+\/editar/);
  await expect(page.getByLabel(/^Atividade/)).toHaveValue('CONTROLE FICTÍCIO'); await expect(page.getByLabel(/^Atividade/)).toBeDisabled();
});

test('DPIA: sete etapas, regras da base legal e do risco residual', async ({ page }) => {
  await login(page, 'cgdp', '/dpias'); await page.getByRole('row', { name: /PONTO FICTÍCIO/ }).getByRole('link', { name: 'Preencher' }).click();
  const next = page.getByRole('button', { name: 'Avançar' }); await expect(page.getByLabel(/^Início do tratamento/)).toHaveValue('2026-01-10'); await next.click();
  await choose(page, 'Quantidade de titulares', 'Até 100'); await expect(page.getByText('art. 14')).toBeVisible(); await next.click();
  await next.click();
  await expect(page.getByRole('button', { name: 'Remover Interesse legítimo' })).toBeVisible(); await choose(page, 'Compartilhado com', 'Fornecedor fictício', 'Sem compartilhamento');
  await expect(page.getByRole('button', { name: 'Remover Fornecedor fictício' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Remover 5 anos' })).toBeVisible(); await yes(page, /transferência internacional/, 'Não'); await yes(page, /são necessários/);
  // Dado sensível torna a base incompatível, e o campo é limpo.
  await page.getByRole('button', { name: /^2\. / }).click(); await choose(page, 'Dados pessoais sensíveis', 'Biometria'); await next.click(); await next.click();
  await expect(page.getByRole('button', { name: 'Remover Interesse legítimo' })).toHaveCount(0); await choose(page, 'Base legal', 'Obrigação legal'); await next.click();
  await choose(page, 'Riscos', 'Acesso indevido'); await choose(page, 'Impactos aos titulares', 'Constrangimento'); await page.getByRole('button', { name: /^Impacto Perdas Graves, probabilidade Eventual/ }).click(); await next.click();
  await page.getByRole('button', { name: 'Remover Cópia de segurança' }).click(); await next.click();
  await expect(page.getByRole('button', { name: /^Impacto Perdas Pequenas, probabilidade Raro:/ })).toBeDisabled();
  await page.getByRole('button', { name: 'Voltar', exact: true }).click(); await choose(page, 'Controles implementados', 'Controle de senha'); await next.click();
  await expect(page.getByRole('button', { name: /^Impacto Perdas Gravíssimas, probabilidade Raro:/ })).toBeDisabled();
  await page.getByRole('button', { name: /^Impacto Perdas Moderadas, probabilidade Raro:/ }).click(); await page.getByLabel(/^Justificativa/).fill(JUSTIFY);
  await accessible(page, 'DPIA'); await fits(page, 'DPIA');
  await page.getByRole('button', { name: 'Enviar para aprovação' }).click(); await expect(page.getByText('Pendente de aprovação').first()).toBeVisible();
});

test('Encarregado aprova com ajuste, confirma a identidade e o parecer é mantido', async ({ page }) => {
  await login(page, 'encarregado', '/dpias'); await page.getByRole('link', { name: 'PONTO FICTÍCIO' }).click();
  await page.getByRole('button', { name: /^Impacto Perdas Graves, probabilidade Eventual/ }).click();
  await expect(page.getByRole('button', { name: 'Aprovar com ajuste' })).toBeDisabled();
  await page.getByLabel(/^Parecer/).fill('Risco mantido alto até a revisão.'); await page.getByRole('button', { name: 'Aprovar com ajuste' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmar identidade' }).click(); await page.locator('button[value="encarregado"]').click();
  await expect(page.getByText('O que você havia preenchido foi mantido.')).toBeVisible(); await expect(page.getByLabel(/^Parecer/)).toHaveValue('Risco mantido alto até a revisão.');
  await page.getByRole('button', { name: 'Aprovar com ajuste' }).click(); await expect(page.getByText('O DPIA seguiu para a análise de riscos.')).toBeVisible(); await expect(page.getByText('de Baixo para Alto')).toBeVisible(); await expect(page.getByText('Aguardando análise de riscos').first()).toBeVisible();
});

test('risco Alto passa por GRC e pelo aceite do departamento, com identidade confirmada', async ({ page }) => {
  const confirm = async (who: string) => { await page.getByRole('dialog').getByRole('button', { name: 'Confirmar identidade' }).click(); await page.locator(`button[value="${who}"]`).click(); await expect(page.getByText('O que você havia preenchido foi mantido.')).toBeVisible(); }, leave = () => page.context().clearCookies();
  // GRC chega pelo indicador do Painel e não vê Titulares.
  await login(page, 'riscos'); await expect(page.getByRole('link', { name: 'Titulares' })).toHaveCount(0); await page.getByRole('link', { name: /Aguardando análise de riscos/ }).click(); await page.getByRole('link', { name: 'PONTO FICTÍCIO' }).click();
  const good = page.getByRole('button', { name: 'Parecer favorável' }); await expect(good).toBeDisabled(); await page.getByLabel(/^Parecer de GRC/).fill('Risco conhecido e acompanhado.'); await page.getByLabel(/^Condições/).fill('Revisar o controle em 90 dias.');
  await accessible(page, 'análise de riscos'); await fits(page, 'análise de riscos'); await good.click(); await confirm('riscos'); await good.click(); await expect(page.getByText('O DPIA seguiu para o aceite do risco.')).toBeVisible(); await expect(good).toHaveCount(0); await leave();
  // Quem aceita vê os dois pareceres antes e informa a data dentro do prazo.
  await login(page, 'gestor-a', '/dpias?status=RISK_ACCEPTANCE'); await page.getByRole('link', { name: 'PONTO FICTÍCIO' }).click(); const box = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Aceite do risco', exact: true }) }), ok = page.getByRole('button', { name: 'Aceitar o risco' });
  for (const x of ['Risco mantido alto até a revisão.', 'Risco conhecido e acompanhado.', 'Revisar o controle em 90 dias.', 'Controle de senha', 'Alto']) await expect(box.getByText(x).first()).toBeVisible();
  await page.getByLabel(/^Justificativa/).fill('Aceito até a troca do controle.'); await page.getByLabel(/^Data de reavaliação/).fill('2099-01-01'); await expect(page.getByText('Escolha uma data futura, dentro do prazo máximo.')).toBeVisible(); await expect(ok).toBeDisabled();
  await page.getByLabel(/^Data de reavaliação/).fill(new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10)); await accessible(page, 'aceite do risco'); await page.setViewportSize({ width: 390, height: 800 }); await fits(page, 'aceite do risco no celular'); await page.setViewportSize({ width: 1366, height: 900 });
  await ok.click(); await confirm('gestor-a'); await ok.click(); await expect(page.getByText('Risco aceito. DPIA aprovado.')).toBeVisible(); await expect(page.getByText('Aprovado com risco aceito').first()).toBeVisible();
  await page.goto('/'); await expect(page.getByRole('link', { name: /Aceites vencidos ou a vencer em 30 dias/ })).toContainText('1');
});

test('auditor gera o dossiê e confere o arquivo; um caractere trocado é acusado', async ({ page }) => {
  await login(page, 'auditoria', '/dpias'); await page.getByRole('link', { name: 'PONTO FICTÍCIO' }).click(); await page.getByRole('button', { name: 'Gerar dossiê' }).click();
  const box = page.getByRole('dialog'); await expect(box.getByText('não reconhece nomes')).toBeVisible(); await accessible(page, 'antes do dossiê');
  const [d] = await Promise.all([page.waitForEvent('download'), box.getByRole('button', { name: 'Gerar dossiê' }).click()]), pdf = readFileSync(await d.path()); expect(pdf.subarray(0, 5).toString()).toBe('%PDF-'); await expect(box.getByText(/^[0-9a-f]{64}$/)).toBeVisible();
  await page.goto('/inventario'); await page.getByRole('link', { name: 'Conferir dossiê' }).click(); const send = (buffer: Buffer) => page.getByLabel('Arquivo do dossiê, em PDF').setInputFiles({ name: 'dossie.pdf', mimeType: 'application/pdf', buffer });
  await send(pdf); await expect(page.getByText('Arquivo idêntico')).toBeVisible(); await accessible(page, 'dossiê idêntico'); const other = Buffer.from(pdf); other[other.length - 2] = other[other.length - 2]! ^ 1; await send(other); await expect(page.getByText('Arquivo alterado')).toBeVisible();
});

test('aviso por e-mail simulado: o teste aparece no histórico e nada sai', async ({ page }) => {
  await login(page, 'admin', '/administracao/notificacoes'); await page.getByRole('button', { name: 'Confirmar identidade' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Confirmar identidade' }).click(); await page.locator('button[value="admin"]').click(); await expect(page.getByText('Identidade confirmada.')).toBeVisible(); await expect(page.getByText('Simulado', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Enviar teste para mim' }).click(); await page.getByRole('button', { name: 'Ver mensagem' }).first().click(); await expect(page.getByRole('dialog').getByText('CSD Privacy: teste de envio')).toBeVisible(); await accessible(page, 'mensagem simulada');
});

test('titulares: CPF recusado, identidade antes da resposta, réplica reabre', async ({ page }) => {
  await login(page, 'encarregado', '/titulares/nova');
  await page.getByLabel(/^Nome do titular/).fill('Contato do CPF 529.982.247-25'); await expect(page.getByText('Remova o CPF ou o e-mail deste campo.')).toBeVisible();
  await page.getByLabel(/^Nome do titular/).fill('Titular Fictício'); await page.getByLabel(/^E-mail do titular/).fill('titular@example.com');
  await page.getByLabel(/^Vínculo/).selectOption({ label: 'Pessoa funcionária' }); await page.getByLabel(/^Natureza/).selectOption({ label: 'Acesso aos dados' }); await page.getByLabel(/^Canal/).selectOption({ label: 'E-mail' }); await page.getByLabel(/^Descrição/).fill('Pede cópia dos dados.');
  await page.getByRole('button', { name: 'Registrar solicitação' }).click(); await expect(page.getByRole('heading', { name: 'TIT-0001' })).toBeVisible();
  await expect(page.getByText('Sistema Fictício (1)')).toBeVisible(); await expect(page.getByRole('radio', { name: /^Resposta da Companhia/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Registrar identidade confirmada' }).click();
  const text = page.getByLabel(/^Texto da resposta/); await expect(text).toHaveValue(/Titular Fictício[\s\S]*TIT-0001/); await expect(page.getByRole('button', { name: 'Registrar interação' })).toBeDisabled();
  await text.fill('Segue a cópia solicitada.'); await page.getByRole('button', { name: 'Registrar interação' }).click(); await expect(page.getByText('Respondida', { exact: true })).toBeVisible();
  await accessible(page, 'titular');
  await page.getByLabel(/^Resumo da manifestação/).fill('Pede complemento.'); await page.getByRole('button', { name: 'Registrar interação' }).click(); await expect(page.getByText('Solicitação reaberta com novo prazo')).toBeVisible();
});

test('administração: sugestão aprovada, parâmetro com confirmação de identidade e cópia', async ({ page }) => {
  await login(page, 'admin', '/administracao/cadastros?aba=suggestions');
  await page.getByRole('checkbox', { name: 'Dado inventado' }).check(); await page.getByRole('button', { name: 'Aprovar selecionadas (1)' }).click(); await expect(page.getByText('Sugestão aprovada.')).toBeVisible();
  await page.goto('/administracao/configuracoes?aba=requests'); await page.getByLabel('Prazo de resposta, em dias corridos').fill('10'); await page.getByRole('button', { name: 'Salvar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmar identidade' }).click(); await page.locator('button[value="admin"]').click();
  await expect(page.getByLabel('Prazo de resposta, em dias corridos')).toHaveValue('10'); await page.getByRole('button', { name: 'Salvar' }).click(); await expect(page.getByText('Alterações salvas.')).toBeVisible();
  await page.goto('/administracao/copia'); const copy = await download(page, 'Cópia completa'); expect(JSON.parse(copy.toString())).toMatchObject({ format: 'csd-privacy', kind: 'full' });
  await page.getByLabel('Arquivo de cópia (JSON)').setInputFiles({ name: 'c.json', mimeType: 'application/json', buffer: Buffer.from(copy.toString().replace('CONTROLE FICT', 'CONTROLE ALTE')) }); await expect(page.getByText('A assinatura do arquivo não confere.')).toBeVisible();
  await page.getByLabel('Arquivo de cópia (JSON)').setInputFiles({ name: 'c.json', mimeType: 'application/json', buffer: copy }); await expect(page.getByRole('region', { name: 'O que muda' })).toBeVisible(); await page.getByLabel('Digite RESTAURAR para confirmar').first().fill('RESTAURAR'); await page.getByRole('button', { name: 'Restaurar cópia' }).click(); await expect(page.getByText('Cópia restaurada.')).toBeVisible();
});

test('administrador envia o logotipo: aparece no menu e na entrada, e volta ao texto ao remover', async ({ page }) => {
  await login(page, 'admin', '/administracao/identidade'); await expect(page.getByText('Nenhum logotipo foi enviado.')).toBeVisible();
  await page.getByRole('button', { name: 'Confirmar identidade' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Confirmar identidade' }).click(); await page.locator('button[value="admin"]').click(); await expect(page.getByText('Identidade confirmada.')).toBeVisible();
  const file = page.getByLabel(/^Arquivo do logotipo/), send = (name: string, mimeType: string, text: string) => file.setInputFiles({ name, mimeType, buffer: Buffer.from(text) });
  await send('logo.png', 'image/png', '<html>nada</html>'); await expect(page.getByRole('alert')).toBeVisible();
  await send('logo.svg', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="60"><script>window.__xss=1</script><rect width="240" height="60" fill="#005A83"/><circle cx="30" cy="30" r="20" fill="#00DD41"/></svg>');
  await expect(page.getByRole('heading', { name: 'Prévia' })).toBeVisible(); await page.getByRole('button', { name: 'Salvar logotipo' }).click(); await expect(page.getByText('Logotipo atualizado.')).toBeVisible(); expect(await page.evaluate(() => '__xss' in window)).toBe(false);
  const mark = page.getByRole('banner').getByRole('img', { name: 'Logotipo da empresa' }); await expect(mark).toBeVisible(); expect(await mark.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100); await accessible(page, 'logotipo'); await fits(page, 'logotipo');
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/logotipo.png`, fullPage: true });
  const out = await (await page.context().browser()!.newContext()).newPage(); await out.goto('/entrar'); await expect(out.getByRole('main').getByRole('img', { name: 'Logotipo da empresa' })).toBeVisible(); if (process.env.E2E_SHOTS) await out.screenshot({ path: `${process.env.E2E_SHOTS}/entrada-logotipo.png` }); await out.context().close();
  // Com o símbolo, a barra e a aba do navegador passam a usá-lo, também com o menu recolhido.
  await page.getByLabel(/^Arquivo do símbolo/).setInputFiles({ name: 's.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><circle cx="40" cy="40" r="36" fill="#00DD41"/></svg>') }); await page.getByRole('button', { name: 'Salvar símbolo' }).click(); await expect(page.getByText('Símbolo atualizado.')).toBeVisible();
  const small = page.getByRole('banner').locator('img[src^="/api/brand/symbol"]'); await expect(small).toBeVisible(); await expect(mark).toHaveCount(0); await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', /^\/api\/brand\/symbol/); await page.getByRole('button', { name: 'Recolher menu' }).click(); await expect(small).toBeVisible(); await accessible(page, 'símbolo'); await fits(page, 'símbolo'); await page.getByRole('button', { name: 'Expandir menu' }).click();
  await page.getByRole('button', { name: 'Remover símbolo' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Remover símbolo' }).click(); await expect(page.getByText('Símbolo removido.')).toBeVisible(); await expect(mark).toBeVisible();
  await page.getByRole('button', { name: 'Remover logotipo' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Remover logotipo' }).click(); await expect(page.getByText('Logotipo removido.')).toBeVisible(); await expect(mark).toHaveCount(0); await expect(page.getByRole('banner').getByText('CSD Privacy')).toBeVisible();
});

test('administrador define o início do próximo ciclo e o destino do SIEM', async ({ page }) => {
  await login(page, 'admin', '/administracao/configuracoes?aba=deadlines'); await expect(page.getByText('Sem data de ciclo, cada atividade vence no próprio prazo.')).toBeVisible();
  await page.getByRole('button', { name: 'Confirmar identidade' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Confirmar identidade' }).click(); await page.locator('button[value="admin"]').click(); await expect(page.getByText('Identidade confirmada.')).toBeVisible();
  const start = new Date(Date.now() + 250 * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); await page.getByLabel(/^Início do próximo ciclo de revisão/).fill(start); await expect(page.getByText('daqui a 250 dias')).toBeVisible();
  await page.getByRole('button', { name: 'Salvar' }).click(); await expect(page.getByText('Alterações salvas.')).toBeVisible(); await accessible(page, 'prazos'); await fits(page, 'prazos'); if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/prazos.png`, fullPage: true });
  await page.goto('/administracao/configuracoes?aba=requests'); await expect(page.getByLabel(/^Guardar nome e e-mail do titular/)).toHaveValue('10'); await page.getByLabel(/^Guardar nome e e-mail do titular/).fill('12'); await page.getByRole('button', { name: 'Salvar' }).click(); await expect(page.getByText('Alterações salvas.')).toBeVisible(); await accessible(page, 'guarda'); if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/guarda.png`, fullPage: true });
  await page.goto('/administracao/seguranca?aba=siem'); await expect(page.getByText('Identificador da origem, para cadastrar no SIEM')).toBeVisible(); await expect(page.getByText('Desligado', { exact: true })).toBeVisible(); await page.getByLabel(/^Servidor/).fill('localhost'); await page.getByLabel(/^Porta/).fill('9');
  await page.getByLabel(/^Enviar os eventos a este destino/).check(); await page.getByRole('button', { name: 'Salvar' }).click(); await expect(page.getByText('Não foi possível conectar ao SIEM.')).toBeVisible();
  for (const [name, field] of [['Splunk', 'Token do HTTP Event Collector'], ['Google SecOps', 'Chave secreta do feed'], ['Outro, por HTTPS', 'Nome do cabeçalho da chave'], ['Outro, por syslog', 'Formato'], ['Microsoft Sentinel', 'Servidor']] as const) { await page.getByLabel(/^Produto/).selectOption({ label: name }); await expect(page.getByLabel(new RegExp(`^${field}`))).toBeVisible(); await accessible(page, name); await fits(page, name); }
  await page.getByLabel(/^Enviar os eventos a este destino/).uncheck(); await page.getByLabel(/^Servidor/).fill('siem.example.com'); await page.getByRole('button', { name: 'Salvar' }).click(); await expect(page.getByText('Envio ao SIEM atualizado.')).toBeVisible(); await expect(page.getByLabel(/^Produto/)).toHaveValue('SENTINEL'); if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/siem.png`, fullPage: true });
});

test('quem só consulta não vê o nome nem o e-mail do titular; quem responde corrige o contato', async ({ page, browser }) => {
  await login(page, 'encarregado', '/titulares/1'); await expect(page.getByText('titular@example.com')).toBeVisible(); await page.getByRole('button', { name: 'Corrigir nome ou e-mail' }).click(); await expect(page.getByText('a identidade precisa ser confirmada de novo.')).toBeVisible();
  await page.getByRole('dialog').getByLabel(/^Nome do titular/).fill('Titular Corrigido'); await accessible(page, 'corrigir titular'); await page.getByRole('dialog').getByRole('button', { name: 'Salvar' }).click(); await expect(page.getByText('Contato do titular atualizado.')).toBeVisible(); await expect(page.getByText('Titular Corrigido', { exact: true })).toBeVisible(); if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/titular.png`, fullPage: true });
  const other = await browser.newContext(), c = await other.newPage(); await login(c, 'cgdp', '/titulares'); await expect(c.getByText('Restrito a quem responde')).toBeVisible(); await c.goto('/titulares/1'); await expect(c.getByText('Restrito a quem responde').first()).toBeVisible(); for (const t of [/Titular Corrigido/, /Titular Fictício/]) await expect(c.getByText(t)).toHaveCount(0); await expect(c.getByText('titular@example.com')).toHaveCount(0); await other.close();
});

test('auditor consulta a trilha, confere a integridade e não edita', async ({ page }) => {
  await login(page, 'auditoria', '/administracao/trilha');
  await page.getByRole('button', { name: 'Conferir integridade' }).click(); await expect(page.getByText('A trilha está íntegra.')).toBeVisible();
  await page.getByLabel('Ação', { exact: true }).selectOption('dpia_approved'); await page.getByRole('button', { name: 'Filtrar' }).click(); await expect(page.getByRole('row')).toHaveCount(2);
  await page.goto('/inventario'); await expect(page.getByRole('link', { name: 'Nova atividade' })).toHaveCount(0);
});

test('sem grupo não entra; saída encerra a sessão; idioma muda', async ({ page }) => {
  await page.goto('/entrar'); await page.getByRole('button', { name: 'English (US)' }).click(); await expect(page.getByRole('link', { name: 'Sign in with Microsoft' })).toBeVisible(); await page.getByRole('button', { name: 'Português (Brasil)' }).click();
  await page.getByRole('link', { name: 'Entrar com a Microsoft' }).click(); await page.locator('button[value="sem-grupo"]').click(); await expect(page.getByText('Sua conta não tem acesso ao CSD Privacy. Fale com o administrador do sistema.')).toBeVisible();
  await login(page, 'cgdp'); await page.getByRole('button', { name: 'Sair', exact: true }).click(); await page.waitForURL(/logout|saiu/); await page.goto('/dpias'); await expect(page).toHaveURL(/entrar/);
});

test('processo digitado por colaborador é conferido, aparece em Sugestões e é aprovado', async ({ page }) => {
  await login(page, 'colaborador-a', '/inventario/nova');
  await page.getByLabel(/^Dono do processo/).selectOption('');
  await page.getByRole('combobox', { name: 'Processo', exact: true }).click();
  await expect(page.getByRole('option', { name: 'Escolha primeiro o dono do processo.' })).toBeVisible();
  await page.context().clearCookies(); await login(page, 'colaborador-a', '/inventario/importar');
  const head = 'Departamento;Processo;Atividade;Descrição;Papel;Finalidade;Dados pessoais;Titulares;Base legal;Essencial', row = 'Departamento A;Processo com ero;Atividade importada;Texto;Controlador;Controle de acesso;Nome completo;Pessoa funcionária;Obrigação legal;Sim';
  await page.locator('input[type=file]').setInputFiles({ name: 'inventario.csv', mimeType: 'text/csv', buffer: Buffer.from(`${head}\n${row}\n`) });
  await expect(page.getByText('1 processo novo, que não está no cadastro: PROCESSO COM ERO (Departamento A).')).toBeVisible();
  await accessible(page, 'conferência com processo novo');
  await page.getByRole('button', { name: 'Importar 1 registro' }).click(); await expect(page).toHaveURL(/\/inventario$/);
  await page.context().clearCookies(); await login(page, 'admin', '/administracao/cadastros?aba=suggestions');
  await expect(page.getByRole('heading', { name: 'Processos a aprovar' })).toBeVisible(); await accessible(page, 'processos a aprovar');
  await page.getByRole('button', { name: 'Trocar por item existente: PROCESSO COM ERO' }).click(); await expect(page.getByLabel('Processo que fica')).toBeVisible(); await accessible(page, 'mesclar processo'); await page.getByRole('button', { name: 'Fechar' }).click();
  await page.getByRole('button', { name: 'Aprovar: PROCESSO COM ERO' }).click(); await expect(page.getByRole('button', { name: 'Aprovar: PROCESSO COM ERO' })).toHaveCount(0);
});

test('confirmar a identidade com outra pessoa volta à tela de origem com o motivo; prazo acima de 15 dias alerta', async ({ page }) => {
  await login(page, 'admin', '/administracao/configuracoes?aba=requests');
  const due = page.getByLabel('Prazo de resposta, em dias corridos'); await page.getByRole('button', { name: 'Confirmar identidade' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Confirmar identidade' }).click();
  await page.locator('button[value="encarregado"]').click();
  await expect(page).toHaveURL(/configuracoes\?aba=requests&erro=REAUTH_FAILED/); await expect(page.getByRole('alert')).toContainText('A identidade não foi confirmada');
  await expect(due).toBeVisible(); await due.fill('16'); await expect(page.getByText('Acima de 15 dias.')).toBeVisible(); await due.fill('15'); await expect(page.getByText('Acima de 15 dias.')).toHaveCount(0);
});
