# AWS Infrastructure & EC2/S3 Deployment Guide

**Architecture status:** Target Stage 1 (MVP) hybrid deployment — **NOT yet provisioned or load-tested.**

## 1. Stage 1 Topology (Hackathon / MVP)

```mermaid
flowchart TB
  FANS["Web / Mobile Fans"] --> NEXT["Next.js Web / API Runtime"]
  NEXT --> SUPA[("Supabase PostgreSQL\n(Authoritative Store)")]
  FANS <-- "wss://<host>/ws" --> EC2_WS["EC2 Docker: WebSocket Service"]
  EC2_OUT["EC2 Docker: Outbox Worker"] --> SUPA
  EC2_OUT --> EC2_WS
  EC2_SIM["EC2 Docker: Demo Simulator"] --> SUPA
  EC2_AI["EC2 Docker: AI Worker"] --> SUPA
  EC2_OUT --> S3[("Amazon S3 (Private)")]
  EC2_WS --> CW["AWS CloudWatch Logs & Alarms"]
```

- **Next.js** remains the web frontend, REST API backend, and authentication layer.
- **Supabase PostgreSQL** remains the sole authoritative database (no AWS RDS).
- **One AWS EC2 instance** (Docker Compose) hosts the long-lived processes: WebSocket server, demo simulator, outbox publisher, and async AI/settlement workers. **Limitation:** Single EC2 is a single point of failure (SPOF), suitable for MVP/demo only.
- **EC2 region selection:** Choose the AWS region matching your Supabase project region to minimize per-delivery DB RTT.

## 2. EC2 Security & IAM Checklist
- Attach an **IAM Instance Role** granting least-privilege access strictly to the private S3 bucket (`s3:PutObject`, `s3:GetObject`, `s3:ListBucket`) and CloudWatch Logs. **Zero static AWS keys in Docker images or `.env`.**
- Restrict Security Group inbound ports to `443` (HTTPS/WSS via reverse proxy) and `22` restricted to authorized IPs (or prefer **AWS Systems Manager Session Manager** with port 22 closed).
- Do not expose PostgreSQL or internal container ports publicly.
- Keep `DATABASE_URL`, `DIRECT_DATABASE_URL`, `JWT_SECRET`, and AI keys strictly server-side.

## 3. S3 Object Storage Structure
```text
<private-bucket>/
  assets/teams/         # Team logos (if not served elsewhere)
  assets/players/       # Player portraits
  exports/scorecards/   # Downloadable generated scorecards
  backups/db-exports/   # Encrypted logical PostgreSQL backup exports
```
- **Block all public access = ON**; enable **SSE-S3 or SSE-KMS** encryption; serve private downloads via short-lived presigned URLs only.
- Never store live deliveries, scores, predictions, chat messages, or canonical `match_events` in S3.

## 4. CloudWatch Observability & Cost Controls
- Publish structured JSON logs (`LOG_FORMAT=json`) with `matchId`, `cycleId`, `sequence`, `operationId` (redacting secrets/tokens/passwords).
- Monitor EC2 CPU, network, disk, memory (via CloudWatch Agent), active WS connections, outbox pending count/oldest age, dead-letter count, and worker heartbeats.
- Monitor PostgreSQL query latency, lock waits, connection utilization, and deadlocks directly in **Supabase** (CloudWatch does not inspect Supabase internals).
- Verify AWS credit balance, expiration, eligible services, and configure **AWS Budget alerts** (alerts are not hard spend caps).

## 5. Future Scaling Path (Deferred Until Measured)
- **Stage 2:** Application Load Balancer (WebSocket support) + EC2 Auto Scaling Group + shared Redis Pub/Sub (keeping PostgreSQL authoritative for replay & gap recovery).
- **Stage 3 (towards 100k concurrent fans — unmeasured target):** Multi-AZ ASG, ALB, Redis Pub/Sub, CloudFront for static assets, pooled DB upgrades/read replicas as bottlenecks dictate. At 1 ball/3s, 100k fans = `~33,333` client deliveries/sec of fan-out (NOT 100k DB writes or DB connections). Never claim 100k capacity without progressive load tests (`200 → 1k → 5k → 10k → 25k → 50k → 100k`).
