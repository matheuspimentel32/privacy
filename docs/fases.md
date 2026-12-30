# Fases: entregas e evidências

Versão 1.0.1. Situação em 30/12/2026. As fases foram feitas em sequência, sem parada, por decisão do dono do produto. O aceite de cada uma está pendente.

| Fase | Entrega | Como conferir |
|---|---|---|
| 0. Fundação | Repositório, ambiente local, CI, textos em dois idiomas | `make dev` |
| 1. Acesso e trilha | Root, SAML, sessão, perfis, grupos, trilha | Entrar com cada pessoa do IdP local; Administração, Trilha de Auditoria |
| 2. Administração base | Listas, departamentos, processos, campos, prazos, Encarregado, importação de listas por CSV | Administração, Cadastros e Configurações |
| 3. Inventário | Hierarquia, cinco etapas, revisão, importação, CSV e PDF | Colaborador cadastra, CGDP revisa |
| 4. Consulta | Oito dimensões, resumos, CSV e PDF | Consulta de Dados |
| 5. DPIAs | Sete etapas, matriz, decisão, versões | CGDP envia, Encarregado decide |
| 6. Titulares | Protocolo, prazos, interações, modelo de resposta | Encarregado, em Titulares |
| 7. Painel, avisos e cópia | Indicadores, avisos, cópia assinada e restauração | Painel; Administração, Cópia e restauração |
| 8. Endurecimento | Testes de tela, prova das travas, revisão de segurança, Terraform, documentação | `make check`, `make e2e`, `npm run test:guards` |
| Acréscimos | Logotipo e símbolo pela tela, trilha conforme a OWASP, OWASP Top 10 em cada tela, contato do titular, ciclo de revisão, envio ao SIEM, textos com a redação da LGPD, visual no molde do PMO-SI, root como conta de emergência, DPIA ligado ao inventário ([ADR 0019](adr/0019-dpia-ligado-ao-inventario.md)), análise de GRC e aceite de risco ([ADR 0020](adr/0020-aceite-de-risco.md)), transferência internacional por país ([ADR 0021](adr/0021-transferencia-internacional.md)), avisos por e-mail ([ADR 0022](adr/0022-avisos-por-email.md)), dossiê em PDF ([ADR 0023](adr/0023-dossie.md)) | Administração, Identidade visual; [trilha.md](trilha.md); [owasp-por-tela.md](owasp-por-tela.md) |

## Testado

- 513 testes automáticos: 445 da API com PostgreSQL real, 61 das regras e textos, com cada definição comparada à LGPD, e 7 da tela. Cobertura da API: 94% das linhas e 80% dos desvios.
- 57 testes no navegador: instalação pela root, jornada completa dos módulos, OWASP Top 10 nas 28 telas e todas as telas em 390, 768, 1366 e 1920 px, com verificação automática de acessibilidade.
- 128 travas de segurança desligadas uma a uma, todas acusadas por algum teste.
- Instalação do README ensaiada em 30/12/2026 a partir de um clone limpo, em modo HML, com PostgreSQL 18 com TLS e autoridade própria, dois usuários separados e S3 por HTTPS: criação do banco, migração, senha da root, partida, backup e restauração em outro banco. Não foram ensaiados o nginx, o serviço do systemd nem as imagens de contêiner.
- Ida e volta das migrations `0003` a `0007`, da `0010`, da `0011`, da `0012`, da `0013` e da `0014` em cópia temporária, com contagem por tabela igual.
- Envio ao SIEM com servidores TLS e HTTPS locais: entrega, ordem, queda, retomada e certificado recusado.
- Cópia diária da trilha no armazenamento local, com exclusão recusada.
- Imagens sem root, com disco só de leitura e sem privilégios. Terraform com `validate`.
- Importação pela tela das 203 listas iniciais e de um inventário fictício.

## Não verificado

- **Entra ID real:** o SAML foi testado com um IdP local. Falta o tenant da empresa que implantar.
- **SIEM real:** nenhum produto foi conectado. QRadar, Sentinel, Splunk e Google SecOps foram simulados.
- **Microsoft 365 real:** nenhum e-mail foi enviado. O Microsoft Graph foi simulado e os comandos não foram executados em um tenant.
- **AWS:** nada foi publicado. RDS, S3, KMS, WAF e ECS só passaram por `validate`.
- **CI no GitLab:** os comandos foram executados localmente; o pipeline em si, não.
- **Volume:** carga medida só com dados inventados, na máquina de desenvolvimento ([ADR 0018](adr/0018-desempenho.md)). Falta o inventário real e o ambiente da AWS.
- **Navegadores:** só Chromium. Falta Edge, Firefox e Safari.
- **Acessibilidade com pessoas:** falta leitor de tela.
- **Inglês:** a tradução não teve revisão de pessoa fluente.
- **Teste de invasão e restauração do backup do banco.**

## Diferenças da especificação

React 19 e SeaweedFS (ADRs 0001 e 0003), logotipo enviado pela tela (ADR 0012), listas iniciais fora da instalação (ADR 0010), nome e e-mail do titular (ADR 0013) e início do ciclo de revisão (ADR 0014).
