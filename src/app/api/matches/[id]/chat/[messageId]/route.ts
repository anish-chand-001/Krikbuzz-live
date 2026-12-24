import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { AuthError, requireAdminUser } from '@/server/auth/jwt';
import { jsonError, verifyCsrfOrigin } from '@/server/http/response';
import { ChatError, removeChatMessageByAdmin } from '@/server/services/chat-service';

export async function DELETE(
  request: NextRequest,
  context: { params: { id: string; messageId: string } }
) {
  try {
    if (!verifyCsrfOrigin(request)) return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    const admin = await requireAdminUser(request);
    const reason = request.nextUrl.searchParams.get('reason') ?? undefined;
    const result = await removeChatMessageByAdmin({
      matchIdentifier: context.params.id,
      messageId: context.params.messageId,
      adminUserId: admin.userId,
      reason,
    });
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof ChatError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Delete chat message failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Internal server error');
  }
}

