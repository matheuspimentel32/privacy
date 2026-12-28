# Revisão de segurança

Revisão feita pelo próprio desenvolvimento em 28/12/2026, com a OWASP ASVS nível 2 como referência. Não substitui o teste de invasão.

## OWASP Top 10:2025

| Item | Como está coberto | Evidência |
|---|---|---|
| A01 Acesso | Regra por rota, alcance por departamento, 404 uniforme, CSRF, anti-SSRF nos metadados | `security`, `barriers`, `inventory`, `dpia` |
| A02 Configuração | CSP sem `unsafe-inline`, HSTS, partida segura, sem CORS, sem credencial padrão | `security`; varredura das telas |
| A03 Cadeia de suprimentos | Lockfile, versões exatas, `npm audit`, Trivy, SBOM, imagens por digest | CI (não executado no GitLab) |
| A04 Criptografia | TLS verificado, AES-256-GCM, argon2id, KMS, rotação por identificador | `root`, `admin`, Terraform |
| A05 Injeção | Prisma, texto escapado, XML sem DTD, fórmula neutralizada em CSV | `security`, `saml`, `shared` |
| A06 Desenho | Separação de funções, controle de versão, idempotência | `dpia`, `inventory`, `admin` |
| A07 Autenticação | SAML conferido, revalidação, confirmação de identidade, root com TOTP e bloqueio | `saml`, `root` |
| A08 Integridade | Cadeia de hash, assinatura da cópia, Object Lock | `security`, `admin`; exclusão recusada no armazenamento local |
| A09 Registro | Trilha completa, avisos no aplicativo, SIEM preparado | `security` |
| A10 Exceções | Negar em caso de erro, mensagem genérica com código, transação desfeita | `security` |

## Prova das travas

`npm run test:guards` desliga 49 travas, uma por vez, em cópia temporária. As 49 fazem algum teste falhar. Na primeira execução, 11 não faziam: 4 tinham uma segunda barreira que segurava o caso e 7 não tinham teste suficiente. Todas foram corrigidas.

## Riscos conhecidos

| Risco | Tratamento |
|---|---|
| Desligamento no Entra ID só vale na próxima revalidação | Intervalo parametrizável. Desativar a pessoa no sistema tem efeito imediato |
| Limite de requisições por instância | ADR 0009 |
| Fila do SIEM cresce sem consumo | ADR 0004, depende da P11 |
| Um administrador de banco com acesso de dono pode desligar os gatilhos | A conferência da cadeia acusa, e a cópia com Object Lock preserva o original do dia |
| Rascunho de formulário fica no navegador durante a confirmação de identidade | Só na aba, apagado ao voltar e na saída |
| Texto livre pode receber dado pessoal fora do padrão de CPF ou e-mail | Orientação na tela. A detecção não alcança nomes |

## O que falta antes de dados reais

Teste de invasão, teste de restauração do backup, avaliação do Encarregado, revisão das exceções e aprovação formal.
