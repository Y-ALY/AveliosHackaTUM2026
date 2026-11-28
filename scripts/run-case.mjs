import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
// The case engine reads its optional persona model settings (PATIENT_LLM_*) from .env too.
if (existsSync('.env')) loadEnvFile('.env');
const local = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python';
const python = existsSync(local) ? local : process.platform === 'win32' ? 'python' : 'python3';
const reload = process.argv.includes('--reload') ? ['--reload', '--reload-dir', 'backend'] : [];
const child = spawn(python, ['-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', process.env.CASE_PORT ?? '8000', ...reload], { stdio: 'inherit' });
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
