# Configurar os avisos por e-mail na Microsoft

Para quem administra o Microsoft 365. Feito uma vez. Comandos conferidos na documentação da Microsoft em 30/12/2026; nenhum foi executado em um tenant real.

O sistema envia por um aplicativo com certificado. Não usa o usuário nem a senha da conta.

**Antes de começar:** papel Administrador do Exchange no Entra ID, participação em Organization Management no Exchange, permissão para registrar aplicativos e o [módulo do Exchange Online](https://learn.microsoft.com/powershell/exchange/exchange-online-powershell-v2) no PowerShell.

## 1. Criar a caixa de envio

No Centro de administração do Exchange, crie uma caixa só para os avisos. Exemplo: `nao-responda-privacidade@dominio`.

## 2. Registrar o aplicativo

1. No [Microsoft Entra ID](https://entra.microsoft.com), abra Registros de aplicativo, Novo registro.
2. Nome: `CSD Privacy - Avisos`. Só esta organização. Sem URI de redirecionamento.
3. Anote o **ID do aplicativo** e o **ID do diretório (tenant)**.

## 3. Gerar o certificado

No servidor, ou em um computador de confiança da equipe:

```
umask 077
openssl req -x509 -newkey rsa:3072 -sha256 -nodes -days 365 -subj "/CN=CSD Privacy - Avisos" -keyout aviso.key -out aviso.cer
cat aviso.key aviso.cer | base64 -w0 > aviso.b64
```

| Arquivo | O que é | Destino |
|---|---|---|
| `aviso.cer` | Parte pública | Vai para a Microsoft, no passo 4 |
| `aviso.key` | Chave privada | Não é enviada a ninguém |
| `aviso.b64` | As duas partes, para o sistema | Segredo `MAIL_CERTIFICATE`, no cofre de segredos do servidor |

Depois de gravar o segredo, apague `aviso.key` e `aviso.b64` da pasta.

## 4. Enviar a parte pública

No aplicativo, em Certificados e segredos, Certificados, Carregar certificado: envie `aviso.cer`. **Não crie segredo de cliente.**

## 5. Limitar o aplicativo a essa caixa

Use os dois IDs que aparecem em **Aplicativos empresariais**, ao abrir `CSD Privacy - Avisos`. O ID de objeto de Registros de aplicativo é outro e não serve.

```powershell
Connect-ExchangeOnline

$AppId    = "ID-DO-APLICATIVO"
$ObjectId = "ID-DE-OBJETO-EM-APLICATIVOS-EMPRESARIAIS"
$Caixa    = "nao-responda-privacidade@dominio"

New-ServicePrincipal -AppId $AppId -ObjectId $ObjectId -DisplayName "CSD Privacy - Avisos"
New-ManagementScope -Name "CSD Privacy - Avisos" -RecipientRestrictionFilter "PrimarySmtpAddress -eq '$Caixa'"
New-ManagementRoleAssignment -App $ObjectId -Role "Application Mail.Send" -CustomResourceScope "CSD Privacy - Avisos"
```

Confira se o filtro alcança só essa caixa. Precisa aparecer uma linha:

```powershell
Get-Recipient -Filter "PrimarySmtpAddress -eq '$Caixa'"
```

## 6. Não conceder `Mail.Send` no Entra ID

Em Permissões de API do aplicativo, não pode haver `Mail.Send`. As permissões se somam: essa valeria para todas as caixas e anularia o limite do passo 5.

## 7. Preencher no CSD Privacy

1. No servidor: `MAIL_MODE=graph` e o segredo `MAIL_CERTIFICATE`. Reinicie. Sem os dois, o envio continua simulado ou o sistema não sobe e informa o que falta.
2. Em Administração, Notificações: remetente, tenant, ID do aplicativo e domínios autorizados. Salve.
3. Clique em **Enviar teste para mim**. A permissão pode levar de 30 minutos a 2 horas para valer.

## 8. Confirmar o limite

Teste com a caixa certa e com outra qualquer. `InScope` precisa ser `True` na primeira e `False` na segunda:

```powershell
Test-ServicePrincipalAuthorization -Identity $ObjectId -Resource $Caixa | Format-Table
Test-ServicePrincipalAuthorization -Identity $ObjectId -Resource "outra.pessoa@dominio" | Format-Table
```

Depois confirme na prática: troque o remetente na tela por outra caixa, salve e envie o teste. Precisa aparecer que o aplicativo não tem permissão. Volte ao remetente certo.

## 9. Anotar a validade

| Item | Preencher |
|---|---|
| Certificado vence em | |
| Responsável pela renovação | |

O sistema avisa os administradores 30 dias antes. **Para renovar:** repita os passos 3 e 4, troque o segredo, reinicie, envie um teste e só então remova o certificado antigo no Entra ID.

## Se o teste falhar

| Mensagem | O que conferir |
|---|---|
| A Microsoft recusou a identificação | Tenant, ID do aplicativo e se `aviso.cer` é do mesmo par |
| O aplicativo não tem permissão | Passo 5 e a espera de até 2 horas |
| A Microsoft recusou a mensagem | Se a caixa do remetente existe |
| Não foi possível falar com a Microsoft | Saída do servidor para `login.microsoftonline.com` e `graph.microsoft.com`, porta 443 |

## Fontes

- [RBAC for Applications no Exchange Online](https://learn.microsoft.com/exchange/permissions-exo/application-rbac)
- [New-ServicePrincipal](https://learn.microsoft.com/powershell/module/exchangepowershell/new-serviceprincipal)
- [Certificado como identificação do aplicativo](https://learn.microsoft.com/entra/identity-platform/certificate-credentials)
- [Envio pelo Microsoft Graph](https://learn.microsoft.com/graph/api/user-sendmail)
