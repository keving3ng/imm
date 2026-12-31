import path from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const eslint = new ESLint({ cwd: path.resolve(__dirname, '..') });

describe('lint', () => {
  it.each([
    ['a line comment', 'export const total = 1; // explains the total\n', 1],
    ['a block comment', '/* eslint-disable */\nexport const total = 1;\n', 1],
    ['a JSX comment', 'export const view = <div>{/* note */}</div>;\n', 1],
    ['no comments', 'export const total = 1;\n', 0],
  ])('reports %s', async (_label, code, errors) => {
    const [result] = await eslint.lintText(code, { filePath: 'src/renderer/Example.tsx' });
    const errorRules = result.messages.filter((message) => message.severity === 2).map((message) => message.ruleId);
    expect(errorRules).toEqual(Array(errors).fill('local/no-comments'));
  });
});
