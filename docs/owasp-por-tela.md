# OWASP Top 10:2025, tela por tela

Gerado por `scripts/owasp-matrix.mjs` a partir de `e2e/tests/3-owasp.spec.ts`. Não edite à mão. "Sim" significa testado e aprovado no navegador. "—" significa que o item não se aplica: a tela só mostra dados, sem ação própria.

| Tela | Endereço | A01 | A02 | A03 | A04 | A05 | A06 | A07 | A08 | A09 | A10 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Painel | `/` | Sim | Sim | Sim | Sim | Sim | — | Sim | — | Sim | Sim |
| Avisos | `/avisos` | Sim | Sim | Sim | Sim | Sim | — | Sim | — | Sim | Sim |
| Meu acesso | `/meu-acesso` | Sim | Sim | Sim | Sim | Sim | — | Sim | — | Sim | Sim |
| Inventário | `/inventario` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Nova atividade | `/inventario/nova` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Importação do inventário | `/inventario/importar` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Conferir dossiê | `/inventario/conferir-dossie` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Atividade | `/inventario/:id` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Edição da atividade | `/inventario/:id/editar` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Consulta de Dados | `/consulta` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| DPIAs | `/dpias` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Novo DPIA | `/dpias/novo` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| DPIA | `/dpias/:id` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Edição do DPIA | `/dpias/:id/editar` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Titulares | `/titulares` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Nova solicitação | `/titulares/nova` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Solicitação | `/titulares/:id` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Administração | `/administracao` | Sim | Sim | Sim | Sim | Sim | — | Sim | — | Sim | Sim |
| Cadastros | `/administracao/cadastros` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Itens da lista | `/administracao/cadastros/:key` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Configurações | `/administracao/configuracoes` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Autenticação | `/administracao/autenticacao` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Perfis, grupos e pessoas | `/administracao/seguranca` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Notificações | `/administracao/notificacoes` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Identidade visual | `/administracao/identidade` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Cópia e restauração | `/administracao/copia` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Trilha de Auditoria | `/administracao/trilha` | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim | Sim |
| Entrada | `/entrar` | Sim | Sim | Sim | Sim | Sim | — | Sim | Sim | Sim | Sim |

## O que foi testado em cada item

| Item | Teste |
|---|---|
| A01 | Sem sessão e sem permissão, a tela não abre e a API não entrega dado. Telas abertas a todos mostram só o que é da pessoa ou do departamento. Ação sem token CSRF é recusada |
| A02 | Cabeçalhos de segurança, sem erro no console e sem recurso barrado pela CSP |
| A03 | Só há código servido pelo próprio sistema |
| A04 | Cookie de sessão fora do alcance da tela, sem cópia em cache e sem token nem dado pessoal guardado no navegador |
| A05 | Texto malicioso gravado nos cadastros e enviado no endereço aparece como texto |
| A06 | Ação da tela enviada direto à API, por quem não pode, é recusada |
| A07 | Depois da saída, a tela não abre, não volta pelo histórico e o cookie antigo não serve |
| A08 | Requisição com campo a mais ou versão adulterada é recusada. Em ação crítica, a falta de confirmação de identidade recusa antes. O campo a mais é conferido em todas as rotas no teste da API |
| A09 | A recusa fica na trilha, com pessoa, origem, navegador e código da ocorrência |
| A10 | Erro do servidor e queda da rede mostram mensagem clara, sem detalhe interno |

Na Entrada, os itens cobrem: retorno só para o próprio sistema, conta de emergência sem senha padrão, resposta do Entra ID sem assinatura recusada e registrada. A tela de primeiro acesso da root é testada em `e2e/tests/root.spec.ts` e `apps/api/test/root.test.ts`.

## Todas as rotas da API

`apps/api/test/owasp.test.ts` lê as rotas do código e ataca cada uma: 13 valores maliciosos no endereço, 8 na consulta, 7 corpos e 5 tipos de conteúdo trocados, verbos não previstos e cabeçalhos de toda resposta. Nenhuma pode devolver erro 500 nem mostrar detalhe interno. Campo inventado no corpo é recusado em toda rota que lê o corpo.

## O que este teste não cobre

Não substitui o teste de invasão feito por terceiro. A03 depende também de `npm audit`, Trivy e SBOM na esteira. A infraestrutura (ALB, WAF, rede) não foi testada.
