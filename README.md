# CSD Privacy

Sistema de governança de privacidade da CSD BR: inventário de dados pessoais, consulta, DPIAs, aceite de risco, transferência internacional e solicitações de titulares, com trilha de auditoria.

**Versão:** 1.0.0. **Classificação:** RESTRITO.

## O que o sistema faz

| Módulo | Para que serve |
|---|---|
| Painel | Indicadores, prazos e pendências |
| Inventário de Dados | Atividades de tratamento por departamento e processo, com revisão periódica e transferência internacional |
| Consulta de Dados | Onde cada dado, titular, sistema ou país aparece |
| DPIAs | Rascunho automático, avaliação de risco, decisão do Encarregado, parecer de GRC e aceite do departamento |
| Titulares | Solicitações, prazos e respostas |
| Dossiê | Um PDF com toda a história de uma atividade e código para conferir se foi alterado |
| Administração | Perfis, cadastros, prazos, avisos, trilha, SIEM, identidade visual e cópia |

## Colocar em produção

A publicação é da DOP. Nada neste repositório publica sozinho.

**Antes de começar, tenha:**
- PostgreSQL 18, armazenamento compatível com S3 e cofre de segredos. O Terraform em `infra/terraform` descreve o ambiente na AWS.
- Endereço definitivo com HTTPS.
- Um aplicativo SAML no Microsoft Entra ID, com os grupos de perfil e de departamento.

**Passos**, detalhados em [docs/instalacao.md](docs/instalacao.md):
1. Construir as imagens com `make image`.
2. Gravar os segredos no cofre.
3. Executar a imagem `migrate` e depois subir a imagem `app`.
4. Conferir `/api/health`.
5. Definir a senha da root e guardá-la no cofre.
6. Ativar o SSO e vincular os grupos aos perfis.
7. Importar listas, departamentos e inventário.

**Opcional:** [avisos por e-mail com o Microsoft 365](docs/configurar-email-microsoft.md). Enquanto não for configurado, o envio é simulado e nenhum e-mail sai.

## Antes de liberar para as pessoas

Estes pontos não foram verificados em um ambiente real. A lista completa está em [docs/fases.md](docs/fases.md).

- [ ] Entrada pelo Entra ID da CSD BR.
- [ ] Envio de eventos ao SIEM.
- [ ] Envio de e-mail pelo Microsoft 365, se for usado.
- [ ] Restauração do backup do banco.
- [ ] Teste de invasão.
- [ ] Edge, Firefox e Safari. Só o Chromium foi testado.
- [ ] Root sem segundo fator: decisão registrada no [ADR 0007](docs/adr/0007-root.md), a reavaliar.
- [ ] Grupo de GRC e, por departamento, quem pode aceitar risco.
- [ ] Lista de países reconhecidos pela ANPD, validada pelo Jurídico.

## Operação

| Situação | O que fazer |
|---|---|
| SSO fora do ar | Entrar com a root. Ver "Emergência" em [docs/instalacao.md](docs/instalacao.md) |
| Senha da root perdida ou bloqueada | `node dist/cli/root-reset.js`, na imagem `app` |
| Voltar uma versão | Ver "Voltar uma versão" em [docs/instalacao.md](docs/instalacao.md). Exporte a cópia completa antes |
| Trocar a chave de cifra | Ver "Trocar a chave de cifra" em [docs/instalacao.md](docs/instalacao.md) |
| Conferir a trilha | Administração, Trilha de Auditoria |
| Conferir um dossiê | Inventário de Dados, Conferir dossiê |

**Backup:** o do banco é a proteção principal. A cópia em Administração, Cópia e restauração, serve para levar os cadastros a outro ambiente e não substitui o backup.

## Desenvolvimento

Precisa de Node 24, Docker e Make. Use somente dados fictícios.

```
npm ci
make dev
```

Abra http://localhost:5173 e escolha "Entrar com a Microsoft". Um provedor local mostra uma pessoa fictícia por perfil. As portas 5173, 3100, 4100, 5442 e 8343 precisam estar livres.

| Comando | O que faz |
|---|---|
| `make check` | Tipos, lint, testes e dependências |
| `make e2e` | Jornada completa no navegador, com acessibilidade e quatro larguras |
| `npm run test:guards` | Desliga cada trava de segurança e exige que um teste falhe |

Na primeira vez, o navegador de teste precisa de: `npx playwright install chromium` e `sudo npx playwright install-deps chromium`.

## Documentos

- [docs/instalacao.md](docs/instalacao.md): instalação, emergência e volta de versão.
- [docs/fases.md](docs/fases.md): entregas, evidências e o que não foi verificado.
- [docs/seguranca.md](docs/seguranca.md) e [docs/owasp-por-tela.md](docs/owasp-por-tela.md): revisão de segurança.
- [docs/trilha.md](docs/trilha.md): o que a trilha registra.
- [docs/adr](docs/adr): decisões. [docs/governance](docs/governance): aprovações e bibliotecas.
- [CLAUDE.md](CLAUDE.md): como trabalhar no código.
