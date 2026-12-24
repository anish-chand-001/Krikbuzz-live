import { describe, expect, it } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import { commentaryLifecycleTransitionPredicate } from './commentary-lifecycle-poll';

describe('commentary lifecycle polling timestamp bounds', () => {
  it('casts both bounds to timestamptz and subtracts five seconds from the cursor timestamp', () => {
    const scannedThrough = new Date('2026-12-24T01:20:00.000Z');
    const scanEnd = new Date('2026-12-24T01:20:10.000Z');
    const query = new PgDialect().sqlToQuery(commentaryLifecycleTransitionPredicate(scannedThrough, scanEnd));

    expect(query.sql).toMatch(/"created_at" >= \$\d+::timestamptz - interval '5 seconds'/);
    expect(query.sql).toMatch(/"created_at" <= \$\d+::timestamptz/);
    expect(query.params).toContain(scannedThrough);
    expect(query.params).toContain(scanEnd);
    expect(query.sql).not.toMatch(/"created_at" >= \$\d+ - interval '5 seconds'/);
  });
});
