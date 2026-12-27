# Production Rollback Procedure

1. **Application rollback (ECS):** Re-deploy the previous immutable ECR commit SHA tag:
   ```bash
   aws ecs update-service --cluster krikbuzz-live-prod --service krikbuzz-web --force-new-deployment --region eu-central-1
   ```
   (Update task definition to previous revision ARN via AWS Console or CLI.)
2. **Redis emergency kill switch:** Set `REDIS_ENABLED=false` in task env and redeploy — PostgreSQL handles all authoritative reads, outbox, and Demo Mode controls cleanly.
3. **Demo simulator emergency stop:** Use Admin UI **Stop Demo** or `POST /api/admin/demo-session/stop`. Never truncate `demo_sessions`, `match_cycles`, or `deliveries`.
4. **Database safety:** Migrations `0002`–`0008` are strictly additive. Prefer forward fixes or restore from Supabase PITR backup rather than destructive drops.
