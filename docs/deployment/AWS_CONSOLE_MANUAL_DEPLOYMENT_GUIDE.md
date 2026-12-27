# Krikbuzz Live — Manual AWS Console Deployment Guide (ECS Fargate)

**Region:** **`eu-central-1` (Frankfurt)** — co-located with your Supabase PostgreSQL (`aws-0-eu-central-1.pooler.supabase.com`).  
**Existing resources kept unchanged:** Supabase (`eu-central-1`), Upstash Redis, Gnani AI, and S3 bucket `krikbuzz` (`ap-southeast-2`).

> **Important DB Note:** Read-only audit confirmed Supabase currently has only migrations **`0000` and `0001`** applied (`0` matches). Before expecting Demo Mode, Voice, or Analyst features in prod, manually approve & run `pnpm db:migrate` against `DIRECT_DATABASE_URL` (port **`5432`**). Note: add RLS/`REVOKE` on `commentary_batch_cursors` (`0003`) and `commentary_lifecycle_cursor` (`0005`) after migrating.

---

## Step 1 — Push Docker Images to Amazon ECR

In **AWS Console → ECR → Private repositories → Create repository** (in **`eu-central-1`**), create **2 repositories** (leave Scan on push enabled):
1. `krikbuzz-live-web` (Web + API routes)
2. `krikbuzz-live-worker` (shared image for **both** Realtime WS and Simulator+AI Workers)

