import js from '@eslint/js';
import tsJs from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import globals from 'globals';
import pluginReact from 'eslint-plugin-react';

export default [
  // Global ignores
  {
    ignores: [
      '.next/**',
      'node_modules/**',
      'public/**',
      '.env*',
      '*.config.js',
      '*.config.ts',
      'coverage/**',
      'dist/**',
    ],
  },

  // JavaScript config
  js.configs.recommended,

  // TypeScript config
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        project: './tsconfig.json',
        ecmaVersion: 2022,
        sourceType: 'module',
        ecmaFeatures: {
          jsx: true,
        },
      },
      globals: {
        ...globals.browser,
        ...globals.node,
        ...globals.es2022,
        ...globals.dom,
      },
    },
    plugins: {
      '@typescript-eslint': tsJs,
      react: pluginReact,
    },
    rules: {
      // Core rules
      'prefer-const': 'error',
      'no-unused-vars': 'off',

      // TypeScript rules
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/explicit-function-return-type': 'warn',
      '@typescript-eslint/no-inferrable-types': 'warn',
      '@typescript-eslint/array-type': ['warn', { default: 'array' }],
      '@typescript-eslint/consistent-type-imports': ['warn', { prefer: 'type-imports' }],

      // React rules
      'react/react-in-jsx-scope': 'off',
      'react/prop-types': 'off',
      'react/display-name': 'warn',
    },
  },

  // React configuration
  {
    files: ['**/*.{jsx,tsx}'],
    languageOptions: {
      ecmaFeatures: {
        jsx: true,
      },
    },
    settings: {
      react: {
        version: 'detect',
      },
    },
  },
];
