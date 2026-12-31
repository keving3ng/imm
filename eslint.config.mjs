import tseslint from 'typescript-eslint';

const noComments = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow comments' },
    schema: [],
    messages: {
      noComment:
        'Delete this comment. Make the code say it with names, types and tests; if the code needs an excuse, fix the code.',
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          context.report({ loc: comment.loc, messageId: 'noComment' });
        }
      },
    };
  },
};

export default [
  { ignores: ['dist/**', 'dist-electron/**', 'release.noindex/**', 'dist-helper/**', 'dist-self-check/**', 'node_modules/**'] },
  {
    files: ['**/*.{js,mjs,cjs,ts,tsx}'],
    languageOptions: { parser: tseslint.parser, ecmaVersion: 'latest', sourceType: 'module' },
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
    plugins: { local: { rules: { 'no-comments': noComments } } },
    rules: { 'local/no-comments': 'error' },
  },
  {
    files: ['src/main/scanner/libraryMap.ts'],
    languageOptions: { parser: tseslint.parser },
    rules: {
      'no-restricted-imports': ['error', { patterns: ['*photosScanner*', '*transfer*', '*metadata*', 'electron'] }],
    },
  },
];
