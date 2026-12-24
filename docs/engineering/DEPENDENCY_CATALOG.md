# Krikbuzz Live - Dependency Catalog

## Overview

This document catalogs all dependencies installed in the krikbuzz-live project, organized by category and purpose. Dependencies follow strict versioning for stability and security compliance.

## Runtime Dependencies

### Core Framework

| Package     | Version | Purpose                      | License |
| ----------- | ------- | ---------------------------- | ------- |
| `next`      | 14.2.20 | React framework with SSR/SSG | MIT     |
| `react`     | 18.3.1  | UI library                   | MIT     |
| `react-dom` | 18.3.1  | React DOM renderer           | MIT     |

### Authentication & Security

| Package        | Version | Purpose                           | License |
| -------------- | ------- | --------------------------------- | ------- |
| `argon2`       | 0.31.0  | Password hashing (Argon2id)       | GitHub  |
| `jsonwebtoken` | 9.0.2   | JWT token generation/verification | MIT     |
| `zod`          | 3.23.8  | Schema validation                 | MIT     |

### Database & ORM

| Package              | Version | Purpose                      | License |
| -------------------- | ------- | ---------------------------- | ------- |
| `pg`                 | 8.13.0  | PostgreSQL driver            | MIT     |
| `drizzle-orm`        | 0.39.2  | Type-safe ORM                | MIT     |
| `zod-to-json-schema` | 3.23.2  | Zod → JSON Schema conversion | MIT     |

### Real-time Communication

| Package | Version | Purpose          | License |
| ------- | ------- | ---------------- | ------- |
| `ws`    | 8.23.4  | WebSocket server | MIT     |
| `uuid`  | 11.1.0  | UUID generation  | MIT     |

### Logging & Utilities

| Package                 | Version | Purpose              | License |
| ----------------------- | ------- | -------------------- | ------- |
| `pino`                  | 9.3.0   | Structured logging   | MIT     |
| `nanoid`                | 4.0.2   | Secure ID generation | MIT     |
| `rate-limiter-flexible` | 2.4.2   | Rate limiting        | MIT     |

## Development Dependencies

### Build Tools

| Package      | Version   | Purpose             |
| ------------ | --------- | ------------------- |
| `typescript` | 5.5       | Type checking       |
| `turbopack`  | (bundled) | Build optimizer     |
| `@swc/core`  | (bundled) | JavaScript minifier |

### Styling

| Package                   | Version   | Purpose           |
| ------------------------- | --------- | ----------------- |
| `tailwindcss`             | 3.4.4     | CSS framework     |
| `@tailwindcss/forms`      | (bundled) | Form styling      |
| `@tailwindcss/typography` | (bundled) | Rich text styling |

### Testing

| Package                            | Version   | Purpose                 |
| ---------------------------------- | --------- | ----------------------- |
| `vitest`                           | 2.0.5     | Unit testing            |
| `happy-dom`                        | (bundled) | Browser environment     |
| `@vitest/coverage-clover`          | 2.0.5     | Coverage reporter       |
| `playwright`                       | 1.50.0    | E2E testing             |
| `playwright-mocha`                 | (bundled) | Mocha integration       |
| `chai`                             | (bundled) | Assertion library       |
| `supertest`                        | (bundled) | HTTP testing            |
| `@testing-library/react`           | 15.0.7    | React testing utilities |
| `@testing-library/jest-dom`        | 6.0.0     | Jest DOM assertions     |
| `@types/testing-library__jest-dom` | 6.0.0     | TypeScript types        |

### Linting & Formatting

| Package                       | Version | Purpose                   |
| ----------------------------- | ------- | ------------------------- |
| `eslint`                      | 9.13.0  | Code linting              |
| `eslint-config-prettier`      | 9.1.0   | Disable conflicting rules |
| `@eslint/js`                  | 0.2.0   | ESLint recommended config |
| `globals`                     | 15.9.0  | Global variables          |
| `prettier`                    | 3.3.3   | Code formatting           |
| `eslint-plugin-prettier`      | 5.1.3   | Prettier integration      |
| `eslint-plugin-import`        | 2.29.1  | Import validation         |
| `eslint-plugin-react-hooks`   | 4.6.2   | React hooks linting       |
| `eslint-plugin-react-refresh` | 0.4.17  | React refresh linting     |
| `eslint-plugin-jsx-a11y`      | 8.0.0   | Accessibility linting     |
| `@stylistic/eslint-plugin-ts` | 2.0.0   | TypeScript formatting     |
| `@stylistic/eslint-plugin`    | 2.0.0   | Code style rules          |
| `@eslint/markdown`            | 2.0.0   | Markdown linting          |

### Type Definitions

| Package            | Version | Purpose          |
| ------------------ | ------- | ---------------- |
| `@types/node`      | 22.20.8 | Node.js types    |
| `@types/react`     | 18.3.10 | React types      |
| `@types/react-dom` | 18.3.0  | React DOM types  |
| `@types/ws`        | 8.5.14  | WebSocket types  |
| `@types/lodash`    | 4.14.33 | Lodash types     |
| `@types/luxon`     | 3.5.0   | Luxon date types |

### Database Migration

| Package       | Version | Purpose             |
| ------------- | ------- | ------------------- |
| `drizzle-kit` | 0.31.1  | Database migrations |

### Development Server

| Package | Version | Purpose              |
| ------- | ------- | -------------------- |
| `tsx`   | 4.23.16 | TypeScript execution |

## Peer Dependencies

None. All peer dependencies are satisfied through the package.json.

## Optional Dependencies

None.

## Dependency Graph

```
next
├── react
│   └── react-dom
├── @swc/core
├── turbopack
└── server
    ├── ws
    ├── pg
    └── uuid

Development:
├── typescript
├── eslint (with plugins)
├── prettier
├── vitest
├── playwright
├── tailwindcss
└── drizzle-kit
```

## Security Considerations

### Critical Dependencies

| Dependency     | CVE         | Status       | Action                                       |
| -------------- | ----------- | ------------ | -------------------------------------------- |
| `next@14.2.20` | CVE-2025-\* | **Advisory** | Consider upgrading to Next.js 15 when stable |

### Rate Limiter Redis Dependency

Redis (`ioredis` or direct `redis`) is required for production rate limiting. Install with:

```bash
pnpm add ioredis
```

## Upgrade Strategy

1. **Patch Updates**: Apply automatically with `pnpm update --patch`
2. **Minor Updates**: Review changelogs before applying
3. **Major Updates**: Require code changes and thorough testing

## Dependency Decision Log

| Decision               | Date | Rationale                           |
| ---------------------- | ---- | ----------------------------------- |
| TypeScript 5.5         | 2024 | Required for path alias support     |
| ESLint 9 (flat config) | 2024 | Required by project standards       |
| Vitest 2.0             | 2024 | Latest stable, fast parallelization |
| Drizzle ORM            | 2024 | Type-safe, PostgreSQL-native        |
| Next.js 14             | 2024 | Stability over 15 pre-release       |
| Argon2id               | 2024 | OWASP recommended password hashing  |
| Zod                    | 2024 | Zero-dependency validation          |

---

🤖 Generated with [Claude Code](https://claude.com/claude-code)
