# CLAUDE.md: CSD Privacy

## Fonte de verdade
- Especificação: `docs/insumos/PROMPT_CSD_PRIVACY.md` (fora do git). Leia só a seção do assunto.
- Decisões e desvios: `docs/adr/`. Situação das entregas: `docs/fases.md`.
- Este arquivo define COMO trabalhar. Em conflito de segurança, pare e pergunte. Não invente regra de negócio.
- Nunca faça deploy nem `terraform apply`. Só `terraform validate`.

## Comandos
- Subir tudo: `make dev` | Verificar tudo: `make check`
- Tipos: `npm run typecheck` | Lint: `npm run lint` | Testes: `npm test` | Cobertura: `npm run test:coverage -w @csd/api`
- Tela: `npm run build && npm run e2e` | Travas: `npm run test:guards` | Dependências: `npm run audit:deps`
- Segredos: `docker run --rm -v "$PWD:/r:ro" zricethezav/gitleaks git /r`

## Fluxo
- Mudança pequena, um assunto por vez. Depois de cada uma: tipos, lint e testes.
- Zona sensível exige plano, volta e teste: acesso, sessão, permissões, trilha, migrations, criptografia, importação, exportação, `.env*`, CI e Terraform.
- Antes do aceite, resuma: arquivos alterados e apagados, dependências novas, mudança de API, banco ou permissão, riscos e três listas (testado, confirmado por pessoa, não verificado).
- Commits pequenos. Nunca com teste falhando, segredo ou `.env`.

## Limites de escopo (não implementar)
- Documentos de titulares, envio de e-mail ao titular, teste de legítimo interesse, prestadores de serviço, incidentes, abas Aderência e RACI.
- Bypass de login ou modo sem autenticação. Em DEV, entre com a root. O IdP local (`tools/dev-idp`) e as pessoas fictícias são só dos testes automatizados.
- Logotipo: enviado em Administração, Identidade visual (ADR 0012). Não versionar nem recriar. Sem envio, a tela mostra só "CSD Privacy". Nome de empresa não fica fixo no código.

## Dados
- `docs/insumos/` fica fora do git. O repositório sai sem registros, sem listas iniciais e sem nomes reais de sistemas.
- Testes só com dados inventados. Nunca copie dado real para teste, log, commit ou mensagem de erro.

## Convenções do código
- `packages/shared`: regras, validação (Zod) e textos usados pela API e pela tela. Regra de negócio fica aqui ou no serviço, nunca só na tela.
- API: injeção com `@Inject()` explícito. Toda rota declara a regra de acesso (`CanView`, `CanEdit`, `CanDo`, `Public`, `AnySession`, `RootStage`). Rota sem regra não responde.
- Ação e evento da trilha na mesma transação: `db.tx(async (tx, log) => ...)`. Se a trilha falhar, a ação não é concluída.
- Alcance por departamento: `Scope = 'all' | number[]`. Sem acesso, 404 igual ao de registro inexistente.
- Edição concorrente: coluna `version` e `mustChange`. Cadastro: `Idempotency-Key`.
- Textos em `packages/shared/src/i18n`, em pares `[português, inglês]`. Texto fixo na tela faz o teste falhar.
- Termo definido na LGPD: usar o texto da lei, em `i18n/lgpd.ts` (ADR 0015). O teste compara com a redação vigente.
- CSP sem estilo nem script embutido. Sem `dangerouslySetInnerHTML`.

## Regras que não podem ser quebradas
- Quem envia não aprova. Quem editou por último não revisa. Administrador não revisa nem aprova, mesmo com outro perfil somado.
- Ninguém altera o próprio perfil, grupo ou conta. O último grupo de administradores não é removido.
- Risco residual nunca passa do inerente. Sem controle implementado, é igual a ele.
- Titulares: nome e e-mail só nos campos próprios, visíveis a quem responde (ADR 0013). Nunca na trilha, nos avisos ou no SIEM. Sem documento. CPF e e-mail nos demais campos são recusados na tela e no servidor.
- Pessoa vinculada pelo Object ID, nunca pelo e-mail.
- Trilha sem UPDATE nem DELETE. Ação nova entra em `docs/trilha.md` e tela nova em `e2e/tests/pages.ts`: o teste exige. Nunca registrar senha, código, token, cookie, assertion, segredo ou conteúdo de campo livre.
- Conta root: única conta local, senha inicial aleatória gerada no servidor (`npm run root:reset -w @csd/api`), troca obrigatória, sem segundo fator. Conta de emergência: segue disponível com o SSO ativo (ADR 0007).

## Segurança
- Só Prisma ou consulta parametrizada. Sem `eval` nem `exec`. Cripto só de biblioteca consolidada.
- CSV: neutralizar fórmula na exportação, tratar como não confiável na importação, prévia antes de gravar.
- Nunca desligar verificação de certificado, lint ou teste para passar. Não alterar teste só para passar.
- Falha corrigida ganha teste permanente. Trava nova entra em `scripts/guards.mjs`.
- Dependências: versão exata, sem scripts de instalação, com ao menos 14 dias de publicação (`.npmrc`).

## Banco
- Mudança de estrutura: nova migration, volta documentada e ensaio em banco temporário. Esperar aprovação.
- A aplicação usa `csd_app`, sem DDL. Migrations usam o dono do banco, em imagem separada.

## Proibido
- Dizer "seguro" sem evidência e teste. Refatorar fora do assunto. Apagar arquivo sem avisar.
- Decidir pendência sozinho: registre em ADR como "pendente" e pergunte.
