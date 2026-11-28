import 'dotenv/config';
import { createWriteStream } from 'node:fs';
import { access, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { localVoiceStatus, prepareKokoro, prepareOnnxWhisper, whisperModelName, whisperModelPath } from '../server/patient/localVoice.js';

const model = whisperModelPath();
const hasModel = await access(model).then(() => true, () => false);
if (!hasModel && process.env.WHISPER_MODEL) {
  throw new Error('WHISPER_MODEL points to a missing file. Provide an existing model or unset it to download the default.');
}
if (!hasModel) {
  console.log('Downloading the Whisper.cpp English model…');
  await mkdir(dirname(model), { recursive: true });
  const directory = await mkdtemp(join(dirname(model), 'download-'));
  try {
    const destination = join(directory, whisperModelName);
    const response = await fetch(`https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${whisperModelName}`, {
      signal: AbortSignal.timeout(180000),
    });
    if (!response.ok || !response.body) throw new Error(`Whisper model download returned HTTP ${response.status}.`);
    await pipeline(response.body, createWriteStream(destination));
    await rename(destination, model);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

console.log('Preparing the Kokoro model…');
await prepareKokoro();
// Whisper inside Node needs no whisper-cli program, so the microphone works even where one cannot be installed or run.
console.log('Preparing the Whisper model for Node…');
await prepareOnnxWhisper();
if (localVoiceStatus().whisper) {
  console.log('Kokoro and Whisper.cpp are ready. Start the dev services with VOICE_PROVIDER=local.');
} else {
  console.error('Kokoro is ready. Install whisper-cli or set WHISPER_BIN to enable the microphone.');
  process.exitCode = 1;
}
