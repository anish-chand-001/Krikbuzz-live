/**
 * Test setup file
 * Vitest configuration based on TEST_STRATEGY.md
 */
import { expect, beforeAll, afterAll, vi } from 'vitest';

// Extend Vitest's expect with custom matchers
expect.extend({
  toBeValidEmail(received: string) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const pass = emailRegex.test(received);
    if (pass) {
      return {
        message: () => `expected ${received} not to be a valid email`,
        pass: true,
      };
    } else {
      return {
        message: () => `expected ${received} to be a valid email`,
        pass: false,
      };
    }
  },

  toBeValidUUID(received: string) {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const pass = uuidRegex.test(received);
    if (pass) {
      return {
        message: () => `expected ${received} not to be a valid UUID`,
        pass: true,
      };
    } else {
      return {
        message: () => `expected ${received} to be a valid UUID`,
        pass: false,
      };
    }
  },

  toHaveStatus(received: StatusObject, expectedStatus: string) {
    const pass = received.status === expectedStatus;
    if (pass) {
      return {
        message: () => `expected status not to be ${expectedStatus}`,
        pass: true,
      };
    } else {
      return {
        message: () => `expected status to be ${expectedStatus}, received ${received.status}`,
        pass: false,
      };
    }
  },
});

// Type for status objects
interface StatusObject {
  status: string;
  [key: string]: unknown;
}

// Cleanup functions
afterAll(() => {
  vi.clearAllMocks();
});

// Global test configuration
beforeAll(() => {
  // Set up test environment
  (global as any).process = {
    ...global.process,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      JWT_SECRET: 'test-secret-key-for-testing-only-32-characters',
      DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/krikbuzz_test',
      REDIS_URL: 'redis://localhost:6379',
      OPENAI_API_KEY: 'sk-test-key',
    },
  };
});

// Mock window object for jsdom
(global as any).window = global;
(global as any).document = {
  createElement: vi.fn(() => ({
    setAttribute: vi.fn(),
    appendChild: vi.fn(),
    style: {},
  })),
  getElementById: vi.fn(),
  querySelector: vi.fn(),
  querySelectorAll: vi.fn(() => []),
  head: {
    appendChild: vi.fn(),
  },
};
(global as any).window.location = {
  href: 'http://localhost:3000',
  origin: 'http://localhost:3000',
  protocol: 'http:',
  host: 'localhost:3000',
  pathname: '/',
  search: '',
};

// Mock localStorage
if (typeof localStorage === 'undefined') {
  global.localStorage = {
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn(),
    clear: vi.fn(),
  } as unknown as Storage;
}
