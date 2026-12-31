import fs from 'node:fs';
import path from 'node:path';

const defaultTestsDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'tests');
const testsDir = path.resolve(process.argv[2] ?? defaultTestsDir);

function listTestSources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listTestSources(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

const problems = [];
let testCases = 0;
let codeLines = 0;

for (const file of listTestSources(testsDir)) {
  const rel = path.relative(process.cwd(), file);
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, idx) => {
    if (line.trim()) codeLines += 1;
    if (/^\s*(it|test)(\.each\b.*)?\(/.test(line)) testCases += 1;
    if (/\b(it|test|describe|suite)(\.\w+)*\.(only|skip|skipIf|runIf|todo)\b|\b[fx](it|describe)\(/.test(line)) {
      problems.push(`${rel}:${idx + 1}: focused, skipped or conditional test — delete it or make it run`);
    }
    if (/Snapshot\(/.test(line)) {
      problems.push(`${rel}:${idx + 1}: snapshot assertion — assert the behaviour explicitly`);
    }
  });
}

if (problems.length > 0) {
  console.error('Test check failed:\n  ' + problems.join('\n  '));
  console.error('See AGENTS.md "Testing".');
  process.exit(1);
}
console.log(`Test check OK: ${testCases} cases, ${codeLines} code lines.`);
