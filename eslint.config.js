import hooks from 'eslint-plugin-react-hooks';
import security from 'eslint-plugin-security';
import ts from 'typescript-eslint';

export default ts.config(
  { ignores: ['**/dist/**', '**/generated/**', '**/node_modules/**', 'docs/**', '**/test-results/**', '**/playwright-report/**', '.dev/**'] },
  ...ts.configs.recommended,
  {
    plugins: { security },
    rules: {
      'no-console': 'error', 'no-eval': 'error', 'no-implied-eval': 'error', 'no-new-func': 'error', eqeqeq: ['error', 'always', { null: 'ignore' }],
      'security/detect-unsafe-regex': 'error', 'security/detect-eval-with-expression': 'error', 'security/detect-child-process': 'error', 'security/detect-pseudoRandomBytes': 'error', 'security/detect-bidi-characters': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-restricted-syntax': ['error',
        { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: 'Texto é sempre exibido como texto.' },
        { selector: "MemberExpression[property.name=/^\\$(queryRawUnsafe|executeRawUnsafe)$/]", message: 'Só consulta parametrizada.' },
        { selector: "MemberExpression[object.name='Math'][property.name='random']", message: 'Use node:crypto ou crypto.randomUUID.' }],
    },
  },
  { files: ['apps/web/**/*.{ts,tsx}'], plugins: { 'react-hooks': hooks }, rules: { ...hooks.configs.recommended.rules } },
  { files: ['scripts/**', 'tools/**', '**/cli/**', '**/dev/**', '**/test/**', 'e2e/**'], rules: { 'no-console': 'off', 'security/detect-child-process': 'off' } },
  { files: ['**/test/**'], rules: { 'no-restricted-syntax': 'off' } },
);
