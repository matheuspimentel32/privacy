# Instalação em contêineres e na AWS

O passo a passo para um servidor Linux, com o PostgreSQL explicado, está no [README](../README.md). Este guia cobre as imagens, a troca de chave e a volta de versão. Banco com autoridade certificadora própria: monte o arquivo na imagem e aponte `PGSSLROOTCERT` para ele, nas duas imagens. O padrão é a autoridade do RDS.

## 1. Preparar
1. Confirmar a região, as redes com acesso e a retenção do backup ([ADR 0009](adr/0009-infraestrutura.md)).
2. Construir as imagens: `make image`. Na esteira, `APP_VERSION` recebe o commit e aparece na trilha. A `app` tem a aplicação e a tela. A `migrate` tem as migrations.
3. No banco, criar o usuário da aplicação: `CREATE ROLE csd_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '...'`.
4. Gravar os segredos no Secrets Manager:

| Segredo | Conteúdo |
|---|---|
| `DATABASE_URL` | `postgresql://csd_app:...@servidor:5432/csd_privacy?sslmode=verify-full` |
| `MIGRATION_DATABASE_URL` | O mesmo endereço, com o dono do banco. Só a imagem `migrate` recebe |
| `CONFIG_ENCRYPTION_KEY` | `k1:` mais 32 bytes em base64 (`openssl rand -base64 32`) |
| `SESSION_SECRET` | 64 caracteres (`openssl rand -hex 32`) |
| `MAIL_CERTIFICATE` | Só com o envio real de e-mail ligado: `mail_mode = "graph"` ([passo a passo](configurar-email-microsoft.md)) |

O sistema não sobe com configuração incompleta ou insegura e informa o nome da variável.

## 2. Subir
1. Executar a imagem `migrate`, com `APP_DB_USER=csd_app`.
2. Subir a imagem `app`. Conferir `/api/health`.

## 3. Conta root (antes de liberar o endereço para a rede)
1. No servidor, na imagem `app`: `node dist/cli/root-reset.js`. A senha provisória aparece uma única vez.
2. Entrar como `root`, trocar a senha. Até lá, nada mais abre.
3. Guardar a senha no cofre corporativo, com acesso de duas pessoas.

## 4. SSO no Entra ID
1. Criar um aplicativo empresarial com SAML:

| Campo | Valor |
|---|---|
| Identificador (Entity ID) | `https://<endereço>/api/auth/saml/metadata` |
| URL de resposta (ACS) | `https://<endereço>/api/auth/saml/acs` |
| Assinatura | Assertion assinada, SHA-256 |
| Declaração de grupos | Grupos atribuídos ao aplicativo, por ID do grupo |

2. Atribuir ao aplicativo os grupos de perfil e de departamento. Quem estiver em mais de 150 grupos atribuídos não recebe a lista na declaração SAML.
3. No sistema, em Administração, Segurança, Grupos: vincular o grupo de administradores. Sem ele, o SSO não ativa.
4. Em Administração, Autenticação: ler os metadados, salvar o rascunho, testar e ativar. A root continua disponível na entrada, com usuário e senha.

## 5. Cadastros
1. Importar listas e departamentos por CSV.
2. Vincular os grupos de departamento e os demais perfis.
3. Preencher Encarregado e substituto.
4. Enviar o logotipo e o símbolo em Administração, Identidade visual.
5. Avisos por e-mail, opcional: [configurar-email-microsoft.md](configurar-email-microsoft.md).
6. Definir o início do próximo ciclo de revisão em Configurações, Prazos de revisão, e o destino do SIEM em Segurança, Envio ao SIEM.
7. Uma pessoa autorizada importa o inventário real, no ambiente autorizado.

## Emergência: SSO fora do ar
Na entrada, usar a root, com a senha do cofre. Cada uso gera evento crítico e aviso. Depois do uso, trocar a senha: `node dist/cli/root-reset.js`.

**Senha certa recusada:** cinco erros bloqueiam a root por 15 minutos. Durante o bloqueio, a tela repete "Usuário ou senha inválidos", mesmo com a senha certa, para não revelar o bloqueio a quem tenta adivinhar.
- Esperar 15 minutos. Novas tentativas nesse período não aumentam o prazo.
- Com urgência, `node dist/cli/root-reset.js` libera na hora, com nova senha provisória.
- Conferir na trilha quem errou: evento `root_login` com o motivo `locked`.

Para desligar a root enquanto o SSO estiver ativo: `BREAKGLASS_ENABLED=false` e reiniciar.

## Trocar a chave de cifra
Colocar a nova na frente: `k2:<nova>,k1:<antiga>`. A primeira cifra; as demais só decifram. Antes de retirar a antiga: gerar novas cópias, porque as assinadas pela chave antiga deixam de ser aceitas.

## Voltar uma versão
Subir a imagem anterior. As migrations `0001` e `0002` criam a estrutura; a volta delas é restaurar o backup do banco. As `0003` e `0004` têm `down.sql`. A volta da `0003` perde código HTTP, versão e servidor dos eventos, que deixam de conferir na cadeia: exporte a trilha antes. A volta da `0004` apaga o logotipo. As `0005`, `0006` e `0007` também têm `down.sql`: a volta apaga, nesta ordem, nome e e-mail dos titulares, o símbolo e o destino do SIEM. A volta da `0008` perde só a marca de sugestão dos processos. Na volta da `0009`, a root precisa cadastrar o autenticador de novo. A volta da `0010` apaga os rascunhos de DPIA e os cancelados, e desfaz a ligação com o inventário: exporte a cópia completa antes. A volta da `0011` apaga os pareceres de GRC, os aceites de risco e o perfil Riscos (GRC): exporte a cópia completa antes. DPIA com risco aceito volta como aprovado, e o que estava em análise ou aceite volta para o Encarregado. DPIA com mais de uma base legal pede a escolha de uma só na próxima edição. A volta da `0012` apaga as garantias de transferência internacional e os países marcados como reconhecidos pela ANPD: exporte a cópia completa antes. A volta da `0013` apaga a configuração, a fila e o histórico dos avisos por e-mail. A volta da `0014` apaga os números e os códigos dos dossiês, que continuam na trilha. A cópia em JSON feita antes da `0005`, da `0010`, da `0011` ou da `0012` não é aceita depois delas.
