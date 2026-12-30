# Sem valor padrão no que ainda depende de confirmação (ADR 0009).
variable "region" {
  description = "Provável: us-east-1 (Norte da Virgínia). Informar no ambiente."
  type        = string
}
variable "environment" {
  type = string
  validation {
    condition     = contains(["HML", "PRD"], var.environment)
    error_message = "Use HML ou PRD. DEV roda só na máquina local."
  }
}
variable "vpc_id" { type = string }
variable "private_subnet_ids" {
  type = list(string)
  validation {
    condition     = length(var.private_subnet_ids) >= 2
    error_message = "Informe ao menos duas sub-redes privadas, em zonas diferentes."
  }
}
variable "allowed_cidrs" {
  description = "Redes internas ou da VPN que podem abrir o sistema."
  type        = list(string)
  validation {
    condition     = length(var.allowed_cidrs) > 0 && !contains(var.allowed_cidrs, "0.0.0.0/0")
    error_message = "O acesso é só pela rede interna."
  }
}
variable "alb_subnet_cidrs" {
  description = "Redes do balanceador, únicas aceitas em X-Forwarded-For."
  type        = list(string)
}
variable "domain_name" { type = string }
variable "certificate_arn" { type = string }
variable "app_image" {
  type = string
  validation {
    condition     = can(regex("@sha256:[0-9a-f]{64}$", var.app_image))
    error_message = "Informe a imagem pelo digest."
  }
}
variable "migrate_image" {
  type = string
  validation {
    condition     = can(regex("@sha256:[0-9a-f]{64}$", var.migrate_image))
    error_message = "Informe a imagem pelo digest."
  }
}
variable "backup_retention_days" {
  description = "Depende do RPO, definido pela governança (ADR 0009)."
  type        = number
  validation {
    condition     = var.backup_retention_days >= 7 && var.backup_retention_days <= 35
    error_message = "Entre 7 e 35 dias."
  }
}
variable "siem" {
  description = "Destino do SIEM na rede interna, quando não usa a porta 443 (ADR 0004). Nulo: sem saída liberada."
  type        = object({ cidr = string, port = number })
  default     = null
  validation {
    condition     = var.siem == null || try(can(cidrnetmask(var.siem.cidr)) && tonumber(split("/", var.siem.cidr)[1]) >= 24, false)
    error_message = "Informe só a rede do SIEM, com máscara /24 ou menor."
  }
}
variable "mail_mode" {
  description = "Avisos por e-mail (ADR 0022). \"graph\" envia pela Microsoft e exige o segredo MAIL_CERTIFICATE."
  type        = string
  default     = "simulated"
  validation {
    condition     = contains(["simulated", "graph"], var.mail_mode)
    error_message = "Use simulated ou graph."
  }
}
variable "db_instance_class" { type = string }
variable "db_storage_gb" { type = number }
variable "audit_lock_days" {
  description = "Trava mínima da cópia da trilha. Padrão provisório de 5 anos (P11)."
  type        = number
  default     = 1826
}
variable "log_retention_days" {
  type    = number
  default = 365
}
