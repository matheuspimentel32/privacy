# 0004. Trilha de auditoria

- **Situação:** Aceita
- **Data:** 28/12/2026

## Decisão

- Evento e ação na mesma transação. Sem trilha, a ação não é concluída.
- Cadeia SHA-256, com trava no banco para manter a ordem. UPDATE e DELETE recusados por permissão e por gatilho.
- Conferência e cópia diárias às 3h15, com Object Lock em modo COMPLIANCE.
- A aplicação não apaga eventos vencidos. O expurgo depende da P11.
- **SIEM:** a fila é gravada, mas não há envio. Ela cresce um registro por evento até existir destino.
- **Conteúdo:** segue o OWASP Logging Cheat Sheet e a ASVS 5.0 (V16). Inventário em [trilha.md](../trilha.md).
- Os atributos incluídos depois (código HTTP, versão e servidor) entram no hash só quando existem. A cadeia anterior continua válida.
- Recusas repetidas da mesma origem são agrupadas a partir da 21ª por minuto.

## Alternativa descartada

Log em arquivo não garante ordem nem integridade.
