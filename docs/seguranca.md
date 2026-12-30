# Revisão de segurança

Revisão feita pelo próprio desenvolvimento em 28/12/2026, com a OWASP ASVS nível 2 como referência. Não substitui o teste de invasão.

## OWASP Top 10:2025

| Item | Como está coberto | Evidência |
|---|---|---|
| A01 Acesso | Regra por rota, alcance por departamento, 404 uniforme, CSRF, anti-SSRF nos metadados e no SIEM | `security`, `barriers`, `inventory`, `dpia`, `owasp`, `requests`, `siem` |
| A02 Configuração | CSP sem `unsafe-inline`, HSTS, partida segura, sem CORS, sem credencial padrão | `security`, `owasp`; varredura das telas |
| A03 Cadeia de suprimentos | Lockfile, versões exatas, `npm audit`, Trivy, SBOM, imagens por digest | CI (não executado no GitLab) |
| A04 Criptografia | TLS verificado, também na migração do banco, AES-256-GCM, argon2id, KMS, rotação por identificador | `root`, `admin`, Terraform |
| A05 Injeção | Prisma, texto escapado, XML sem DTD, fórmula neutralizada em CSV, logotipo reescrito | `security`, `saml`, `shared`, `owasp`, `brand` |
| A06 Desenho | Separação de funções, controle de versão, idempotência | `dpia`, `inventory`, `admin` |
| A07 Autenticação | SAML conferido, revalidação, confirmação de identidade, root só com senha, troca obrigatória e bloqueio | `saml`, `root` |
| A08 Integridade | Cadeia de hash, assinatura da cópia, Object Lock | `security`, `admin`; exclusão recusada no armazenamento local |
| A09 Registro | Trilha conforme a OWASP ([trilha.md](trilha.md)), avisos de tentativas repetidas, envio ao SIEM | `security`, `trail`, `siem` |
| A10 Exceções | Negar em caso de erro, mensagem genérica com código, transação desfeita | `security`, `owasp`, `trail` |

O resultado em cada uma das 28 telas está em [owasp-por-tela.md](owasp-por-tela.md).

## Achados desta conferência, já corrigidos

| Achado | Gravidade | Correção |
|---|---|---|
| Recusas de validação, de registro e de limite não ficavam na trilha | Média | Toda recusa passa pela trilha |
| Leitura de atividade, DPIA e solicitação não ficava na trilha | Média | `record_viewed`, gravado antes da entrega |
| Tela de Cópia, grupos e Encarregado ignoravam falha ao carregar listas | Baixa | Mostram a mensagem com o código da ocorrência |
| Número no endereço aceitava notação científica (`1e9`) | Baixa | Só algarismos |
| Resposta ao titular com o e-mail do Encarregado na assinatura, como no modelo, era recusada | Funcional | O endereço do Encarregado e do substituto é aceito; os demais seguem recusados |
| Excluir pessoa inexistente devolvia conflito, e não "não encontrado" | Baixa | Responde 404, como as demais |

## Prova das travas

`npm run test:guards` desliga 79 travas, uma por vez, em cópia temporária. As 79 fazem algum teste falhar.

## Riscos conhecidos

| Risco | Tratamento |
|---|---|
| Desligamento no Entra ID só vale na próxima revalidação | Intervalo parametrizável. Desativar a pessoa no sistema tem efeito imediato |
| Limite de requisições por instância | ADR 0009 |
| Nome e e-mail de titulares passam a existir no banco e na cópia completa em JSON | Só quem responde vê; fora da trilha, dos avisos e do SIEM; cópia restrita a administrador, com confirmação de identidade. Removidos 10 anos depois da última movimentação, prazo ajustável (ADR 0013) |
| Syslog não confirma evento por evento | ADR 0004. O número do evento permite achar falha de sequência no SIEM |
| Um administrador de banco com acesso de dono pode desligar os gatilhos | A conferência da cadeia acusa, e a cópia com Object Lock preserva o original do dia |
| Rascunho de formulário fica no navegador durante a confirmação de identidade | Só na aba, apagado ao voltar e na saída |
| O log do balanceador guarda o endereço completo, com o que foi digitado em busca | Bucket próprio, sem acesso público, com prazo de guarda |
| Quem envia o logotipo pode publicar imagem imprópria | Só administrador, com confirmação de identidade e registro na trilha |
| Texto livre pode receber dado pessoal fora do padrão de CPF ou e-mail | Orientação na tela. A detecção não alcança nomes. O nome completo do titular é oculto para quem só consulta; apelido ou nome parcial, não |

## O que falta antes de dados reais

Teste de invasão, teste de restauração do backup, avaliação do Encarregado, revisão das exceções e aprovação formal.
