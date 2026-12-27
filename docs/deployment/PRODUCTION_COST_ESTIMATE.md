# Krikbuzz Live — AWS Cost Estimate (`eu-central-1`, Frankfurt)

> **Approval Gate:** No billable AWS resources have been created. Approve one tier below before running `terraform apply`. Prices are approximate US$/month on-demand estimates (`eu-central-1`, 730 hours/month) excluding Supabase/Upstash/Gnani external plans.

| AWS Service | Minimal Production (`use_nat_gateway=false`, 1 task each) | Moderate (`use_nat_gateway=true`, 2 web / 2 rt / 1 worker) | Higher Traffic (4 web / 3 rt / 1 worker + NAT) |
| --- | ---: | ---: | ---: |
| **ECS Fargate — Web** (0.5 vCPU / 1 GB) | ~$21 | ~$42 (×2) | ~$84 (×4) |
| **ECS Fargate — Realtime** (0.25 vCPU / 0.5 GB) | ~$11 | ~$22 (×2) | ~$33 (×3) |
| **ECS Fargate — Workers** (0.25 vCPU / 0.5 GB) | ~$11 | ~$11 (×1) | ~$11 (×1) |
| **Application Load Balancer** (fixed + LCUs) | ~$19 | ~$24 | ~$35 |
| **Public IPv4 Addresses** ($0.005/hr each) | ~$11 (3 tasks) | ~$3.65 (NAT EIP) | ~$3.65 (NAT EIP) |
| **NAT Gateway** (fixed + data) | **$0** (public subnet + strict SG) | ~$37 | ~$48 |
| **ECR Storage** (< 5 GB) | ~$0.50 | ~$1.00 | ~$1.50 |
| **CloudWatch Logs & Alarms** (14d retention) | ~$2.00 | ~$5.00 | ~$12.00 |
| **Secrets Manager** (1 JSON secret) | ~$0.40 | ~$0.40 | ~$0.40 |
| **Route 53 Hosted Zone** (optional) | $0–$0.50 | $0.50 | $0.50 |
| **ACM TLS Certificate** | **$0** | **$0** | **$0** |
| **Estimated Monthly Total** | **~$76 / month** | **~$147 / month** | **~$229 / month** |

## Cost Controls Included in Terraform

- **ECR lifecycle policy:** retains only the last `10` images per repo.
- **CloudWatch log retention:** capped at `14` days.
- **AWS Budgets alert:** notifies at `80%` of `var.monthly_budget_usd` (default `$60`).
- **Gnani protection:** Demo Mode OFF blocks automated demo AI calls; distributed concurrency permits cap LLM/STT/TTS spend.
