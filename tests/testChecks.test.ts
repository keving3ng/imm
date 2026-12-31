import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const script = path.resolve(__dirname, '..', 'scripts', 'check-test-budget.mjs');
const tempDirs: string[] = [];

afterEach(() => {
  tempDirs.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
});

const call = (...names: string[]) => `${names.join('.')}('case', () => {});\n`;
const assertion = (matcher: string) => `expect(value).${matcher}();\n`;

describe('test checks run by npm test', () => {
  it.each([
    ['a focused test', 'a.test.ts', call('it', 'only'), 'focused, skipped or conditional'],
    ['a skipped suite', 'a.test.ts', call('describe', 'skip'), 'focused, skipped or conditional'],
    ['a conditional skip (missed before ICLOUDMOVE-18)', 'a.test.ts', call('it', 'skipIf(true)'), 'focused, skipped or conditional'],
    ['a todo', 'a.test.ts', call('test', 'todo'), 'focused, skipped or conditional'],
    ['an inline snapshot', 'a.test.ts', assertion('toMatchInlineSnapshot'), 'snapshot assertion'],
    ['a file snapshot (missed before ICLOUDMOVE-18)', 'a.test.ts', assertion('toMatchFileSnapshot'), 'snapshot assertion'],
    ['a snapshot in a subfolder (missed before ICLOUDMOVE-18)', 'nested/a.test.ts', assertion('toMatchSnapshot'), 'snapshot assertion'],
    ['a clean test', 'a.test.ts', call('it'), null],
  ])('reports %s', (_label, file, source, problem) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icloud-mover-checks-'));
    tempDirs.push(dir);
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), source);

    const run = spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });

    expect(run.status).toBe(problem ? 1 : 0);
    if (problem) expect(run.stderr).toContain(problem);
  });
});
