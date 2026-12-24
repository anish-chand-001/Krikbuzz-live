import { NextResponse } from 'next/server';

/**
 * Pure liveness check matching mandatory PRD §22 contract:
 * GET /api/health -> 200 { "status": "ok" }
 * Database/dependency checks live on GET /api/ready.
 */
export async function GET() {
  const response = NextResponse.json({ status: 'ok' }, { status: 200 });
  response.headers.set('Cache-Control', 'no-store, max-age=0');
  return response;
}

export async function POST() {
  return NextResponse.json(
    {
      error: {
        code: 'METHOD_NOT_ALLOWED',
        message: 'Method not allowed',
        details: [],
      },
    },
    { status: 405 }
  );
}

