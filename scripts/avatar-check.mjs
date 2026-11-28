// Check the video patient setup before a demo: npm run avatar:check
// Reads .env, asks Simli for a session token for each patient's face and reports the result. Minting a token
// opens no video session, so nothing is streamed. The API key is never printed.
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { avatarConfig, createAvatarService } from '../server/avatar/index.js';

if (existsSync('.env')) loadEnvFile('.env');
const config = avatarConfig();
const patients = { 'wrist-fall': 'Nora', 'ankle-twist': 'Lena', 'shoulder-overhead': 'Sam' };

if (config.requested !== 'simli') {
  console.log(`AVATAR_PROVIDER is "${config.requested}". Set AVATAR_PROVIDER=simli in .env to use the video patient.`);
  process.exit(1);
}
if (!config.provider) {
  console.log('SIMLI_API_KEY is empty. Copy the API key from app.simli.com into .env.');
  process.exit(1);
}
const service = createAvatarService();
let failed = false;
for (const [id, name] of Object.entries(patients)) {
  try {
    const session = await service.start(id);
    service.end(session.id);
    console.log(`ok    ${name.padEnd(5)} face ${config.faces[id]}`);
  } catch (error) {
    failed = true;
    console.log(`fail  ${name.padEnd(5)} ${error.message}`);
  }
}
console.log(failed ? '\nFix the failures above, or leave AVATAR_PROVIDER unset to demo with the 3D patient.'
  : `\nReady. Sessions end after ${config.maxSeconds} s or ${config.idleSeconds} s without patient audio.`);
process.exit(failed ? 1 : 0);
