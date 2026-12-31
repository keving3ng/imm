import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const folders = execFileSync('npm', ['ls', '--omit=dev', '--all', '--parseable'], { cwd: root, encoding: 'utf8' })
  .trim()
  .split('\n')
  .filter((folder) => folder.includes('node_modules'));

const packages = [...new Set(folders)].sort().map((folder) => {
  const { name, version, license } = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
  const licenseFile = fs.readdirSync(folder).find((file) => /^licen[cs]e/i.test(file));
  if (!licenseFile) throw new Error(`${name} ships no licence text`);
  return `## ${name} ${version} (${license})\n\n\`\`\`text\n${fs.readFileSync(path.join(folder, licenseFile), 'utf8').trim()}\n\`\`\`\n`;
});

const intro = `# Third-party notices

This app is built with the open-source work below.

Place names come from GeoNames (https://www.geonames.org), licensed under Creative Commons Attribution 4.0
(https://creativecommons.org/licenses/by/4.0/). They reach this app through the \`all-the-cities\` package, which keeps
places with more than 1,000 people.

Electron (MIT) and Chromium are included in the app. Their licences are in the app's \`Contents/Resources/licenses\` folder.
`;

fs.writeFileSync(path.join(root, 'THIRD_PARTY_NOTICES.md'), [intro, ...packages].join('\n'));
