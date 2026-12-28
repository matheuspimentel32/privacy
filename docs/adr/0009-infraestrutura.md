# 0009. Infraestrutura na AWS

- **Situação:** Pendente (P12)
- **Data:** 28/12/2026

## Decisão

O Terraform descreve ALB interno com WAF, ECS Fargate, RDS Multi-AZ, S3, KMS e Secrets Manager. Só foi executado `validate`.
- **Sem valor, a definir:** região, redes com acesso, RPO e RTO (retenção do backup).
- O limite de requisições fica na memória de cada instância. Com duas instâncias, o limite real dobra. O WAF não tem regra de taxa.
- O backend do estado é definido pela DOP.

## Alternativa descartada

Adotar valores sem decisão.
