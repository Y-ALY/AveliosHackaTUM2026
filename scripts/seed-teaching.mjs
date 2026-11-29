// Runs scripts/seed_teaching_demo.py with the project's Python. Pass --reset to replace existing teaching data.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
const local = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python';
const python = existsSync(local) ? local : process.platform === 'win32' ? 'python' : 'python3';
const child = spawn(python, ['scripts/seed_teaching_demo.py', ...process.argv.slice(2)], { stdio: 'inherit' });
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
