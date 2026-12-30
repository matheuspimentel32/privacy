# Trilha de auditoria: o que é registrado

Base: OWASP Logging Cheat Sheet, OWASP Top 10:2025 (A09) e ASVS 5.0, capítulo V16. Consulta em Administração, Trilha de Auditoria.

## O que cada evento guarda

| Pergunta | Atributos |
|---|---|
| Quando | Data e hora em UTC, com milissegundos. A tela mostra o horário de São Paulo |
| Quem | Número da pessoa, tipo (pessoa, conta root, substituto, sistema ou não identificado), perfis e forma de entrada |
| De onde | IP, navegador, referência da sessão, versão do sistema e servidor |
| O quê | Módulo, ação, registro e valores antes e depois |
| Como | Verbo, endereço sem os parâmetros e código da requisição, o mesmo que aparece na mensagem de erro |
| Resultado | Sucesso, recusado ou erro, motivo, gravidade de 1 a 10 e código HTTP nas recusas e nos erros |

**Nunca é registrado:** senha, código, token, cookie, resposta do Entra ID, chave, conteúdo de campo livre, valor recusado na validação e dado de titular. CPF, e-mail e números longos digitados no endereço são removidos. Em arquivos, fica só o código SHA-256 do conteúdo.

## Conferência com a OWASP

| A OWASP pede | Antes | Agora |
|---|---|---|
| Entradas aceitas e recusadas, saídas | Tinha | Senha da root certa com código errado ou ausente também é registrada |
| Falha de autorização | Tinha para módulo | Inclui registro de outro departamento e endereço inexistente |
| Falha de sessão | Parcial | Pedido sem sessão válida e sessão abandonada |
| Falha de validação de entrada | Faltava | Registra os nomes dos campos, nunca os valores |
| Tentativa de contornar regra | Parcial | Toda recusa por regra. As de segurança têm gravidade 7 |
| Excesso de uso | Faltava | Registrado, com agrupamento para não encher a trilha |
| Acesso a dado sensível | Faltava | Abrir atividade, DPIA, solicitação, consulta e lista de pessoas |
| Importação e exportação | Parcial | Conferência do arquivo, recusa, download e falha |
| Erros e serviços externos | Parcial | Código HTTP, falha ao ler metadados, falha de tarefa e queda do sistema |
| Partida, parada e versão | Parcial | Versão, ambiente e nível de log na partida. Aviso de mudança de versão |
| Uso e troca de chaves | Faltava | Troca da chave e falha ao decifrar |
| Administração, perfis e conta root | Tinha | Sem mudança |
| Navegador, versão e servidor | Só navegador | Os três, inclusive no CSV exportado |
| Alerta para comportamento suspeito | Faltava | Aviso no sistema para recusas repetidas, com limite configurável |
| Proteção contra alteração | Tinha | Sem mudança: cadeia de hash, sem UPDATE nem DELETE, cópia com trava |
| Registro fora da aplicação | Faltava | Terraform grava os acessos do balanceador e do WAF (só `validate`) |
| Envio a uma central (SIEM) | Preparado | QRadar, Sentinel, Splunk, Google SecOps e outros. Desligado até o administrador informar o destino |

Não se aplica: pagamento, permissão de celular, termo de uso, antivírus (o sistema não guarda anexos).

## Decisões

- **Se a trilha falhar, a ação não acontece.** Vale também para abrir registro.
- **Recusas repetidas:** as 20 primeiras por minuto, por ação e origem, são gravadas uma a uma. As demais viram um evento com a quantidade. Assim ninguém enche a trilha de propósito.
- **Aviso de tentativas repetidas:** 5 recusas em 24 horas, da mesma origem. Os dois números mudam em Administração, Segurança, Sessão e acesso.
- **Abrir tela ou lista sem dado sensível não é registrado.** Registraria cada clique e esconderia o que importa.
- **Tela sem permissão:** quem digita o endereço vê a página de não encontrada sem que o servidor seja chamado. O registro acontece em qualquer tentativa que chegue ao servidor.
- **Eventos de sucesso não trazem código HTTP**, porque são gravados junto com a ação, antes da resposta.

