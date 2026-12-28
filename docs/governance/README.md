# Governança

## Aprovações

| Etapa | Quem aprova | Situação |
|---|---|---|
| Início e execução das Fases 0 a 8 sem parada | Dono do produto | Autorizado em 28/12/2026 |
| Padrões provisórios P1 a P11 | Dono do produto | Autorizado em 28/12/2026. Falta a confirmação das áreas (ADR 0008) |
| P12 e publicação | DSI e DOP | Pendente |
| Aceite de cada fase | Dono do produto | Pendente |
| Teste de invasão | DSI | Pendente |
| Uso com dados reais | Encarregado e DSI | Pendente |

## Ficha de risco

- **Classificação:** RESTRITO.
- **Dados pessoais:** só de usuários internos (nome, e-mail, Object ID, departamento, IP na trilha) e contatos do Encarregado e do substituto.
- **Indisponibilidade:** o inventário e os prazos ficam sem consulta. Não afeta a operação de mercado.

## Bibliotecas em execução

| Biblioteca | Para quê |
|---|---|
| `@nestjs/*`, `express`, `helmet`, `rxjs`, `reflect-metadata` | Servidor e cabeçalhos |
| `@prisma/*`, `pg`, `pg-boss` | Banco e tarefas |
| `@node-saml/node-saml`, `@xmldom/xmldom` | SAML |
| `@node-rs/argon2`, `otplib`, `qrcode` | Conta root |
| `@aws-sdk/client-s3` | Arquivos |
| `pdfkit` | PDF |
| `pino` | Log técnico |
| `zod` | Validação |
| `react`, `react-dom`, `react-router`, `lucide-react` | Tela |

Biblioteca nova: registrar aqui nome, motivo e aprovação.
