import type { GnaniAccountLabel, GnaniErrorCode, GnaniRuntimeConfig } from './types';

/**
 * Determine whether an env value is a real configured API key rather than
 * empty/whitespace or an unedited template placeholder.
 */
export function isConfiguredApiKey(raw: string | undefined): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#')) return false;
  if (/^<.*>$/.test(trimmed)) return false;
  if (/^(YOUR_|REPLACE_|TODO|PLACEHOLDER|CHANGE_ME)/i.test(trimmed)) return false;
  return true;
}

export interface ResolvedGnaniAccount {
  label: GnaniAccountLabel;
  apiKey: string;
}

export interface ResolvedGnaniAccounts {
  primary: ResolvedGnaniAccount | null;
  fallback: ResolvedGnaniAccount | null;
  failoverEnabled: boolean;
  fallbackConfigured: boolean;
}

/**
 * Resolve server-side Gnani account credentials without ever exposing key material.
 */
export function resolveGnaniAccounts(config: GnaniRuntimeConfig): ResolvedGnaniAccounts {
  const primary = isConfiguredApiKey(config.primaryApiKey)
    ? { label: 'primary' as const, apiKey: config.primaryApiKey.trim() }
    : null;
  const fallback = isConfiguredApiKey(config.fallbackApiKey)
    ? { label: 'fallback' as const, apiKey: config.fallbackApiKey.trim() }
    : null;

  return {
    primary,
    fallback,
    failoverEnabled: config.failoverEnabled,
    fallbackConfigured: fallback !== null,
  };
}

/**
 * Safe eligibility check for account failover:
 * - Never fail over if failover is disabled or fallback is not genuinely configured.
 * - Never fail over on AUTH_ERROR, BAD_REQUEST, or NOT_CONFIGURED.
 * - Fail over only on credit exhaustion, rate limit, or transient provider outages
 *   once a second account key is configured later.
 */
export function canFailoverToFallback(
  accounts: ResolvedGnaniAccounts,
  errorCode: GnaniErrorCode
): boolean {
  if (!accounts.failoverEnabled) return false;
  if (!accounts.fallbackConfigured || !accounts.fallback) return false;

  return (
    errorCode === 'CREDIT_EXHAUSTED' ||
    errorCode === 'RATE_LIMITED' ||
    errorCode === 'PROVIDER_ERROR' ||
    errorCode === 'TIMEOUT' ||
    errorCode === 'NETWORK_ERROR'
  );
}

/**
 * Non-secret status descriptor safe for server diagnostics and admin UI metadata.
 */
export function getSafeAccountStatus(config: GnaniRuntimeConfig) {
  const resolved = resolveGnaniAccounts(config);
  return {
    provider: 'gnani' as const,
    baseUrl: config.baseUrl,
    model: config.model,
    primaryConfigured: resolved.primary !== null,
    fallbackConfigured: resolved.fallbackConfigured,
    failoverEnabled: resolved.failoverEnabled,
  };
}
