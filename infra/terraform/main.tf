# Simplified Hackathon AWS Architecture for Krikbuzz Live
# Single region (eu-central-1), 1 VPC (2 public subnets, NO NAT Gateway),
# 1 ALB, 1 ECS cluster, 3 ECS services (web, realtime, workers), 2 ECR repos,
# 1 Secrets Manager JSON secret, minimal IAM roles, 3 CloudWatch log groups.
# Reuses existing Supabase (eu-central-1), Upstash Redis, Gnani AI, and S3 bucket `krikbuzz` (ap-southeast-2).

data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  name = "krikbuzz-live"
  secret_keys = [
    "DATABASE_URL",
    "DIRECT_DATABASE_URL",
    "JWT_SECRET",
    "UPSTASH_REDIS_REST_URL",
    "UPSTASH_REDIS_REST_TOKEN",
    "GNANI_API_KEY_PRIMARY",
  ]
  secret_mappings = [
    for k in local.secret_keys : {
      name      = k
      valueFrom = "${aws_secretsmanager_secret.app.arn}:${k}::"
    }
  ]
  common_env = [
    { name = "NODE_ENV", value = "production" },
    { name = "APP_URL", value = var.app_url },
    { name = "NEXT_PUBLIC_APP_URL", value = var.app_url },
    { name = "NEXT_PUBLIC_API_URL", value = var.app_url },
    { name = "NEXT_PUBLIC_WS_URL", value = var.ws_url },
    { name = "DB_SSL_MODE", value = "verify-full" },
    { name = "DB_SSL_CA_PATH", value = "certs/prod-ca-2021.crt" },
    { name = "DB_POOL_MAX", value = "5" },
    { name = "REDIS_ENABLED", value = "true" },
    { name = "REDIS_KEY_NAMESPACE", value = "krikbuzz:production" },
    { name = "AI_CONCURRENCY_LLM", value = "4" },
    { name = "AI_CONCURRENCY_STT", value = "2" },
    { name = "AI_CONCURRENCY_TTS", value = "2" },
    { name = "REALTIME_PORT", value = "4001" },
    { name = "REALTIME_PATH", value = "/ws" },
    { name = "GNANI_BASE_URL", value = "https://api.vachana.ai/v1" },
    { name = "GNANI_MODEL", value = "evon-v3.5" },
    { name = "AWS_REGION", value = var.s3_region },
    { name = "AWS_S3_BUCKET", value = "krikbuzz" },
    { name = "AWS_S3_BACKUP_PREFIX", value = "backups/" },
    { name = "AWS_S3_ASSETS_PREFIX", value = "assets/" },
    { name = "LOG_LEVEL", value = "info" },
    { name = "LOG_FORMAT", value = "json" },
  ]
}

# ── 1. Networking (2 public subnets, zero NAT Gateway cost) ───────────────────
resource "aws_vpc" "main" {
  cidr_block           = "10.20.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true
}

resource "aws_internet_gateway" "igw" {
  vpc_id = aws_vpc.main.id
}

resource "aws_subnet" "public" {
  count                   = 2
  vpc_id                  = aws_vpc.main.id
  cidr_block              = cidrsubnet(aws_vpc.main.cidr_block, 8, count.index)
  availability_zone       = data.aws_availability_zones.available.names[count.index]
  map_public_ip_on_launch = true
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.igw.id
  }
}

resource "aws_route_table_association" "public" {
  count          = 2
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

# ── 2. Security Groups (ALB-only ingress; zero ingress on workers) ────────────
resource "aws_security_group" "alb" {
  name   = "${local.name}-alb-sg"
  vpc_id = aws_vpc.main.id
  ingress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "web" {
  name   = "${local.name}-web-sg"
  vpc_id = aws_vpc.main.id
  ingress {
    from_port       = 3000
    to_port         = 3000
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "realtime" {
  name   = "${local.name}-realtime-sg"
  vpc_id = aws_vpc.main.id
  ingress {
    from_port       = 4001
    to_port         = 4001
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "workers" {
  name   = "${local.name}-workers-sg"
  vpc_id = aws_vpc.main.id
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# ── 3. ECR (2 repos, keep last 5 images each) ─────────────────────────────────
resource "aws_ecr_repository" "web" {
  name = "${local.name}-web"
  image_scanning_configuration { scan_on_push = true }
}

resource "aws_ecr_repository" "worker" {
  name = "${local.name}-worker"
  image_scanning_configuration { scan_on_push = true }
}

resource "aws_ecr_lifecycle_policy" "prune" {
  for_each   = { web = aws_ecr_repository.web.name, worker = aws_ecr_repository.worker.name }
  repository = each.value
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep last 5 images"
      selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 5 }
      action       = { type = "expire" }
    }]
  })
}

# ── 4. Secrets Manager shell (populate values outside Terraform) ──────────────
resource "aws_secretsmanager_secret" "app" {
  name                    = "${local.name}/production/secrets"
  recovery_window_in_days = 7
}

# ── 5. CloudWatch Logs (7-day retention for low hackathon cost) ───────────────
resource "aws_cloudwatch_log_group" "svc" {
  for_each          = toset(["web", "realtime", "workers"])
  name              = "/ecs/${local.name}/${each.key}"
  retention_in_days = 7
}

# ── 6. IAM (minimal execution + task roles) ───────────────────────────────────
data "aws_iam_policy_document" "ecs_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "execution" {
  name               = "${local.name}-exec-role"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}

resource "aws_iam_role_policy_attachment" "exec_managed" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "exec_secrets" {
  role = aws_iam_role.execution.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["secretsmanager:GetSecretValue"]
      Resource = [aws_secretsmanager_secret.app.arn]
    }]
  })
}

