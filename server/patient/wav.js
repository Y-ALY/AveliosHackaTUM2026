export function monoPcmWav(pcm, sampleRate, speechFrames) {
  const header = Buffer.alloc(44);
  const track = speechFrames?.length ? Buffer.alloc(8) : undefined;
  if (track) {
    track.write('avls');
    track.writeUInt32LE(speechFrames.length, 4);
  }
  header.write('RIFF');
  header.writeUInt32LE(36 + pcm.length + (track ? track.length + speechFrames.length : 0), 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat(track ? [header, pcm, track, speechFrames] : [header, pcm]);
}
