// Monta docs/owasp-por-tela.md a partir do resultado dos testes de navegador. Uso: npm run e2e && node scripts/owasp-matrix.mjs
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
const dir = new URL('../e2e/test-results/owasp/', import.meta.url), out = new URL('../docs/owasp-por-tela.md', import.meta.url), ITEMS = ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10'];
if (!existsSync(dir)) { console.log('Rode antes: npm run build && npm run e2e'); process.exit(1); }
const rows = readdirSync(dir).filter((f) => f.endsWith('.json')).sort((a, b) => parseInt(a) - parseInt(b)).map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
const TESTS = { A01: 'Sem sessão e sem permissão, a tela não abre e a API não entrega dado. Telas abertas a todos mostram só o que é da pessoa ou do departamento. Ação sem token CSRF é recusada', A02: 'Cabeçalhos de segurança, sem erro no console e sem recurso barrado pela CSP', A03: 'Só há código servido pelo próprio sistema', A04: 'Cookie de sessão fora do alcance da tela, sem cópia em cache e sem token nem dado pessoal guardado no navegador', A05: 'Texto malicioso gravado nos cadastros e enviado no endereço aparece como texto', A06: 'Ação da tela enviada direto à API, por quem não pode, é recusada', A07: 'Depois da saída, a tela não abre, não volta pelo histórico e o cookie antigo não serve', A08: 'Requisição com campo a mais ou versão adulterada é recusada. Em ação crítica, a falta de confirmação de identidade recusa antes. O campo a mais é conferido em todas as rotas no teste da API', A09: 'A recusa fica na trilha, com pessoa, origem, navegador e código da ocorrência', A10: 'Erro do servidor e queda da rede mostram mensagem clara, sem detalhe interno' };
writeFileSync(out, `# OWASP Top 10:2025, tela por tela

Gerado por \`scripts/owasp-matrix.mjs\` a partir de \`e2e/tests/3-owasp.spec.ts\`. Não edite à mão. "Sim" significa testado e aprovado no navegador. "—" significa que o item não se aplica: a tela só mostra dados, sem ação própria.

| Tela | Endereço | ${ITEMS.join(' | ')} |
|---|---|${ITEMS.map(() => '---').join('|')}|
${rows.map((r) => `| ${r.name} | \`${r.route}\` | ${ITEMS.map((i) => (r.done[i] ? 'Sim' : '—')).join(' | ')} |`).join('\n')}

## O que foi testado em cada item

| Item | Teste |
|---|---|
${ITEMS.map((i) => `| ${i} | ${TESTS[i]} |`).join('\n')}

Na Entrada, os itens cobrem: retorno só para o próprio sistema, conta root desligada com o SSO ativo, resposta do Entra ID sem assinatura recusada e registrada. A tela de primeiro acesso da root é testada em \`e2e/tests/root.spec.ts\` e \`apps/api/test/root.test.ts\`.

## Todas as rotas da API

\`apps/api/test/owasp.test.ts\` lê as rotas do código e ataca cada uma: 13 valores maliciosos no endereço, 8 na consulta, 7 corpos e 5 tipos de conteúdo trocados, verbos não previstos e cabeçalhos de toda resposta. Nenhuma pode devolver erro 500 nem mostrar detalhe interno. Campo inventado no corpo é recusado em toda rota que lê o corpo.

## O que este teste não cobre

Não substitui o teste de invasão feito por terceiro. A03 depende também de \`npm audit\`, Trivy e SBOM na esteira. A infraestrutura (ALB, WAF, rede) não foi testada.
`);
console.log(`${rows.length} telas em docs/owasp-por-tela.md`);
