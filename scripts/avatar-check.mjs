// Check the video patient setup before a demo: npm run avatar:check
// Reads .env and checks the API key against Simli's face list. It opens no session and mints no session token, so it
// never holds the plan's concurrent-session slot. The API key is never printed.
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
try {
  await service.checkKey();
} catch (error) {
  console.log(`fail  ${error.message}`);
  console.log('\nFix this, or leave AVATAR_PROVIDER unset to demo with the 3D patient.');
  process.exit(1);
}
console.log('ok    API key accepted');
const background = await service.prepareBackground();
console.log(background ? 'ok    Green screen ready: the patient stands in the exam room'
  : 'note  Simli did not take the green screen, so the patient shows in their own setting');
const open = await service.openSessions();
if (open !== null) console.log(`      Simli sessions open now: ${open}${open > 0 ? ' (they close by themselves within a few minutes)' : ''}`);
for (const [id, name] of Object.entries(patients)) console.log(`ok    ${name.padEnd(5)} face ${config.faces[id]}`);
console.log(`\nReady. Sessions end after ${config.maxSeconds} s or ${config.idleSeconds} s without patient audio.`);
