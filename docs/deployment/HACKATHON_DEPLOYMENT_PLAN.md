# Krikbuzz Live — Simplified Hackathon AWS Deployment Plan

**Date:** 2026-12-27  
**Status:** Preparation & read-only audits complete. **ZERO AWS resources created, ZERO production Supabase writes, ZERO DNS changes.** Waiting for owner approval.

## 1. Final Simplified Architecture

- **1 Region:** `eu-central-1` (Frankfurt)
- **1 VPC:** 2 public subnets, IGW, **NO NAT Gateway** (~$37/mo saved; ALB-only ingress SGs, zero ingress on `workers`)
- **1 ALB:** `/*` → `web:3000`, `/ws` & `/ws/*` → `realtime:4001` (`idle_timeout=120s`, TLS 1.3 via ACM when domain supplied)
- **1 ECS Cluster** (`krikbuzz-live-cluster`) with **3 Fargate services** (`desired_count = 1` each):
  - `krikbuzz-web` (`0.5 vCPU / 1 GB`, `node server.js`, port `3000`)
  - `krikbuzz-realtime` (`0.25 vCPU / 0.5 GB`, `pnpm start:realtime`, port `4001`)
  - `krikbuzz-workers` (`0.25 vCPU / 0.5 GB`, `pnpm start:simulator` — runs Simulator + Commentary + Analyst together)
- **2 ECR repos:** `krikbuzz-live-web`, `krikbuzz-live-worker` (lifecycle keeps last 5 images)
- **1 Secrets Manager JSON secret:** `krikbuzz-live/production/secrets`
- **3 CloudWatch log groups:** 7-day retention (`/ecs/krikbuzz-live/{web,realtime,workers}`)
- **External services unchanged:** Supabase PostgreSQL (`eu-central-1`), Upstash Redis, Gnani AI, S3 bucket `krikbuzz` (`ap-southeast-2`).

## 2. Existing Resources to Reuse

- **Supabase PostgreSQL:** `aws-0-eu-central-1.pooler.supabase.com:6543/postgres` (re-verified read-only: `30` tables, `0` matches, migrations `0000`–`0001` applied, **`0002`–`0008` unapplied**).
- **Upstash Redis:** `https://true-bengal-263668.upstash.io` (live `8/8` verified in `krikbuzz:development`; use separate `krikbuzz-live-prod` DB or `krikbuzz:production` namespace for prod).
- **S3 bucket:** `krikbuzz` (confirmed via `x-amz-bucket-region: ap-southeast-2` — untouched!).
- **Gnani AI:** Existing server-side primary API key.

## 3. Resources to Create (Only After Approval)

1 VPC + IGW + 2 public subnets + route table, 4 security groups, 1 ALB + 2 target groups + listener(s), 2 ECR repos, 1 Secrets Manager secret shell, 3 CloudWatch log groups, 2 IAM roles (`exec`, `task`), 1 ECS cluster + 3 task definitions + 3 services.

## 4. Resources Removed from Previous Terraform Plan

- `use_nat_gateway` conditional private subnets, `aws_eip`, `aws_nat_gateway`, private route tables
- `containerInsights = "enabled"` (saves extra CloudWatch custom-metric cost)
- `aws_cloudwatch_metric_alarm` resources (defer until post-hackathon)
- `aws_budgets_budget` resource (configure manually in AWS Billing console for 1-click alert)
- Extra environment/CPU/memory variables and multi-tier toggles (`main.tf` simplified cleanly)
- Reduced ECR retention (`10` → `5` images) and CloudWatch retention (`14` → `7` days)

## 5. Region Recommendation (With Evidence)

- **Recommend: `eu-central-1` (Frankfurt).**
- **Evidence:** Supabase PostgreSQL (every delivery, scorecard, auth, prediction, AI read/write) is in **`eu-central-1`**. Putting ECS in `ap-southeast-2` (Sydney) solely to match the S3 backup/assets bucket (`krikbuzz`) would add ~**160–220 ms RTT per DB query** (0.8–1.1s penalty per multi-query flow). S3 stays untouched in `ap-southeast-2` via `AWS_REGION=ap-southeast-2` env var.

