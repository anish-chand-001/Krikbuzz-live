import { env } from '@/lib/env';
import { getRedisEnvNamespace } from './redis-namespaces';

export type RedisConnectionMode = 'upstash-rest' | 'tcp' | 'disabled';

export interface RedisConfig {
  enabled: boolean;
  mode: RedisConnectionMode;
  envNamespace: string;
  commandTimeoutMs: number;
  restUrl?: string;
  restToken?: string;
  tcpUrl?: string;
  hostSummary: string | null;
  configError: string | null;
  invalidTokenFormat: boolean;
}

function safeHostSummary(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl);
    return `${u.protocol}//${u.hostname}${u.port ? `:${u.port}` : ''}`;
  } catch {
    return 'invalid-url';
  }
}

function isHttpUrl(raw: string): boolean {
  return /^https?:\/\//i.test(raw);
}

function isRedisTcpUrl(raw: string): boolean {
  return /^rediss?:\/\//i.test(raw);
}

/**
 * Resolve trusted server-only Redis configuration.
 * - Upstash REST strictly requires an http(s):// URL + whitespace-free token.
 * - Native TCP strictly requires a redis:// or rediss:// URL (never accepts a REST URL).
 */
export function resolveRedisConfig(
  raw: {
    REDIS_ENABLED?: boolean;
    UPSTASH_REDIS_REST_URL?: string;
    UPSTASH_REDIS_REST_TOKEN?: string;
    REDIS_URL?: string;
    REDIS_KEY_NAMESPACE?: string;
    REDIS_COMMAND_TIMEOUT_MS?: number;
  } = env
): RedisConfig {
  const envNamespace = getRedisEnvNamespace();
  const commandTimeoutMs = raw.REDIS_COMMAND_TIMEOUT_MS ?? 2000;

  if (raw.REDIS_ENABLED === false) {
    return {
      enabled: false,
      mode: 'disabled',
      envNamespace,
      commandTimeoutMs,
      hostSummary: null,
      configError: null,
      invalidTokenFormat: false,
    };
  }

  const restUrl = raw.UPSTASH_REDIS_REST_URL?.trim();
  const restToken = raw.UPSTASH_REDIS_REST_TOKEN;
  const tcpUrl = raw.REDIS_URL?.trim();

  // Guard against misconfiguring a REST URL as REDIS_URL TCP endpoint
  if (tcpUrl && !isRedisTcpUrl(tcpUrl)) {
    return {
      enabled: false,
      mode: 'disabled',
      envNamespace,
      commandTimeoutMs,
      hostSummary: safeHostSummary(tcpUrl),
      configError: 'INVALID_TCP_PROTOCOL: REDIS_URL must start with redis:// or rediss:// (never pass an HTTPS REST URL to ioredis)',
      invalidTokenFormat: false,
    };
  }

  if (restUrl && restToken) {
    if (!isHttpUrl(restUrl)) {
      return {
        enabled: false,
        mode: 'disabled',
        envNamespace,
        commandTimeoutMs,
        hostSummary: safeHostSummary(restUrl),
        configError: 'INVALID_REST_PROTOCOL: UPSTASH_REDIS_REST_URL must start with https://',
        invalidTokenFormat: false,
      };
    }

    const hasWhitespace = /\s/.test(restToken);
    if (hasWhitespace) {
      return {
        enabled: true,
        mode: 'upstash-rest',
        envNamespace,
        commandTimeoutMs,
        restUrl,
        restToken: restToken.trim(),
        tcpUrl: tcpUrl || undefined,
        hostSummary: safeHostSummary(restUrl),
        configError: 'INVALID_TOKEN_FORMAT: UPSTASH_REDIS_REST_TOKEN contains whitespace characters; copy the exact REST token from Upstash Console',
        invalidTokenFormat: true,
      };
    }

    return {
      enabled: true,
      mode: 'upstash-rest',
      envNamespace,
      commandTimeoutMs,
      restUrl,
      restToken,
      tcpUrl: tcpUrl || undefined,
      hostSummary: safeHostSummary(restUrl),
      configError: null,
      invalidTokenFormat: false,
    };
  }

  if (restUrl && !restToken) {
    return {
      enabled: false,
      mode: 'disabled',
      envNamespace,
      commandTimeoutMs,
      hostSummary: safeHostSummary(restUrl),
      configError: 'MISSING_REST_TOKEN: UPSTASH_REDIS_REST_URL is set without UPSTASH_REDIS_REST_TOKEN',
      invalidTokenFormat: false,
    };
  }

  if (tcpUrl) {
    return {
      enabled: true,
      mode: 'tcp',
      envNamespace,
      commandTimeoutMs,
      tcpUrl,
      hostSummary: safeHostSummary(tcpUrl),
      configError: null,
      invalidTokenFormat: false,
    };
  }

  return {
    enabled: false,
    mode: 'disabled',
    envNamespace,
    commandTimeoutMs,
    hostSummary: null,
    configError: null,
    invalidTokenFormat: false,
  };
}

/**
 * Safe public summary for logs and health checks (NEVER includes tokens or passwords).
 */
export function getRedisPublicSummary(cfg: RedisConfig = resolveRedisConfig()) {
  return {
    enabled: cfg.enabled,
    mode: cfg.mode,
    namespace: cfg.envNamespace,
    host: cfg.hostSummary,
    hasTcpPubSub: Boolean(cfg.tcpUrl),
    configError: cfg.configError,
    invalidTokenFormat: cfg.invalidTokenFormat,
  };
}
