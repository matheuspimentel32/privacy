# CSD Privacy

Sistema de governança de privacidade (LGPD): inventário de dados pessoais, consulta, DPIAs, aceite de risco, transferência internacional e solicitações de titulares, com trilha de auditoria.

Pode ser usado por qualquer empresa. O nome e o logotipo são definidos na tela, em Administração.

**Versão:** 1.0.1

## Sumário

1. [O que o sistema faz](#1-o-que-o-sistema-faz)
2. [O que preparar](#2-o-que-preparar)
3. [Baixar e compilar](#3-baixar-e-compilar)
4. [Banco de dados PostgreSQL](#4-banco-de-dados-postgresql)
5. [Armazenamento de arquivos](#5-armazenamento-de-arquivos)
6. [Configurar e ligar](#6-configurar-e-ligar)
7. [Primeiro acesso](#7-primeiro-acesso)
8. [Entrada com o Microsoft Entra ID](#8-entrada-com-o-microsoft-entra-id)
9. [SIEM e e-mail](#9-siem-e-e-mail)
10. [Cadastros iniciais](#10-cadastros-iniciais)
11. [Operação](#11-operação)
12. [Problemas comuns](#12-problemas-comuns)
13. [Responsabilidades de quem implanta](#13-responsabilidades-de-quem-implanta)
14. [Desenvolvimento e testes](#14-desenvolvimento-e-testes)

## 1. O que o sistema faz

| Módulo | Para que serve |
|---|---|
| Painel | Indicadores, prazos e pendências |
| Inventário de Dados | Atividades de tratamento por departamento e processo, com revisão periódica e transferência internacional |
| Consulta de Dados | Onde cada dado, titular, sistema ou país aparece |
| DPIAs | Rascunho automático, avaliação de risco, decisão do Encarregado, parecer de GRC e aceite do departamento |
| Titulares | Solicitações, prazos e respostas |
| Dossiê | Um PDF com toda a história de uma atividade e código para conferir se foi alterado |
| Administração | Perfis, cadastros, prazos, avisos, trilha, SIEM, identidade visual e cópia |

## 2. O que preparar

| Item | Necessário |
|---|---|
| Servidor | Linux com Node.js 24, Git e OpenSSL. Acesso à internet para baixar as bibliotecas |
| Banco | PostgreSQL 16 ou mais novo, com TLS |
| Arquivos | Armazenamento compatível com S3, por HTTPS e com Object Lock |
| Endereço | Um nome só para o sistema, com certificado HTTPS. Exemplo: `privacidade.suaempresa.com.br` |
| Proxy | nginx ou balanceador que receba o HTTPS e repasse ao sistema |
| Entrada | Microsoft Entra ID, com permissão para criar um aplicativo SAML |
| Cofre | Lugar seguro para as senhas e as chaves |

Fora do ambiente de desenvolvimento, o sistema **não liga** sem HTTPS no endereço, sem TLS verificado no banco ou com configuração incompleta. A mensagem informa o nome da variável.

O passo a passo abaixo usa um servidor Linux, sem contêiner. Para contêineres ou AWS, faça a etapa 4 e siga [docs/instalacao.md](docs/instalacao.md).

## 3. Baixar e compilar

```bash
sudo useradd --system --home /opt/csd-privacy --shell /usr/sbin/nologin csd-privacy
sudo mkdir -p /opt/csd-privacy /etc/csd-privacy
sudo chown "$USER" /opt/csd-privacy
git clone https://github.com/matheuspimentel32/privacy.git /opt/csd-privacy
cd /opt/csd-privacy
npm ci
npm run build
chmod -R a+rX /opt/csd-privacy
```

O último comando deixa o usuário do serviço ler os arquivos, sem poder alterá-los.

O repositório é privado: o Git pede uma conta com acesso.

## 4. Banco de dados PostgreSQL

### 4.1 Como funciona

O sistema usa **dois usuários**, para que uma falha na aplicação não permita mudar a estrutura nem apagar a trilha.

| Usuário | Quem usa | O que pode |
|---|---|---|
| `csd_owner` | Só a migração, na instalação e nas atualizações | Criar e alterar tabelas |
| `csd_app` | A aplicação, todo o tempo | Ler e gravar dados. Não cria tabela e não altera nem apaga a trilha |

O banco precisa ser só deste sistema. Cada servidor da aplicação abre até 19 conexões. Não é preciso instalar extensão.

### 4.2 Ligar o TLS no servidor do banco

Em banco gerenciado (RDS, Azure, Cloud SQL), o TLS já existe: baixe o arquivo da autoridade certificadora do provedor e vá para 4.3.

Em servidor próprio, peça à equipe de certificados um certificado com o **nome do servidor do banco** e ajuste o `postgresql.conf`:

```
listen_addresses = '*'
ssl = on
ssl_cert_file = '/etc/postgresql/tls/banco.crt'
ssl_key_file  = '/etc/postgresql/tls/banco.key'
password_encryption = 'scram-sha-256'
```

No `pg_hba.conf`, libere só o servidor da aplicação e só com TLS. Troque `10.0.0.10` pelo endereço dele:

```
hostssl  csd_privacy  csd_owner  10.0.0.10/32  scram-sha-256
hostssl  csd_privacy  csd_app    10.0.0.10/32  scram-sha-256
```

Reinicie o PostgreSQL e libere a porta 5432 no firewall só para esse endereço.

### 4.3 Criar os usuários e o banco

Copie o certificado da autoridade para o servidor da aplicação:

```bash
sudo install -m 644 ca-banco.pem /etc/csd-privacy/ca-banco.pem
```

Gere duas senhas diferentes com `openssl rand -hex 24` e guarde no cofre. Use só letras e números: a senha vai dentro de um endereço, e símbolos como `@`, `/` e `#` quebram a conexão.

Rode com o administrador do PostgreSQL. O comando pergunta as duas senhas:

```bash
psql "host=SERVIDOR user=postgres dbname=postgres sslmode=verify-full sslrootcert=/etc/csd-privacy/ca-banco.pem" \
  -f infra/servidor/criar-banco.sql
```

### 4.4 Testar a conexão

```bash
psql "host=SERVIDOR user=csd_app dbname=csd_privacy sslmode=verify-full sslrootcert=/etc/csd-privacy/ca-banco.pem" \
  -c "SELECT version()"
```

Se aparecer a versão, a rede, o certificado e a senha estão certos. Se der erro, veja [Problemas comuns](#12-problemas-comuns).

### 4.5 Criar as tabelas

```bash
sudo install -m 600 -o csd-privacy infra/servidor/migrate.env.exemplo /etc/csd-privacy/migrate.env
sudo nano /etc/csd-privacy/migrate.env      # troque SERVIDOR e SENHA_DO_DONO
cd apps/api
sudo -u csd-privacy node --env-file=/etc/csd-privacy/migrate.env dist/cli/migrate.js
cd ../..
```

O resultado esperado é `Banco atualizado.` O comando pode ser repetido: ele só aplica o que falta.

O formato do endereço é:

```
postgresql://USUARIO:SENHA@SERVIDOR:5432/csd_privacy?sslmode=verify-full
```

- `SERVIDOR` precisa ser o mesmo nome que está no certificado do banco. Endereço IP só funciona se estiver no certificado.
- `sslmode=verify-full` é obrigatório: confere o certificado e o nome do servidor.
- `PGSSLROOTCERT` é o arquivo da autoridade certificadora do banco.

## 5. Armazenamento de arquivos

Guarda os arquivos exportados e a cópia diária da trilha. Crie dois espaços (buckets), sem acesso público. O da trilha precisa de **Object Lock**, que só pode ser ligado na criação em alguns serviços.

```bash
aws s3api create-bucket --bucket csd-privacy-arquivos
aws s3api create-bucket --bucket csd-privacy-trilha --object-lock-enabled-for-bucket
```

- Fora da AWS, acrescente `--endpoint-url https://seu-servidor`.
- Em região diferente de `us-east-1`, acrescente `--create-bucket-configuration LocationConstraint=REGIAO`.
- A conta usada pelo sistema precisa ler, gravar e apagar no primeiro, e gravar com retenção no segundo (`s3:PutObject` e `s3:PutObjectRetention`).

## 6. Configurar e ligar

### 6.1 Configuração

```bash
sudo install -m 600 -o csd-privacy infra/servidor/app.env.exemplo /etc/csd-privacy/app.env
sudo nano /etc/csd-privacy/app.env
```

| Variável | O que colocar |
|---|---|
| `APP_ENV` | `HML` para teste na empresa, `PRD` para produção. `DEV` só funciona em `localhost` |
| `APP_BASE_URL` | Endereço do sistema, com `https://` |
| `TRUST_PROXY` | Rede do proxy. Sem isso, a trilha registra o endereço do proxy |
| `DATABASE_URL` | Endereço do banco com o usuário `csd_app` |
| `PGSSLROOTCERT` | `/etc/csd-privacy/ca-banco.pem` |
| `CONFIG_ENCRYPTION_KEY` | Resultado de `echo "k1:$(openssl rand -base64 32)"` |
| `SESSION_SECRET` | Resultado de `openssl rand -hex 32` |
| `S3_*` e `AUDIT_BUCKET` | Dados do armazenamento |

Guarde `CONFIG_ENCRYPTION_KEY` no cofre. Sem ela, os segredos gravados no banco não podem ser abertos.

### 6.2 Serviço

```bash
sudo cp infra/servidor/csd-privacy.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now csd-privacy
curl http://127.0.0.1:3000/api/health       # {"status":"ok"}
```

Se o Node não estiver em `/usr/bin/node`, ajuste o caminho no arquivo do serviço (`which node`).

### 6.3 HTTPS

Copie `infra/servidor/nginx.conf` para `/etc/nginx/conf.d/csd-privacy.conf`, troque o endereço e os certificados, e rode `sudo nginx -t && sudo systemctl reload nginx`.

Libere no firewall só a porta 443, para a rede da empresa. A porta 3000 fica fechada para fora do servidor.

## 7. Primeiro acesso

Faça **antes** de liberar o endereço para a rede.

```bash
cd /opt/csd-privacy/apps/api
sudo -u csd-privacy node --env-file=/etc/csd-privacy/app.env dist/cli/root-reset.js
```

1. A senha provisória aparece uma única vez.
2. Abra o endereço do sistema, entre com o usuário `root` e troque a senha.
3. Guarde a nova senha no cofre.

A root é a conta de emergência. Ela entra **só com usuário e senha**, sem segundo fator, por decisão do projeto. Ela configura o sistema, mas não vê os registros. Todo uso fica na trilha e gera aviso.

## 8. Entrada com o Microsoft Entra ID

1. No Entra ID, crie um **aplicativo empresarial** com logon único por SAML:

| Campo | Valor |
|---|---|
| Identificador (Entity ID) | `https://SEU_ENDERECO/api/auth/saml/metadata` |
| URL de resposta (ACS) | `https://SEU_ENDERECO/api/auth/saml/acs` |
| Assinatura | Assertion assinada, SHA-256 |
| Declaração de grupos | Grupos atribuídos ao aplicativo, por ID do grupo |

2. Crie um grupo para cada perfil e um para cada departamento, e atribua todos ao aplicativo.
3. No sistema, como root, abra Administração, Segurança, Grupos, e vincule o grupo dos administradores. Sem ele, a entrada pela Microsoft não ativa.
4. Em Administração, Autenticação: leia os metadados do aplicativo, salve, teste e ative.
5. Entre com uma pessoa do grupo de administradores e vincule os demais perfis.

O servidor precisa alcançar `login.microsoftonline.com` pela porta 443.

Para o aceite de risco, crie também o grupo de GRC e defina, por departamento, quem recebe a permissão "Aceitar risco".

## 9. SIEM e e-mail

- **SIEM:** em Administração, Segurança, Envio ao SIEM. Escolha o produto, informe o destino e use o botão de teste. Aceita QRadar, Microsoft Sentinel, Splunk, Google SecOps e destino HTTPS. Libere a saída do servidor para o destino.
- **E-mail, opcional:** começa **simulado**, e nenhuma mensagem sai. Para enviar pelo Microsoft 365, siga [docs/configurar-email-microsoft.md](docs/configurar-email-microsoft.md).

## 10. Cadastros iniciais

O sistema começa vazio. Em Administração:
1. **Identidade visual:** envie o logotipo e o símbolo da empresa.
2. **Cadastros:** baixe os modelos, preencha e importe listas e departamentos.
3. **Configurações:** preencha o Encarregado, os prazos e o modelo de resposta ao titular. Troque `[nome da empresa]`: enquanto houver texto entre colchetes, a resposta não é enviada.
4. **Inventário de Dados:** baixe o modelo e importe as atividades.

A lista de países com proteção reconhecida pela ANPD está em [docs/cadastros](docs/cadastros), para conferência do Jurídico antes da importação.

## 11. Operação

### Atualizar a versão

Faça antes um backup do banco.

```bash
cd /opt/csd-privacy
git pull
npm ci
npm run build
chmod -R a+rX /opt/csd-privacy
cd apps/api
sudo -u csd-privacy node --env-file=/etc/csd-privacy/migrate.env dist/cli/migrate.js
sudo systemctl restart csd-privacy
```

### Backup e restauração do banco

```bash
pg_dump -Fc "host=SERVIDOR user=csd_owner dbname=csd_privacy sslmode=verify-full sslrootcert=/etc/csd-privacy/ca-banco.pem" -f privacy.dump
```

Para restaurar, crie um banco vazio com os mesmos usuários (4.3), use `pg_restore` com o `csd_owner` e rode a migração (4.5), que refaz as permissões. Guarde junto a `CONFIG_ENCRYPTION_KEY`.

A cópia em Administração, Cópia e restauração, serve para levar os cadastros a outro ambiente. Ela não substitui o backup do banco.

### Dia a dia

| Situação | O que fazer |
|---|---|
| Ver os registros do serviço | `sudo journalctl -u csd-privacy` |
| Entra ID fora do ar | Entrar com a root |
| Senha da root perdida ou bloqueada | Repetir o comando da etapa 7 |
| Voltar uma versão ou trocar a chave | [docs/instalacao.md](docs/instalacao.md) |
| Conferir a trilha | Administração, Trilha de Auditoria |
| Conferir um dossiê | Inventário de Dados, Conferir dossiê |

## 12. Problemas comuns

| Mensagem | Causa provável | Solução |
|---|---|---|
| `DATABASE_URL deve usar sslmode=verify-full` | Falta o final do endereço | Acrescente `?sslmode=verify-full` |
| `unable to verify the first certificate`, `certificate verify failed` | A autoridade do certificado não é a de `PGSSLROOTCERT` | Confira o arquivo. Se o erro for no S3, use `NODE_EXTRA_CA_CERTS` |
| `does not match certificate's altnames`, `IP address mismatch` | O nome no endereço é diferente do certificado | Use o nome que está no certificado |
| `password authentication failed` | Senha errada ou com símbolo | Troque por uma senha só com letras e números |
| `no pg_hba.conf entry` | O banco não libera este servidor | Revise o `pg_hba.conf` (4.2) |
| `Can't reach database server`, `ECONNREFUSED`, `timeout` | Firewall, porta ou `listen_addresses` | Teste com o `psql` de 4.4 |
| `permission denied for schema public` | A migração rodou com o usuário da aplicação | Use o `csd_owner` em `migrate.env` |
| `permission denied for table` | A migração não terminou | Rode a migração de novo (4.5) |
| `Configuração inválida: NOME` | Variável vazia ou com formato errado | Corrija a variável informada |
| A entrada volta para a tela inicial | `APP_BASE_URL` diferente do endereço usado ou proxy sem HTTPS | Iguale o endereço e use o `nginx.conf` de exemplo |

## 13. Responsabilidades de quem implanta

O sistema foi testado com dados fictícios e provedores simulados. Cabe à empresa que implanta:
- testar a entrada com o próprio Entra ID, o envio ao próprio SIEM e, se usar, o Microsoft 365;
- fazer o teste de invasão e o teste de restauração do backup;
- testar os navegadores que usa (os testes automáticos usam o Chromium);
- validar com o Jurídico as listas, os prazos e os textos.

O que foi testado e o que não foi está em [docs/fases.md](docs/fases.md).

## 14. Desenvolvimento e testes

Para experimentar em uma máquina local, com Node.js 24, Docker e Make:

```bash
npm ci
make dev
```

O banco nasce sem nenhuma pessoa, só com a conta root. Em outro terminal, gere a senha provisória dela com `npm run root:reset -w @csd/api`, abra http://localhost:5173 e entre com o usuário `root`. As portas 5173, 3100, 5442 e 8343 precisam estar livres.

As pessoas fictícias existem só nos testes automatizados, em bancos próprios, e não entram no sistema.

| Comando | O que faz |
|---|---|
| `make check` | Tipos, lint, testes e dependências |
| `make e2e` | Jornada completa no navegador, com acessibilidade e quatro larguras |
| `npm run test:guards` | Desliga cada trava de segurança e exige que um teste falhe |

Na primeira vez, o navegador de teste precisa de: `npx playwright install chromium` e `sudo npx playwright install-deps chromium`.

## Documentos

- [docs/instalacao.md](docs/instalacao.md): contêineres, AWS, troca de chave e volta de versão.
- [docs/seguranca.md](docs/seguranca.md) e [docs/owasp-por-tela.md](docs/owasp-por-tela.md): revisão de segurança.
- [docs/trilha.md](docs/trilha.md): o que a trilha registra.
- [docs/adr](docs/adr): decisões. [docs/governance](docs/governance): aprovações e bibliotecas.
- [CLAUDE.md](CLAUDE.md): como trabalhar no código.
