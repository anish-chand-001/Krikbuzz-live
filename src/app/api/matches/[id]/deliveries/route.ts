import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { db } from '@/database';
import { logger } from '@/lib/logger';
import { AuthError, requireAdminUser } from '@/server/auth/jwt';
import { jsonError, readJsonBody, verifyCsrfOrigin } from '@/server/http/response';
import { DeliveryDomainError, recordDelivery } from '@/server/services/delivery-service';
import { resolveMatchByIdOrPublicId } from '@/server/services/match-management-service';

const recordDeliveryBodySchema = z
  .object({
    cycleId: z.string().uuid(),
    inningsId: z.string().uuid(),
    deliveryOrder: z.number().int().min(1),
    overNumber: z.number().int().min(1),
    deliveryNumber: z.number().int().min(1),
    legalBallInOver: z.number().int().min(0).max(6),
    batterId: z.string().uuid(),
    nonStrikerId: z.string().uuid(),
    bowlerId: z.string().uuid(),
    runsBatter: z.number().int().min(0).max(10),
    extras: z
      .object({
        wides: z.number().int().min(0).optional(),
        no_balls: z.number().int().min(0).max(1).optional(),
        byes: z.number().int().min(0).optional(),
        leg_byes: z.number().int().min(0).optional(),
        penalty_runs: z.number().int().min(0).optional(),
      })
      .strict()
      .default({}),
    isLegal: z.boolean(),
    isFreeHit: z.boolean().default(false),
    deliveryType: z.string().trim().max(40).optional(),
    idempotencyKey: z.string().trim().min(1).max(200),
    wicket: z
      .object({
        dismissedPlayerId: z.string().uuid(),
        dismissalType: z.enum([
          'bowled',
          'caught',
          'caught_fielder',
          'caught_keeper',
          'lbw',
          'stumped',
          'run_out',
          'hit_wicket',
          'obstructing_the_field',
          'timed_out',
          'retired_hurt',
          'retired_out',
        ]),
        fielderId: z.string().uuid().optional().nullable(),
        description: z.string().max(300).optional().nullable(),
      })
      .strict()
      .optional()
      .nullable(),
  })
  .strict();

export async function POST(request: NextRequest, context: { params: { id: string } }) {
  try {
    if (!verifyCsrfOrigin(request)) return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    await requireAdminUser(request);

    const match = await resolveMatchByIdOrPublicId(db, context.params.id);
    if (!match) return jsonError(404, 'NOT_FOUND', `Match ${context.params.id} not found`);

    const body = await readJsonBody(request);
    if (!body.ok) return jsonError(400, 'VALIDATION_ERROR', 'Invalid JSON request body');
    const validated = recordDeliveryBodySchema.safeParse(body.data);
    if (!validated.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'Validation failed',
        validated.error.issues.map(i => ({ field: i.path.join('.'), reason: i.message }))
      );
    }

    const result = await recordDelivery({
      matchId: match.id,
      ...validated.data,
    });
    return NextResponse.json(result, { status: result.deduplicated ? 200 : 201 });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof DeliveryDomainError) {
      const status =
        error.code === 'NOT_FOUND'
          ? 404
          : error.code === 'VALIDATION_ERROR'
            ? 400
            : 409;
      return jsonError(status, error.code, error.message);
    }
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Record delivery failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Internal server error');
  }
}

