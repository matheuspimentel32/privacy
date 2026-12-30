# Só a estrutura dos segredos. Os valores são gravados pela equipe de infraestrutura, fora do Terraform e do git.
locals {
  app_secrets     = concat(["DATABASE_URL", "CONFIG_ENCRYPTION_KEY", "SESSION_SECRET"], var.mail_mode == "graph" ? ["MAIL_CERTIFICATE"] : [])
  migrate_secrets = ["MIGRATION_DATABASE_URL"]
}
resource "aws_secretsmanager_secret" "main" {
  for_each   = toset(concat(local.app_secrets, local.migrate_secrets))
  name       = "${local.name}/${each.value}"
  kms_key_id = aws_kms_key.main.arn
}

data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account]
    }
  }
}
# Papéis de partida separados: a aplicação nunca recebe a senha do dono do banco.
resource "aws_iam_role" "exec" {
  for_each           = { app = local.app_secrets, migrate = local.migrate_secrets }
  name               = "${local.name}-exec-${each.key}"
  assume_role_policy = data.aws_iam_policy_document.assume.json
}
resource "aws_iam_role_policy_attachment" "exec" {
  for_each   = aws_iam_role.exec
  role       = each.value.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}
resource "aws_iam_role_policy" "exec" {
  for_each = { app = local.app_secrets, migrate = local.migrate_secrets }
  role     = aws_iam_role.exec[each.key].id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = "secretsmanager:GetSecretValue", Resource = [for s in each.value : aws_secretsmanager_secret.main[s].arn] },
    { Effect = "Allow", Action = "kms:Decrypt", Resource = aws_kms_key.main.arn },
  ] })
}
resource "aws_iam_role" "app" {
  name               = "${local.name}-app"
  assume_role_policy = data.aws_iam_policy_document.assume.json
}
resource "aws_iam_role_policy" "app" {
  role = aws_iam_role.app.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"], Resource = "${aws_s3_bucket.files.arn}/*" },
    # Na cópia da trilha, a aplicação só grava: não lê, não apaga e não muda a trava.
    { Effect = "Allow", Action = ["s3:PutObject", "s3:PutObjectRetention"], Resource = "${aws_s3_bucket.audit.arn}/*" },
    { Effect = "Allow", Action = ["kms:GenerateDataKey", "kms:Decrypt"], Resource = aws_kms_key.main.arn },
  ] })
}

resource "aws_cloudwatch_log_group" "main" {
  for_each          = toset(["app", "migrate"])
  name              = "/csd-privacy/${lower(var.environment)}/${each.value}"
  retention_in_days = var.log_retention_days
  kms_key_id        = aws_kms_key.main.arn
}
resource "aws_ecs_cluster" "main" { name = local.name }

locals {
  container = {
    essential              = true
    readonlyRootFilesystem = true
    user                   = "1000"
    linuxParameters        = { initProcessEnabled = true, capabilities = { drop = ["ALL"] } }
  }
}
resource "aws_ecs_task_definition" "app" {
  family                   = "${local.name}-app"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  execution_role_arn       = aws_iam_role.exec["app"].arn
  task_role_arn            = aws_iam_role.app.arn
  container_definitions = jsonencode([merge(local.container, {
    name         = "app"
    image        = var.app_image
    portMappings = [{ containerPort = 3000 }]
    environment = [for k, v in {
      APP_ENV      = var.environment
      APP_BASE_URL = "https://${var.domain_name}"
      TRUST_PROXY  = join(",", var.alb_subnet_cidrs)
      S3_REGION    = var.region
      S3_BUCKET    = aws_s3_bucket.files.id
      AUDIT_BUCKET = aws_s3_bucket.audit.id
      MAIL_MODE    = var.mail_mode
    } : { name = k, value = v }]
    secrets          = [for s in local.app_secrets : { name = s, valueFrom = aws_secretsmanager_secret.main[s].arn }]
    logConfiguration = { logDriver = "awslogs", options = { awslogs-group = aws_cloudwatch_log_group.main["app"].name, awslogs-region = var.region, awslogs-stream-prefix = "app" } }
  })])
}
# Executada à parte, antes de cada versão, com o dono do banco.
resource "aws_ecs_task_definition" "migrate" {
  family                   = "${local.name}-migrate"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.exec["migrate"].arn
  container_definitions = jsonencode([merge(local.container, {
    name             = "migrate"
    image            = var.migrate_image
    environment      = [{ name = "APP_DB_USER", value = "csd_app" }]
    secrets          = [for s in local.migrate_secrets : { name = s, valueFrom = aws_secretsmanager_secret.main[s].arn }]
    logConfiguration = { logDriver = "awslogs", options = { awslogs-group = aws_cloudwatch_log_group.main["migrate"].name, awslogs-region = var.region, awslogs-stream-prefix = "migrate" } }
  })])
}
resource "aws_ecs_service" "app" {
  name                               = "app"
  cluster                            = aws_ecs_cluster.main.id
  task_definition                    = aws_ecs_task_definition.app.arn
  desired_count                      = 2
  launch_type                        = "FARGATE"
  health_check_grace_period_seconds  = 60
  deployment_minimum_healthy_percent = 100
  enable_execute_command             = false
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  network_configuration {
    subnets         = var.private_subnet_ids
    security_groups = [aws_security_group.app.id]
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.app.arn
    container_name   = "app"
    container_port   = 3000
  }
  depends_on = [aws_lb_listener.https]
}

resource "aws_lb" "main" {
  name                       = local.name
  internal                   = true
  load_balancer_type         = "application"
  security_groups            = [aws_security_group.alb.id]
  subnets                    = var.private_subnet_ids
  drop_invalid_header_fields = true
  enable_deletion_protection = true
  access_logs {
    bucket  = aws_s3_bucket.access.id
    prefix  = "alb"
    enabled = true
  }
  depends_on = [aws_s3_bucket_policy.access]
}
resource "aws_lb_target_group" "app" {
  name        = local.name
  port        = 3000
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = var.vpc_id
  health_check {
    path    = "/api/health"
    matcher = "200"
  }
}
resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.main.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-Res-2021-06"
  certificate_arn   = var.certificate_arn
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.app.arn
  }
}
resource "aws_wafv2_web_acl" "main" {
  name  = local.name
  scope = "REGIONAL"
  default_action {
    allow {}
  }
  dynamic "rule" {
    for_each = { AWSManagedRulesCommonRuleSet = 1, AWSManagedRulesKnownBadInputsRuleSet = 2, AWSManagedRulesSQLiRuleSet = 3 }
    content {
      name     = rule.key
      priority = rule.value
      override_action {
        none {}
      }
      statement {
        managed_rule_group_statement {
          vendor_name = "AWS"
          name        = rule.key
          # A resposta SAML e a importação de CSV passam de 8 KB; o limite de tamanho fica na aplicação.
          dynamic "rule_action_override" {
            for_each = rule.key == "AWSManagedRulesCommonRuleSet" ? ["SizeRestrictions_BODY"] : []
            content {
              name = rule_action_override.value
              action_to_use {
                count {}
              }
            }
          }
        }
      }
      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = rule.key
        sampled_requests_enabled   = false
      }
    }
  }
  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = local.name
    sampled_requests_enabled   = false
  }
}
resource "aws_wafv2_web_acl_association" "main" {
  resource_arn = aws_lb.main.arn
  web_acl_arn  = aws_wafv2_web_acl.main.arn
}
