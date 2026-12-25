import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react-x';
import hooks from 'eslint-plugin-react-hooks';
import promise from 'eslint-plugin-promise';

export default [
  { ignores: ['**/dist/**', '**/coverage/**', '.phase03/**'] },
  {
    files: ['**/*.{js,jsx,mjs}'],
    plugins: { promise },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': ['error', { args: 'all', argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-proto': 'error',
      'no-return-assign': 'error',
      'require-atomic-updates': 'error',
      'promise/catch-or-return': ['error', { allowFinally: true }],
      'promise/no-return-in-finally': 'error',
      'promise/no-multiple-resolved': 'error',
      'promise/valid-params': 'error',
    },
  },
  {
    files: ['server/**/*.js', 'scripts/**/*.js', 'client/*.config.js', 'tests/**/*.mjs', 'eslint.config.js'],
    languageOptions: { globals: globals.nodeBuiltin },
  },
  {
    files: ['client/src/**/*.{js,jsx}', 'client/public/**/*.js'],
    languageOptions: { globals: globals.browser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { react, 'react-hooks': hooks },
    rules: {
      'react/no-missing-key': 'error',
      'react/no-duplicate-key': 'error',
      'react/no-direct-mutation-state': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'no-restricted-syntax': ['error', { selector: 'JSXAttribute[name.name="dangerouslySetInnerHTML"]', message: 'Render untrusted content as text.' }],
    },
  },
  // Puppeteer evaluates callbacks in the page.
  { files: ['tests/e2e/**/*.mjs'], languageOptions: { globals: { document: 'readonly', location: 'readonly' } } },
];
