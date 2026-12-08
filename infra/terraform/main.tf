# Reference Production Cloud Blueprint (AWS) for SlotForge
# Illustrates how the local Docker Compose modular monolith maps to production infrastructure.

terraform {
  required_version = ">= 1.6.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.70"
    }
  }
}

variable "environment" {
  type    = string
  default = "prod"
}

variable "region" {
  type    = string
  default = "eu-central-1"
}

variable "db_master_password" {
  type      = string
  sensitive = true
}

provider "aws" {
  region = var.region
}

# 1. Network isolation (Public ALB subnets + Private App/DB subnets)
module "vpc" {
  source  = "terraform-aws-modules/vpc/aws"
  version = "~> 5.13"

  name = "slotforge-${var.environment}"
  cidr = "10.42.0.0/16"

  azs             = ["${var.region}a", "${var.region}b"]
  public_subnets  = ["10.42.1.0/24", "10.42.2.0/24"]
  private_subnets = ["10.42.11.0/24", "10.42.12.0/24"]

  enable_nat_gateway = true
  single_nat_gateway = var.environment != "prod"
}

# 2. Managed PostgreSQL 16 (Multi-AZ for RLS + btree_gist exclusion constraints)
resource "aws_db_subnet_group" "postgres" {
  name       = "slotforge-${var.environment}-db"
  subnet_ids = module.vpc.private_subnets
}

resource "aws_db_instance" "postgres" {
  identifier              = "slotforge-${var.environment}-pg"
  engine                  = "postgres"
  engine_version          = "16.4"
  instance_class          = var.environment == "prod" ? "db.m7g.large" : "db.t4g.micro"
  allocated_storage       = 50
  storage_encrypted       = true
  multi_az                = var.environment == "prod"
  db_name                 = "slotforge"
  username                = "slotforge_admin"
  password                = var.db_master_password
  db_subnet_group_name    = aws_db_subnet_group.postgres.name
  backup_retention_period = 14
  deletion_protection     = var.environment == "prod"
  skip_final_snapshot     = var.environment != "prod"
}

# 3. ECS Fargate Cluster (runs `apps/api` and `apps/worker` independently scaled)
resource "aws_ecs_cluster" "main" {
  name = "slotforge-${var.environment}"

  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

output "postgres_endpoint" {
  value = aws_db_instance.postgres.endpoint
}

output "ecs_cluster_arn" {
  value = aws_ecs_cluster.main.arn
}
