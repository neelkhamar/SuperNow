import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const unsafeHtml = [
  {
    selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
    message: 'Render instance data as text (PLAN.md section 10).',
  },
  {
    selector: 'MemberExpression[property.name=/^(innerHTML|outerHTML|insertAdjacentHTML)$/]',
    message: 'Render instance data as text (PLAN.md section 10).',
  },
];

const directStorage = {
  selector: "MemberExpression[object.name=/^(chrome|browser)$/][property.name='storage']",
  message: 'Only core/storage touches chrome.storage (PLAN.md section 5.2).',
};

export default tseslint.config(
  { ignores: ['dist/', '.output/', '.wxt/', 'node_modules/', 'docs/', 'test-results/', 'playwright-report/'] },
  js.configs.recommended,
  { files: ['scripts/**/*.mjs'], languageOptions: { globals: { process: 'readonly' } } },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-console': 'error',
      'no-eval': 'error',
      'no-new-func': 'error',
      '@typescript-eslint/no-implied-eval': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-restricted-syntax': ['error', ...unsafeHtml, directStorage],
    },
  },
  {
    // Playwright fixtures are not React: their `use` callback is not a hook, and
    // the first argument must be a destructuring pattern. Tests also read storage
    // to prove that nothing private is kept in it.
    files: ['tests/**/*.ts'],
    rules: {
      'react-hooks/rules-of-hooks': 'off',
      'no-empty-pattern': 'off',
      'no-restricted-syntax': ['error', ...unsafeHtml],
    },
  },
  {
    files: ['core/storage/**/*.ts'],
    rules: { 'no-restricted-syntax': ['error', ...unsafeHtml] },
  },
  {
    files: ['core/**/*.{ts,tsx}', 'ui/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ regex: '(^|/)(features|entrypoints)/', message: 'core and ui do not depend on features.' }] },
      ],
    },
  },
  {
    files: ['features/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: '(^|/)(features|entrypoints)/', message: 'A feature imports from core and ui only.' },
            { regex: '^\\.\\./', message: 'Use @/core or @/ui. Features never import from each other.' },
          ],
        },
      ],
    },
  },
);
