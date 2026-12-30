terraform {
  required_version = ">= 1.15, < 2.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "6.75.0"
    }
  }
  # O estado guarda dados sensíveis. O backend (S3 com KMS e trava) é definido pela equipe de infraestrutura.
  backend "s3" {}
}

provider "aws" {
  region = var.region
  default_tags { tags = { Project = "csd-privacy", Environment = var.environment, Classification = "RESTRITO", ManagedBy = "terraform" } }
}
