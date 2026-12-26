import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { consume } from '@/lib/rate-limiter';
import { logger } from '@/lib/logger';
import { AuthError, requireAuthenticatedUser } from '@/server/auth/jwt';
import { jsonError, readJsonBody, verifyCsrfOrigin } from '@/server/http/response';
import { AiExecutionError } from '@/ai/core/ai.errors';
import { CricketIntelligenceError } from '@/ai/shared/intelligence/cricket-intelligence.service';
import { analystRequestSchema, analystTypeSchema } from '@/ai/agents/cricket-analyst/schemas/analyst.schema';
import {
  generateMatchAnalysis,
  getMatchAnalysisHistory,
} from '@/ai/agents/cricket-analyst/services/analyst.service';

/** Public, read-only persisted analysis & history (never triggers Gnani). */
export async function GET(request: NextRequest, context: { params: { id: string } }) {
  try {
    const ip =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      'unknown';
    const rl = await consume('ai_analysis_read', ip);
    if (rl.isLimited) {
      return jsonError(
        429,
        'RATE_LIMIT_EXCEEDED',
        'Too many analysis read requests. Please wait briefly.',
        [],
        { 'Retry-After': String(rl.retryAfter) }
      );
    }

    const rawType = request.nextUrl.searchParams.get('type');
    let parsedType: ReturnType<typeof analystTypeSchema.parse> | undefined;
    if (rawType) {
      const check = analystTypeSchema.safeParse(rawType);
      if (!check.success) {
        return jsonError(400, 'VALIDATION_ERROR', 'Invalid analysis type filter.');
      }
      parsedType = check.data;
    }
    const rawLimit = Number(request.nextUrl.searchParams.get('limit') ?? 15);
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 50) : 15;
    const rawInnings = request.nextUrl.searchParams.get('innings');
    const inningsNumber =
      rawInnings && /^[1-4]$/.test(rawInnings) ? Number(rawInnings) : undefined;

    const data = await getMatchAnalysisHistory(context.params.id, {
      type: parsedType,
      limit,
      inningsNumber,
    });
    return NextResponse.json(data, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof CricketIntelligenceError) {
      return jsonError(error.status, error.code, error.message);
    }
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Analyst GET failed');
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to retrieve match analysis');
  }
}

/** Authenticated on-demand AI Cricket Analyst generation (state-hash deduplicated). */
export async function POST(request: NextRequest, context: { params: { id: string } }) {
  try {
    if (!verifyCsrfOrigin(request)) {
      return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    }
    const user = await requireAuthenticatedUser(request);

    const rl = await consume('ai_analyst', user.userId);
    if (rl.isLimited) {
      return jsonError(
        429,
        'RATE_LIMIT_EXCEEDED',
        'Too many analysis requests. Please wait briefly.',
        [],
        { 'Retry-After': String(rl.retryAfter) }
      );
    }

    const body = await readJsonBody(request);
    if (!body.ok) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid JSON request body');
    }
    const validated = analystRequestSchema.safeParse(body.data ?? {});
    if (!validated.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'Invalid analysis request',
        validated.error.issues.map(i => ({ field: i.path.join('.'), reason: i.message }))
      );
    }

    const analysis = await generateMatchAnalysis({
      matchIdentifier: context.params.id,
      userId: user.userId,
      request: validated.data,
    });

    return NextResponse.json(analysis, {
      status: analysis.cached ? 200 : 201,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof AiExecutionError) {
      return jsonError(error.category === 'rate_limited' ? 429 : 409, 'CONFLICT', error.message);
    }
    if (error instanceof CricketIntelligenceError) {
      return jsonError(error.status, error.code, error.message);
    }
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Analyst POST failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Unable to generate match analysis');
  }
}
