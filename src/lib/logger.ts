import pino from 'pino';
import { isDevelopment } from './env';
import { DestinationStream } from 'pino';

/**
 * Logger configuration
 * Based on SCORE-001 requirements for match state persistence
 */

/**
 * Pretty print transport for development mode
 * Uses pino-pretty for human-readable output
 */
const prettyTransport: DestinationStream = {
  write: () => {},
} as DestinationStream;

if (isDevelopment) {
  // Extend the transport object at runtime for development
  (prettyTransport as any).target = 'pino-pretty';
  (prettyTransport as any).options = {
    colorize: true,
    translateTime: 'HH:mm:ss',
    ignore: 'pid,hostname',
    singleLine: true,
  };
}

/**
 * Pino logger instance
 * Structured JSON logging for production, human-readable for development
 */
export const logger = pino(
  isDevelopment
    ? {
        level: 'debug',
        redact: {
          // Never log sensitive data
          paths: [
            'password',
            'token',
            'accessToken',
            'refreshToken',
            'apiKey',
            'secret',
            'authorization',
            'cookie',
          ],
          censor: '[REDACTED]',
        },
        formatters: {
          level: label => ({ level: label }),
          bindings: bindings => ({
            pid: bindings.pid,
            hostname: bindings.hostname,
          }),
        },
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'HH:mm:ss',
            ignore: 'pid,hostname',
            singleLine: true,
          },
        },
      }
    : {
        level: 'info',
        redact: {
          // Never log sensitive data
          paths: [
            'password',
            'token',
            'accessToken',
            'refreshToken',
            'apiKey',
            'secret',
            'authorization',
            'cookie',
          ],
          censor: '[REDACTED]',
        },
        formatters: {
          level: label => ({ level: label }),
          bindings: bindings => ({
            pid: bindings.pid,
            hostname: bindings.hostname,
          }),
        },
      },
  (isDevelopment ? undefined : undefined) as DestinationStream | undefined
);

/**
 * Request logger middleware for Next.js API routes
 * Logs request metadata with timing
 */
export const requestLogger = (req: Request, startTime: number) => {
  const duration = Date.now() - startTime;
  logger.info(
    {
      method: req.method,
      url: req.url,
      duration,
    },
    'Request completed'
  );
};

/**
 * Error logger with context
 */
export const errorLogger = (error: Error, context: Record<string, unknown>) => {
  logger.error(
    {
      error: {
        name: error.name,
        message: error.message,
        stack: error.stack,
      },
      context,
    },
    'Error occurred'
  );
};

/**
 * Audit logger for security-relevant events
 * Based on SEC-010 for audit logging
 */
export const auditLogger = (action: string, userId?: string, details?: Record<string, unknown>) => {
  logger.info(
    {
      action,
      userId,
      details,
      timestamp: new Date().toISOString(),
    },
    `Audit: ${action}`
  );
};

export default logger;
