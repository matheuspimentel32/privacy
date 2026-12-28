# 0004. Trilha de auditoria

- **Situação:** Aceita
- **Data:** 28/12/2026

## Decisão

- Evento e ação na mesma transação. Sem trilha, a ação não é concluída.
- Cadeia SHA-256, com trava no banco para manter a ordem. UPDATE e DELETE recusados por permissão e por gatilho.
- Conferência e cópia diárias às 3h15, com Object Lock em modo COMPLIANCE.
- A aplicação não apaga eventos vencidos. O prazo de 5 anos está confirmado (P11); o expurgo é tarefa do dono do banco.
- **SIEM:** o destino é definido em Administração, Segurança, Envio ao SIEM. Nasce desligado e só liga depois de um evento de teste aceito.

| Produto | Transporte | Formato |
|---|---|---|
| IBM QRadar | Syslog com TLS | LEEF 1.0 |
| Microsoft Sentinel | Syslog com TLS, até o servidor com o Azure Monitor Agent | CEF |
| Splunk | HTTPS, HTTP Event Collector | JSON |
| Google SecOps | HTTPS, feed do tipo webhook | JSON, um evento por linha |
| Outro | Syslog com TLS ou HTTPS | LEEF, CEF ou JSON |

- **Fila:** um envio por minuto, em ordem. Em falha, nova tentativa em 1, 2, 4 minutos, até uma por hora. Nenhum evento é pulado. Administradores recebem aviso no sistema.
- **Repetição:** se a conexão cair depois da entrega e antes da confirmação, o lote é reenviado. O SIEM descarta a repetição pelo número do evento.
- **Limite do syslog:** o protocolo não confirma evento por evento. A entrega vale quando a conexão conferida recebe tudo e encerra sem erro. Por HTTPS, só a resposta 2xx confirma.
- **Conteúdo:** o mesmo da trilha. Pessoas pelo número, sem nome nem e-mail. Dados de titulares não seguem.
- **Proteções:** certificado sempre conferido, chave cifrada que não volta à tela e não segue para outro endereço, sem redirecionamento, endereço do próprio servidor e de metadados da nuvem recusados.
- **Desligado:** a fila guarda os últimos 30 dias, que seguem ao ligar. Ligado: o entregue sai da fila em um dia. A trilha continua completa no banco nos dois casos.
- **Conteúdo:** segue o OWASP Logging Cheat Sheet e a ASVS 5.0 (V16). Inventário em [trilha.md](../trilha.md).
- Os atributos incluídos depois (código HTTP, versão e servidor) entram no hash só quando existem. A cadeia anterior continua válida.
- Recusas repetidas da mesma origem são agrupadas a partir da 21ª por minuto.

## Alternativa descartada

Log em arquivo não garante ordem nem integridade.