## 6. Estimated Monthly Cost (USD & INR, ~₹85/USD, Always-On On-Demand)

| Resource | Monthly USD | Monthly INR (approx.) |
| --- | ---: | ---: |
| ECS Fargate `web` (0.5 vCPU / 1 GB, 1 task) | ~$21.00 | ~₹1,785 |
| ECS Fargate `realtime` (0.25 vCPU / 0.5 GB, 1 task) | ~$10.50 | ~₹893 |
| ECS Fargate `workers` (0.25 vCPU / 0.5 GB, 1 task) | ~$10.50 | ~₹893 |
| Application Load Balancer (fixed + low LCU) | ~$18.50 | ~₹1,573 |
| Public IPv4 (3 ECS tasks @ $0.005/hr) | ~$10.95 | ~₹931 |
| ECR (2 repos, < 3 GB) | ~$0.30 | ~₹26 |
| CloudWatch Logs (7-day retention) | ~$1.00 | ~₹85 |
| Secrets Manager (1 JSON secret) | ~$0.40 | ~₹34 |
| Data transfer (hackathon demo traffic) | ~$1.00 | ~₹85 |
| ACM TLS cert / NAT Gateway | **$0.00** | **₹0** |
| **Estimated Total** | **~$74.15 / mo** | **~₹6,303 / mo** |

*(For a 48–72 hour hackathon run, tearing down via `terraform destroy` keeps total AWS spend around **~$5–$8 / ~₹425–₹680**.)*

## 7. Existing AWS IAM Observation

- `STS GetCallerIdentity`: **`200`** (credentials in `.env` are valid).
- `elasticloadbalancing:DescribeLoadBalancers`: **`403`** (existing IAM user appears scoped/restricted — do **not** attach admin policies to an S3 key; create a dedicated GitHub OIDC deployer role or temporary IAM SSO session).
- `krikbuzz` S3 bucket: confirmed in **`ap-southeast-2`**.

## 8. Database Migration Plan (Requires Explicit Approval)

- Re-verified read-only: **only `0000` and `0001` applied**, **`0002`–`0008` unapplied**, `matches` has **`0` rows**, `hasIsDemo=false`, `hasDemoSessions=false`, `hasVoice=false`.
- All 7 pending migrations (`0002`–`0008`) are **strictly additive** (zero drops/truncates). Apply once via `pnpm db:migrate` against `DIRECT_DATABASE_URL` (port `5432`) **only after explicit owner approval**.

## 9. Ordered Deployment Steps (After Approval)

1. Install AWS CLI + Terraform (`>=1.6`), authenticate deployer IAM role.
2. Review & apply `infra/terraform` in `eu-central-1` (`terraform plan` → `terraform apply`).
3. Populate `krikbuzz-live/production/secrets` in AWS Secrets Manager.
4. Build & push `krikbuzz-live-web` and `krikbuzz-live-worker` to ECR (via GitHub Actions OIDC or one-off authenticated push).
5. Approve & execute `pnpm db:migrate` (`0002`–`0008`) against Supabase direct port `5432`.
6. Deploy ECS services (`web`, `realtime`, `workers`) & wait for healthy `/api/health` + `/health`.
7. Request ACM cert & update Route 53/DNS if using custom domain (updates `APP_URL`, `NEXT_PUBLIC_WS_URL`).
8. Run live production smoke tests (login, demo start/stop, live WS, Upstash `/api/ready`, Ask/Commentary).

## 10. Rollback

- **App:** Repoint ECS service to previous ECR image tag / task definition revision.
- **Redis kill switch:** Set `REDIS_ENABLED=false` (PG remains authoritative).
- **Demo stop:** Click **Stop Demo** in Admin UI.
- **Full teardown after hackathon:** `terraform destroy` (leaves Supabase, Upstash, Gnani, and S3 `krikbuzz` untouched).
