# AWS Infrastructure Setup (`infra/terraform/`)

1. Install AWS CLI v2 and Terraform `>= 1.6.0` locally.
2. Authenticate via AWS IAM SSO / least-privilege deployer profile (`eu-central-1`).
3. Create a Terraform variables file **outside Git** (e.g., `prod.tfvars`):
   ```hcl
   aws_region          = "eu-central-1"
   app_url             = "https://YOUR_DOMAIN"
   ws_url              = "wss://YOUR_DOMAIN/ws"
   acm_certificate_arn = "arn:aws:acm:eu-central-1:ACCOUNT:certificate/ID"
   use_nat_gateway     = false # Set true if private subnets + NAT ($37/mo) approved
   monthly_budget_usd  = 60
   budget_alert_email  = "ops@yourdomain.com"
   ```
4. Review plan (**do not apply without budget approval**):
   ```bash
   cd infra/terraform
   terraform init
   terraform plan -var-file=prod.tfvars
   ```
5. After approval:
   - Run `terraform apply -var-file=prod.tfvars`.
   - Populate `krikbuzz-live/production/secrets` JSON in AWS Secrets Manager (`DATABASE_URL`, `DIRECT_DATABASE_URL`, `JWT_SECRET`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `GNANI_API_KEY_PRIMARY`).
   - Create GitHub repository OIDC IAM role (`AWS_DEPLOY_ROLE_ARN` secret in GitHub Environment `production`) and variables `PROD_APP_URL` / `PROD_WS_URL`.
   - Point DNS CNAME/ALIAS to `terraform output -raw alb_dns_name` after domain approval.
