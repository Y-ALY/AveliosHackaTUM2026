import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import validator from 'gltf-validator';

const manifest = JSON.parse(await readFile(new URL('../assets/manifest.json', import.meta.url)));
for (const entry of manifest.assets) {
  const path = resolve(`.${entry.url}`);
  const data = await readFile(path);
  if (createHash('sha256').update(data).digest('hex') !== entry.sha256) throw new Error(`Hash mismatch for ${entry.url}`);
  const report = await validator.validateBytes(new Uint8Array(data), { uri: entry.url });
  const { numErrors, numWarnings, messages } = report.issues;
  console.log(`${entry.url} · ${data.length} bytes · ${numErrors} errors, ${numWarnings} warnings`);
  for (const issue of messages.filter(item => item.severity < 2)) console.log(`  ${issue.code} ${issue.pointer ?? ''}: ${issue.message}`);
  if (numErrors) process.exitCode = 1;
}
