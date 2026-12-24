import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { consume } from '@/lib/rate-limiter';
import { logger } from '@/lib/logger';
import { AuthError, requireAdminUser } from '@/server/auth/jwt';
import {
  SimulatorControlError,
  controlMatchSimulation,
  simulateActionSchema,
} from '@/server/services/simulator-control-service';

/**
 * Mandatory PRD §22.2 endpoint:
 * POST /api/matches/:id/simulate (admin only)
 * Controls demo simulator desired state, increments ownership_generation fencing token,
 * records audit log, and enqueues idempotent simulator_tick work item.
 */
export async function POST(
  request: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const admin = await requireAdminUser(request);

    const rateLimitResult = await consume('simulate', admin.userId);
    if (rateLimitResult.isLimited) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMIT_EXCEEDED',
            message: 'Too many simulator control requests',
            details: [],
          },
        },
        {
          status: 429,
          headers: { 'Retry-After': String(rateLimitResult.retryAfter) },
        }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid JSON request body',
            details: [],
          },
        },
        { status: 400 }
      );
    }

    const validated = simulateActionSchema.safeParse(body);
    if (!validated.success) {
      return NextResponse.json(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid simulator action',
            details: validated.error.issues.map(i => ({
              field: i.path.join('.'),
              reason: i.message,
            })),
          },
        },
        { status: 400 }
      );
    }

    const result = await controlMatchSimulation({
      matchIdentifier: context.params.id,
      action: validated.data.action,
      adminUserId: admin.userId,
      intervalMs: validated.data.intervalMs,
      seed: validated.data.seed,
    });

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message, details: [] } },
        { status: error.status }
      );
    }
    if (error instanceof SimulatorControlError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message, details: [] } },
        { status: error.status }
      );
    }

    logger.error(
      { error: error instanceof Error ? error.message : 'unknown' },
      'Simulator control handler failed'
    );
    return NextResponse.json(
      {
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Internal server error',
          details: [],
        },
      },
      { status: 500 }
    );
  }
}

