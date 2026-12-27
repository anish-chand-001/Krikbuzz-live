import { DemoSessionError } from './demo-session.schemas';

export interface MatchEligibilityRecord {
  id: string;
  publicId: string;
  source: string;
  isDemo: boolean;
}

/**
 * Explicit server-side demo match eligibility policy.
 * NEVER infers demo eligibility from slug/publicId (e.g. "demo") alone.
 * Both `source === 'simulator'` AND `isDemo === true` are mandatory.
 */
export function isEligibleDemoMatch(match: MatchEligibilityRecord | null | undefined): boolean {
  if (!match) return false;
  return match.source === 'simulator' && match.isDemo === true;
}

export function assertEligibleDemoMatch(match: MatchEligibilityRecord | null | undefined): void {
  if (!match) {
    throw new DemoSessionError(
      'NOT_FOUND',
      404,
      'No eligible demo match found. Ensure a simulator match is explicitly marked as demo.'
    );
  }
  if (!isEligibleDemoMatch(match)) {
    throw new DemoSessionError(
      'NOT_ELIGIBLE',
      422,
      `Match "${match.publicId}" is not eligible for Demo Mode (must be explicitly classified as a simulator demo match).`
    );
  }
}
