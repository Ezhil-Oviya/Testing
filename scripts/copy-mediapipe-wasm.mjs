import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const sourceDir = path.join(
  rootDir,
  'node_modules',
  '@mediapipe',
  'tasks-vision',
  'wasm'
);
const targetDir = path.join(rootDir, 'public', 'mediapipe', 'wasm');

if (fs.existsSync(sourceDir)) {
  fs.mkdirSync(targetDir, { recursive: true });
  for (const entry of fs.readdirSync(sourceDir)) {
    const src = path.join(sourceDir, entry);
    const dest = path.join(targetDir, entry);
    if (fs.statSync(src).isFile()) {
      fs.copyFileSync(src, dest);
    }
  }
  console.log('[sightmate] Copied MediaPipe WASM files to public/mediapipe/wasm');
} else {
  console.warn('[sightmate] MediaPipe WASM source directory not found; skipping copy.');
}
