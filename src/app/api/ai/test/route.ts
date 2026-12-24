import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { consume } from '@/lib/rate-limiter';
import { logger } from '@/lib/logger';
import { AuthError, requireAdminUser } from '@/server/auth/jwt';
import { getRequestId, jsonError, readJsonBody, verifyCsrfOrigin } from '@/server/http/response';
import { generateGnaniCompletion } from '@/ai/gnani/client';
import { GnaniError } from '@/ai/gnani/types';

export const dynamic = 'force-dynamic';

const aiTestRequestSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(1, 'Prompt is required')
    .max(2000, 'Prompt must be 2000 characters or fewer'),
  systemPrompt: z.string().trim().max(1000).optional(),
  maxTokens: z.number().int().min(16).max(2048).optional(),
  temperature: z.number().min(0).max(1.5).optional(),
});

/**
 * Admin-only Gnani Evon smoke-test endpoint.
 * Browser calls this route only; credentials stay strictly server-side.
 */
export async function POST(request: NextRequest) {
  const requestId = getRequestId(request);

  if (!verifyCsrfOrigin(request)) {
    return jsonError(403, 'CSRF_ORIGIN_MISMATCH', 'Cross-origin request rejected');
  }

  try {
    const admin = await requireAdminUser(request);

    const rateLimitResult = await consume('ai_test', admin.userId);
    if (rateLimitResult.isLimited) {
      return jsonError(
        429,
        'RATE_LIMIT_EXCEEDED',
        'Too many AI test requests. Please wait briefly before retrying.',
        [],
        { 'Retry-After': String(rateLimitResult.retryAfter) }
      );
    }

    const bodyResult = await readJsonBody(request);
    if (!bodyResult.ok) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid JSON request body');
    }

    const validated = aiTestRequestSchema.safeParse(bodyResult.data);
    if (!validated.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'Invalid AI test request payload',
        validated.error.issues.map(issue => ({
          field: issue.path.join('.'),
          reason: issue.message,
        }))
      );
    }

    const result = await generateGnaniCompletion({
      prompt: validated.data.prompt,
      systemPrompt: validated.data.systemPrompt,
      maxTokens: validated.data.maxTokens,
      temperature: validated.data.temperature,
      requestId,
    });

    return NextResponse.json(
      {
        text: result.text,
        diagnostics: result.diagnostics,
      },
      {
        status: 200,
        headers: { 'x-request-id': requestId },
      }
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return jsonError(error.status, error.code, error.message);
    }

    if (error instanceof GnaniError) {
      return NextResponse.json(
        {
          error: {
            code: error.code,
            message: error.message,
            details: [],
          },
          diagnostics: {
            provider: 'gnani',
            baseUrl: error.diagnostics.baseUrl ?? null,
            model: error.diagnostics.model ?? null,
            accountLabel: error.diagnostics.accountLabel ?? 'primary',
            failoverEnabled: error.diagnostics.failoverEnabled ?? true,
            fallbackConfigured: error.diagnostics.fallbackConfigured ?? false,
            attempts: error.diagnostics.attempts ?? 0,
            httpStatus: error.diagnostics.httpStatus ?? null,
            latencyMs: error.diagnostics.latencyMs ?? 0,
            usage: error.diagnostics.usage ?? null,
            providerRequestId: error.diagnostics.providerRequestId ?? null,
          },
        },
        {
          status: error.status,
          headers: { 'x-request-id': requestId },
        }
      );
    }

    logger.error(
      {
        requestId,
        error: error instanceof Error ? error.message : 'unknown',
      },
      'AI test route failed unexpectedly'
    );
    return jsonError(500, 'INTERNAL_ERROR', 'Unable to process AI test request');
  }
}
