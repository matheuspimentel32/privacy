# CSD Privacy

Inventário de dados pessoais, consulta, DPIAs e solicitações de titulares da CSD BR. Classificação: RESTRITO.

## Rodar na sua máquina

Precisa de Node 24, Docker e Make.

```
npm ci
make dev
```

Abra http://localhost:5173 e escolha "Entrar com a conta Microsoft". O IdP local mostra uma pessoa por perfil. As portas 5173, 3100, 4100, 5442 e 8343 precisam estar livres.

Para entrar com a conta root, gere a senha provisória com `npm run root:reset -w @csd/api` e use o formulário da mesma tela, com o usuário `root`. O primeiro acesso exige nova senha e o cadastro do autenticador.

O sistema começa vazio. Para preencher:
1. Como administrador, em Administração, Cadastros: baixe o modelo, preencha e importe as listas e os departamentos.
2. Como CGDP, Encarregado ou Colaborador, em Inventário de Dados: baixe o modelo e importe as atividades.

A prévia mostra o que será gravado e as linhas com erro. Nada é gravado antes da confirmação.

## Testar

| Comando | O que faz |
|---|---|
| `make check` | Tipos, lint, testes e dependências |
| `make e2e` | Jornada completa no navegador, com acessibilidade e quatro larguras |
| `npm run test:guards` | Desliga cada trava de segurança e exige que um teste falhe |

Na primeira vez, o navegador de teste precisa de: `npx playwright install chromium` e `sudo npx playwright install-deps chromium`.

## Instalar em um ambiente

A publicação é da DOP. Nada neste repositório faz deploy. Passos em [docs/instalacao.md](docs/instalacao.md).

## Documentos

- [CLAUDE.md](CLAUDE.md): como trabalhar no código.
- [docs/fases.md](docs/fases.md): entregas, evidências e o que não foi verificado.
- [docs/adr](docs/adr): decisões. [docs/seguranca.md](docs/seguranca.md): revisão OWASP ASVS e Top 10. [docs/owasp-por-tela.md](docs/owasp-por-tela.md): resultado em cada tela.
- [docs/trilha.md](docs/trilha.md): o que a trilha de auditoria registra.
- [docs/governance](docs/governance): aprovações e registro de bibliotecas.