Replace `<ACCOUNT_ID>` and `<APP_URL>` / `<WS_URL>` with your real values (if you don't have a domain yet, temporarily build with the ALB DNS name from Step 5 using `http://` / `ws://` for testing — switch to `https://` / `wss://` once you attach an ACM cert):

```bash
export AWS_REGION=eu-central-1
export ACCOUNT_ID=<YOUR_AWS_ACCOUNT_ID>
export ECR_REGISTRY="${ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"

# 1. Authenticate Docker to ECR
aws ecr get-login-password --region "$AWS_REGION" \
  | docker login --username AWS --password-stdin "$ECR_REGISTRY"

# 2. Build & push Web image
docker build \
  --build-arg NEXT_PUBLIC_APP_URL="https://<YOUR_DOMAIN>" \
  --build-arg NEXT_PUBLIC_API_URL="https://<YOUR_DOMAIN>" \
  --build-arg NEXT_PUBLIC_WS_URL="wss://<YOUR_DOMAIN>/ws" \
  -t "${ECR_REGISTRY}/krikbuzz-live-web:latest" \
  -f Dockerfile .
docker push "${ECR_REGISTRY}/krikbuzz-live-web:latest"

# 3. Build & push shared Realtime + Worker image
docker build \
  -t "${ECR_REGISTRY}/krikbuzz-live-worker:latest" \
  -f Dockerfile.worker .
docker push "${ECR_REGISTRY}/krikbuzz-live-worker:latest"
```

---

## Step 2 — Create Production Secret in AWS Secrets Manager

Go to **AWS Console → Secrets Manager (`eu-central-1`) → Store a new secret**:
- Secret type: **Other type of secret** → **Plaintext**
- Secret name: **`krikbuzz-live/production/secrets`**
- Paste this JSON (replace placeholders with your real production values — **never commit them**):

```json
{
  "DATABASE_URL": "YOUR_SUPABASE_POOLER_URL_PORT_6543",
  "DIRECT_DATABASE_URL": "YOUR_SUPABASE_DIRECT_URL_PORT_5432",
  "JWT_SECRET": "GENERATE_WITH_openssl_rand_base64_32",
  "UPSTASH_REDIS_REST_URL": "https://YOUR_PROD_UPSTASH_DB.upstash.io",
  "UPSTASH_REDIS_REST_TOKEN": "YOUR_PROD_UPSTASH_RW_REST_TOKEN",
  "GNANI_API_KEY_PRIMARY": "YOUR_GNANI_API_KEY"
}
```

Copy the created **Secret ARN** (you need it for Step 3 & Step 6).

---

## Step 3 — Create IAM Roles (Minimum Permissions)

Go to **AWS Console → IAM → Roles → Create role** (Trusted entity: **AWS service → Elastic Container Service → Elastic Container Service Task**):

1. **`krikbuzz-live-exec-role`** (Task Execution Role):
   - Attach managed policy: **`AmazonECSTaskExecutionRolePolicy`**
   - Add inline policy `ReadKrikbuzzSecrets`:
     ```json
     {
       "Version": "2012-10-17",
       "Statement": [
         {
           "Effect": "Allow",
           "Action": ["secretsmanager:GetSecretValue"],
           "Resource": ["<YOUR_SECRET_ARN>"]
         }
       ]
     }
     ```
2. **`krikbuzz-live-task-role`** (Task Role):
   - No extra policies required unless your app directly reads/writes S3 bucket `krikbuzz` (`arn:aws:s3:::krikbuzz/backups/*`, `arn:aws:s3:::krikbuzz/assets/*`).

---

## Step 4 — VPC & Security Groups (`eu-central-1`)

Use your **default VPC** (with at least 2 public subnets — saves NAT Gateway cost of ~\$37/mo!).

Go to **EC2 → Security Groups → Create security group** (4 SGs, all in the same VPC):

| Security Group Name | Inbound Rules | Outbound Rules |
| --- | --- | --- |
| `krikbuzz-alb-sg` | TCP `80` from `0.0.0.0/0`, TCP `443` from `0.0.0.0/0` | All traffic (`0.0.0.0/0`) |
| `krikbuzz-web-sg` | TCP `3000` from **`krikbuzz-alb-sg`** only | All traffic (`0.0.0.0/0`) |
| `krikbuzz-realtime-sg` | TCP `4001` from **`krikbuzz-alb-sg`** only | All traffic (`0.0.0.0/0`) |
| `krikbuzz-workers-sg` | **None (zero inbound rules)** | All traffic (`0.0.0.0/0`) |

---

## Step 5 — Target Groups, ALB & WebSocket Routing

1. **EC2 → Target Groups → Create target group** (create 2, both Target type = **IP addresses**, same VPC):
   - **`krikbuzz-web-tg`**: Protocol `HTTP`, Port `3000`, Health check path **`/api/health`**, Matcher `200`.
   - **`krikbuzz-rt-tg`**: Protocol `HTTP`, Port `4001`, Health check path **`/health`**, Matcher `200`.
2. **EC2 → Load Balancers → Create Application Load Balancer**:
   - Name: `krikbuzz-live-alb`, Scheme: **Internet-facing**, IPv4.
   - Subnets: select **2 public subnets**.
   - Security group: **`krikbuzz-alb-sg`**.
   - After creation → **Attributes → Edit → Connection idle timeout**: change `60` → **`120` seconds** (keeps persistent WebSockets alive!).
3. **Listeners & WebSocket Routing (`HTTPS:443` once you have an ACM cert; `HTTP:80` redirects to `443`)**:
   - **Default rule** on `443`: Forward to **`krikbuzz-web-tg`** (serves Next.js pages & `/api/*`).
   - **Add rule (Priority `10`)** on `443`:
     - Condition: **Path pattern** is **`/ws`** OR **`/ws/*`**
     - Action: Forward to **`krikbuzz-rt-tg`**
   - *How WebSocket routing works:* ALB natively passes HTTP `Upgrade: websocket` and `Connection: Upgrade` headers through to `krikbuzz-rt-tg:4001`. No extra plugin or nginx needed!

---

## Step 6 — Exact ECS Task Definitions (3 Services)

First create an ECS Cluster: **ECS → Clusters → Create cluster** → Name: **`krikbuzz-live-cluster`**, Infrastructure: **AWS Fargate**.

Use these exact **shared Environment Variables** in all 3 task definitions (zero secrets here!):

| Name | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `APP_URL` | `https://<YOUR_DOMAIN>` |
| `NEXT_PUBLIC_APP_URL` | `https://<YOUR_DOMAIN>` |
| `NEXT_PUBLIC_API_URL` | `https://<YOUR_DOMAIN>` |
| `NEXT_PUBLIC_WS_URL` | `wss://<YOUR_DOMAIN>/ws` |
| `DB_SSL_MODE` | `verify-full` |
| `DB_SSL_CA_PATH` | `certs/prod-ca-2021.crt` |
| `DB_POOL_MAX` | `5` |
| `REDIS_ENABLED` | `true` |
| `REDIS_KEY_NAMESPACE` | `krikbuzz:production` |
| `AI_CONCURRENCY_LLM` | `4` |
| `AI_CONCURRENCY_STT` | `2` |
| `AI_CONCURRENCY_TTS` | `2` |
| `REALTIME_PORT` | `4001` |
| `REALTIME_PATH` | `/ws` |
| `GNANI_BASE_URL` | `https://api.vachana.ai/v1` |
| `GNANI_MODEL` | `evon-v3.5` |
| `AWS_REGION` | `ap-southeast-2` |
| `AWS_S3_BUCKET` | `krikbuzz` |
| `AWS_S3_BACKUP_PREFIX` | `backups/` |
| `AWS_S3_ASSETS_PREFIX` | `assets/` |
| `LOG_LEVEL` | `info` |
| `LOG_FORMAT` | `json` |

Use these exact **Secrets Manager mappings** (ValueType = `SecretsManager`) in all 3 task definitions:
- `DATABASE_URL` → `<SECRET_ARN>:DATABASE_URL::`
- `DIRECT_DATABASE_URL` → `<SECRET_ARN>:DIRECT_DATABASE_URL::`
- `JWT_SECRET` → `<SECRET_ARN>:JWT_SECRET::`
- `UPSTASH_REDIS_REST_URL` → `<SECRET_ARN>:UPSTASH_REDIS_REST_URL::`
- `UPSTASH_REDIS_REST_TOKEN` → `<SECRET_ARN>:UPSTASH_REDIS_REST_TOKEN::`
- `GNANI_API_KEY_PRIMARY` → `<SECRET_ARN>:GNANI_API_KEY_PRIMARY::`

Now create **3 Task Definitions** (Launch type: **Fargate**, OS/Arch: **Linux/X86_64**, Execution role: `krikbuzz-live-exec-role`, Task role: `krikbuzz-live-task-role`, Log driver: `awslogs` / auto-create log group):

| Field | Service 1: `krikbuzz-web` | Service 2: `krikbuzz-realtime` | Service 3: `krikbuzz-workers` |
| --- | --- | --- | --- |
| **CPU / Memory** | `0.5 vCPU` / `1 GB` | `0.25 vCPU` / `0.5 GB` | `0.25 vCPU` / `0.5 GB` |
| **Image** | `.../krikbuzz-live-web:latest` | `.../krikbuzz-live-worker:latest` | `.../krikbuzz-live-worker:latest` |
| **Container Port** | `3000` (TCP) | `4001` (TCP) | *None* |
| **Command override** | *(default: `node server.js`)* | `./node_modules/.bin/tsx,src/realtime/server/main.ts` | `./node_modules/.bin/tsx,src/jobs/workers/main.ts` |
| **Health check** | Image built-in (`/api/health`) | ALB target group (`/health`) | ECS process monitor |
| **Log group** | `/ecs/krikbuzz-live/web` | `/ecs/krikbuzz-live/realtime` | `/ecs/krikbuzz-live/workers` |

---

## Step 7 — Launch the 3 ECS Services

Inside **`krikbuzz-live-cluster` → Services → Create** (all Fargate, **2 public subnets**, **Auto-assign public IP = ENABLED**):

1. **`krikbuzz-web`**: Desired tasks = **`1`**, SG = `krikbuzz-web-sg`, Load balancer = `krikbuzz-live-alb` → Target group `krikbuzz-web-tg` (port `3000`).
2. **`krikbuzz-realtime`**: Desired tasks = **`1`**, SG = `krikbuzz-realtime-sg`, Load balancer = `krikbuzz-live-alb` → Target group `krikbuzz-rt-tg` (port `4001`).
3. **`krikbuzz-workers`**: Desired tasks = **`1`**, SG = `krikbuzz-workers-sg`, Load balancer = **None**. Under Deployment configuration, set **Min healthy % = `0`**, **Max % = `100`** (prevents two worker tasks overlapping during deploys).

---

## Step 8 — Smoke Test After Deployment

1. `curl https://<YOUR_DOMAIN>/api/health` → `{"status":"ok"}`
2. `curl https://<YOUR_DOMAIN>/api/ready` → `database.status === "ok"` and `redis.status === "ok"` (`namespace: "krikbuzz:production"`)
3. Open `https://<YOUR_DOMAIN>/matches` → sign in as admin → start Demo Mode → confirm `DEMO LIVE`, live WS ticks, Commentary, Analyst, Ask Match, and Upstash Console activity!

## Step 9 — Cleanup After Hackathon (Stops All AWS Billing)

Delete the 3 ECS Services → delete ALB → delete Target Groups → delete Cluster → delete ECR images/repos. Supabase, Upstash, Gnani, and S3 bucket `krikbuzz` remain completely untouched!