resource "aws_iam_role" "task" {
  name               = "${local.name}-task-role"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}

# ── 7. Application Load Balancer (Web /* and WebSocket /ws) ───────────────────
resource "aws_lb" "main" {
  name               = "${local.name}-alb"
  load_balancer_type = "application"
  security_groups    = [aws_security_group.alb.id]
  subnets            = aws_subnet.public[*].id
  idle_timeout       = 120
}

resource "aws_lb_target_group" "web" {
  name        = "${local.name}-web-tg"
  port        = 3000
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = aws_vpc.main.id
  health_check {
    path    = "/api/health"
    matcher = "200"
  }
}

resource "aws_lb_target_group" "realtime" {
  name        = "${local.name}-rt-tg"
  port        = 4001
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = aws_vpc.main.id
  health_check {
    path    = "/health"
    matcher = "200"
  }
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.main.arn
  port              = 80
  protocol          = "HTTP"

  dynamic "default_action" {
    for_each = var.acm_certificate_arn != "" ? [1] : []
    content {
      type = "redirect"
      redirect {
        port        = "443"
        protocol    = "HTTPS"
        status_code = "HTTP_301"
      }
    }
  }
  dynamic "default_action" {
    for_each = var.acm_certificate_arn == "" ? [1] : []
    content {
      type             = "forward"
      target_group_arn = aws_lb_target_group.web.arn
    }
  }
}

resource "aws_lb_listener_rule" "ws_http" {
  count        = var.acm_certificate_arn == "" ? 1 : 0
  listener_arn = aws_lb_listener.http.arn
  priority     = 10
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.realtime.arn
  }
  condition {
    path_pattern { values = ["/ws", "/ws/*"] }
  }
}

resource "aws_lb_listener" "https" {
  count             = var.acm_certificate_arn != "" ? 1 : 0
  load_balancer_arn = aws_lb.main.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.acm_certificate_arn
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.web.arn
  }
}

resource "aws_lb_listener_rule" "ws_https" {
  count        = var.acm_certificate_arn != "" ? 1 : 0
  listener_arn = aws_lb_listener.https[0].arn
  priority     = 10
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.realtime.arn
  }
  condition {
    path_pattern { values = ["/ws", "/ws/*"] }
  }
}

# ── 8. ECS Cluster & 3 Services (1 task each) ─────────────────────────────────
resource "aws_ecs_cluster" "main" {
  name = "${local.name}-cluster"
}

resource "aws_ecs_task_definition" "web" {
  family                   = "${local.name}-web"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = 512
  memory                   = 1024
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn
  container_definitions = jsonencode([{
    name         = "web"
    image        = "${aws_ecr_repository.web.repository_url}:latest"
    essential    = true
    portMappings = [{ containerPort = 3000, protocol = "tcp" }]
    environment  = local.common_env
    secrets      = local.secret_mappings
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.svc["web"].name
        "awslogs-region"        = var.aws_region
        "awslogs-stream-prefix" = "web"
      }
    }
  }])
}

resource "aws_ecs_task_definition" "realtime" {
  family                   = "${local.name}-realtime"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn
  container_definitions = jsonencode([{
    name         = "realtime"
    image        = "${aws_ecr_repository.worker.repository_url}:latest"
    command      = ["./node_modules/.bin/tsx", "src/realtime/server/main.ts"]
    essential    = true
    portMappings = [{ containerPort = 4001, protocol = "tcp" }]
    environment  = local.common_env
    secrets      = local.secret_mappings
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.svc["realtime"].name
        "awslogs-region"        = var.aws_region
        "awslogs-stream-prefix" = "realtime"
      }
    }
  }])
}

resource "aws_ecs_task_definition" "workers" {
  family                   = "${local.name}-workers"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn
  container_definitions = jsonencode([{
    name        = "workers"
    image       = "${aws_ecr_repository.worker.repository_url}:latest"
    command     = ["./node_modules/.bin/tsx", "src/jobs/workers/main.ts"]
    essential   = true
    environment = local.common_env
    secrets     = local.secret_mappings
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.svc["workers"].name
        "awslogs-region"        = var.aws_region
        "awslogs-stream-prefix" = "workers"
      }
    }
  }])
}

resource "aws_ecs_service" "web" {
  name            = "krikbuzz-web"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.web.arn
  desired_count   = 1
  launch_type     = "FARGATE"
  network_configuration {
    subnets          = aws_subnet.public[*].id
    security_groups  = [aws_security_group.web.id]
    assign_public_ip = true
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.web.arn
    container_name   = "web"
    container_port   = 3000
  }
}

resource "aws_ecs_service" "realtime" {
  name            = "krikbuzz-realtime"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.realtime.arn
  desired_count   = 1
  launch_type     = "FARGATE"
  network_configuration {
    subnets          = aws_subnet.public[*].id
    security_groups  = [aws_security_group.realtime.id]
    assign_public_ip = true
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.realtime.arn
    container_name   = "realtime"
    container_port   = 4001
  }
}

resource "aws_ecs_service" "workers" {
  name            = "krikbuzz-workers"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.workers.arn
  desired_count   = 1
  launch_type     = "FARGATE"
  network_configuration {
    subnets          = aws_subnet.public[*].id
    security_groups  = [aws_security_group.workers.id]
    assign_public_ip = true
  }
  deployment_minimum_healthy_percent = 0
  deployment_maximum_percent         = 100
}
