# 0009. Infraestrutura na AWS

- **Situação:** Parcial. Região provável definida; o restante é da governança
- **Data:** 28/12/2026

## Decisão

O Terraform descreve ALB interno com WAF, ECS Fargate, RDS Multi-AZ, S3, KMS e Secrets Manager. Só foi executado `validate`.
- **Região (P12):** o dono do produto indicou o Norte da Virgínia (`us-east-1`) como provável. O valor é informado no ambiente, não fica fixo no código.
- **Ponto de atenção:** o inventário só descreve onde os dados estão, mas o sistema guarda nome e e-mail dos titulares que fazem solicitações e das pessoas usuárias. Nessa região, eles ficam fora do Brasil. É transferência internacional (LGPD, arts. 33 a 36) e precisa da avaliação do Encarregado antes do uso com dados reais. Em `sa-east-1` (São Paulo) a questão não existe, e nada muda no sistema.
- **Forma de acesso, RPO e RTO (P12):** o dono do produto tratou como assunto de governança. O sistema não depende dessas respostas. O Terraform pede as redes com acesso e a retenção do backup, sem valor padrão.
- Acessos ao balanceador e ao WAF são gravados, com cookie, token e parâmetros de busca ocultos no log do WAF. O log do balanceador guarda o endereço completo.
- O limite de requisições fica na memória de cada instância. Com duas instâncias, o limite real dobra. O WAF não tem regra de taxa.
- A saída para um SIEM em porta diferente da 443 é liberada só para a rede informada em `siem`.
- O backend do estado é definido pela equipe de infraestrutura.

## Alternativa descartada

Fixar valores sem decisão.
