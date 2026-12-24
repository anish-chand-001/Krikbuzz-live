// Prettier configuration
export default {
  // Formatting
  printWidth: 100,
  tabWidth: 2,
  useTabs: false,
  semi: true,
  singleQuote: true,
  quoteProps: 'as-needed',
  bracketSpacing: true,
  bracketSameLine: false,
  arrowParens: 'avoid',
  trailingComma: 'es5',
  endOfLine: 'lf',

  // Plugin-specific options
  plugins: [],

  // Overrides
  overrides: [
    {
      files: '*.ts',
      options: {
        singleQuote: true,
        trailingComma: 'es5',
      },
    },
    {
      files: '*.tsx',
      options: {
        singleQuote: true,
        trailingComma: 'es5',
        bracketSameLine: false,
      },
    },
    {
      files: '*.css',
      options: {
        singleQuote: false,
      },
    },
  ],
};
