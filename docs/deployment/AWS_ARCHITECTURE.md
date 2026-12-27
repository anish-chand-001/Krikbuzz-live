# Krikbuzz Live — AWS Architecture (`eu-central-1`)

## Service Topology

```text
Internet Users (HTTPS / WSS)
        │
        ▼
Application Load Balancer (Public Subnets, TLS 1.3 via ACM, idle_timeout=120s)
  ├── /*         ──► ECS Service: krikbuzz-web      (Fargate 0.5 vCPU / 1 GB, port 3000)
  └── /ws, /ws/* ──► ECS Service: krikbuzz-realtime (Fargate 0.25 vCPU / 0.5 GB, port 4001)

Internal Background Coordinator (zero inbound ports):
                     ECS Service: krikbuzz-workers  (Fargate 0.25 vCPU / 0.5 GB, desired_count=1)
                       ├── SimulatorWorker
                       ├── AiCommentaryWorker
                       └── AiAnalystWorker

External Managed Services (eu-central-1):
  ├── Supabase PostgreSQL (Authoritative Source of Truth, verify-full TLS)
  ├── Upstash Redis REST  (krikbuzz:production:* namespace, cache/ratelimit/streams/presence/permits)
  └── Gnani AI API        (Evon v3.5 LLM, Prisma v3.0 STT, Timbre v3.0 TTS)
```

## Key Design Decisions

- **Single IaC tool:** Terraform (`infra/terraform/`).
- **Co-located region (`eu-central-1`):** Matches existing Supabase Frankfurt pooler (`aws-0-eu-central-1.pooler.supabase.com`).
- **Two container images:** `krikbuzz-live-web` (Next.js standalone) and `krikbuzz-live-worker` (shared image for `realtime` and `workers` via ECS command override).
- **Zero NAT Gateway by default (`use_nat_gateway = false`):** Saves ~$35/mo while keeping ingress locked strictly to the ALB Security Group (and zero ingress on `workers`). Toggle `use_nat_gateway = true` when upgrading to private-subnet strict isolation.
- **Zero static AWS keys in GitHub:** CI/CD uses GitHub Actions OIDC federation (`id-token: write`).
