output "alb_dns_name" {
  value = aws_lb.main.dns_name
}

output "ecr_web_url" {
  value = aws_ecr_repository.web.repository_url
}

output "ecr_worker_url" {
  value = aws_ecr_repository.worker.repository_url
}

output "ecs_cluster_name" {
  value = aws_ecs_cluster.main.name
}

output "secrets_manager_arn" {
  value = aws_secretsmanager_secret.app.arn
}
