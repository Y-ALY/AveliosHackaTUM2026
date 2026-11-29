import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
// Load the case service's server-side dialogue provider settings.
if (existsSync('.env')) loadEnvFile('.env');
// `npm run demo`: every patient, Nora included, answers from authored lines, so the demo never waits on a local model.
if (process.argv.includes('--authored')) process.env.PATIENT_DIALOGUE_PROVIDER = 'authored';
const local = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python';
const python = existsSync(local) ? local : process.platform === 'win32' ? 'python' : 'python3';
const reload = process.argv.includes('--reload') ? ['--reload', '--reload-dir', 'backend'] : [];
const child = spawn(python, ['-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', process.env.CASE_PORT ?? '8000', ...reload], { stdio: 'inherit' });
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