## Lista de eventos

Gravidade: 1 a 4 informativa, 5 e 6 atenção, 7 a 10 crítica. Sem indicação, é 3.

| Grupo | Ações |
|---|---|
| Entrada e sessão | `login`, `login_failure` (6), `logout` (2), `reauth` (5), `session_expired` (2 ou 3), `session_revoked`, `session_revalidated`, `session_invalid` (4) |
| Conta root | `root_login` (9), `root_reset` (10), `root_password_changed` (9). Até 30/12/2026, também `root_totp_enrolled` (9) |
| Recusas | `access_denied` (5), `record_unavailable` (5), `route_unknown` (4), `csrf_failure` (7), `input_refused` (3 ou 5), `file_refused` (5 ou 8), `action_refused` (4 ou 7), `limit_exceeded` (6), `holder_data_refused` (5) |
| Leitura | `record_viewed` (2), `lookup_viewed` (2), `users_viewed` (2), `audit_viewed` |
| Inventário | `activity_created`, `activity_updated`, `activity_reviewed` (4 ou 6), `activity_returned` (4), `activity_exported` (5), `inventory_exported` (5), `inventory_imported` (5), `lookup_exported` (5) |
| DPIA | `dpia_created`, `dpia_updated`, `dpia_submitted`, `dpia_refreshed`, `dpia_linked` (4), `dpia_canceled` (4), `dpia_reassessed`, `dpia_approved` (4 ou 6), `dpia_returned` (4), `dpia_decided` (6), `dpia_risk_analyzed` (5 ou 6), `dpia_risk_accepted` (6), `dpia_risk_refused` (6) |
| Titulares | `request_created`, `request_identity_confirmed`, `request_holder_updated`, `request_holder_removed` (5), `request_answered`, `request_statement`, `request_reopened`, `request_closed` |
| Cadastros | `option_created` (4), `option_updated` (4 ou 6), `option_renamed` (4 ou 6), `option_deleted` (5), `options_reordered`, `option_suggested`, `option_approved` (4), `option_merged` (5), `lists_imported` (5), `lists_exported` (5), `department_created` (4), `department_updated` (4), `department_deleted` (5), `process_created` (3 ou 4), `process_updated` (4), `process_moved` (4), `process_approved` (4), `process_merged` (5), `process_deleted` (5), `org_imported` (5) |
| Configuração | `field_updated` (4), `custom_field_created` (4), `custom_field_updated` (4), `steps_renamed` (4), `matrix_changed` (7), `parameter_changed` (4 ou 7), `logo_changed` (5), `logo_removed` (5) |
| Perfis e pessoas | `role_created` (8), `role_updated` (8), `role_deleted` (8), `group_linked` (8), `group_unlinked` (8), `user_activated` (7), `user_deactivated` (7), `user_erased` (7) |
| SSO | `sso_metadata_read` (5), `sso_draft_saved` (8), `sso_tested` (8), `sso_activated` (9) |
| Dossiê | `dossier_requested` (3), `dossier_generated` (5), com número e código de conferência, `dossier_checked` (3), com o resultado |
| Avisos por e-mail | `mail_changed` (7), `mail_tested` (5 ou 6), `mail_sent` (2), `mail_refused` (5), `mail_failed` (6) |
| SIEM | `siem_changed` (8), `siem_tested` (5 ou 6), `siem_failed` (8), `siem_recovered` (5) |
| Arquivos e cópia | `import_checked` (4), `export_downloaded` (5), `export_failed` (6), `backup_exported` (8), `backup_checked` (5), `backup_restored` (9), `defaults_restored` (8) |
| Trilha | `audit_exported` (7), `audit_chain_checked` (3 ou 10), `audit_archived` (3 ou 8) |
| Sistema | `system_started`, `system_stopped`, `system_crashed` (9), `version_changed` (5), `key_rotated` (8), `job_failed` (6 ou 8), `internal_error` (6 ou 8), `external_failure` (5) |
