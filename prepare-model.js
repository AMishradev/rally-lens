import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';

const path = 'public/yolox_tiny.onnx';
const digest = '427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7';
const verify = bytes => createHash('sha256').update(bytes).digest('hex') === digest;

async function prepare() {
  const cached = await readFile(path).catch(() => null);
  if (cached && verify(cached)) return;
  await mkdir('public', {recursive: true});
  console.log('Downloading YOLOX-Tiny for player tracking (20 MB)…');
  const response = await fetch('https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_tiny.onnx', {
    signal: AbortSignal.timeout(60000)
  });
  if (!response.ok) throw Error('Model download returned ' + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!verify(bytes)) throw Error('Model checksum mismatch');
  await writeFile(path + '.tmp', bytes);
  await rename(path + '.tmp', path);
}

await prepare().catch(error => console.warn('Player detection unavailable.', error.message));
