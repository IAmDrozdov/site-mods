// Connects the extension in Google Chrome to bb: pnpm install-host
import { execFileSync } from 'node:child_process';
import { chmod, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from './register.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const bb = join(homedir(), '.bb/bin/bb');
const found = execFileSync('/usr/bin/which', ['node'], { encoding: 'utf8' }).trim();
// fnm gives every terminal a path of its own that disappears later.
const node = found.includes('fnm_multishells') ? process.execPath : found;

const projects = JSON.parse(execFileSync(bb, ['project', 'list', '--json'], { encoding: 'utf8' }));
const project = projects.find((one) => one.sources.some((source) => join(source.path, '/') === ROOT));
if (!project) throw new Error(`В bb нет проекта с папкой ${ROOT}`);

const program = join(ROOT, 'host/run.sh');
await writeFile(join(ROOT, 'host/config.json'), `${JSON.stringify({ bb, project: project.id }, null, 2)}\n`);
await writeFile(program, `#!/bin/sh\nexec '${node}' '${join(ROOT, 'host/host.mjs')}'\n`);
await chmod(program, 0o755);
const file = await register(join(homedir(), 'Library/Application Support/Google/Chrome'), program);
console.log(`Готово. Проект bb: ${project.name}. Chrome узнает о программе из файла:\n${file}`);
