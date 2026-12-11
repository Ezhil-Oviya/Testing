import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function copyAssets(sourceDir, targetDir, filterFn = () => true) {
  if (!fs.existsSync(sourceDir)) {
    return 0;
  }
  fs.mkdirSync(targetDir, { recursive: true });
  let count = 0;
  for (const entry of fs.readdirSync(sourceDir)) {
    if (!filterFn(entry)) continue;
    const src = path.join(sourceDir, entry);
    const dest = path.join(targetDir, entry);
    if (fs.statSync(src).isFile()) {
      fs.copyFileSync(src, dest);
      count += 1;
    }
  }
  return count;
}

const mpCount = copyAssets(
  path.join(rootDir, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm'),
  path.join(rootDir, 'public', 'mediapipe', 'wasm')
);

const tfWasmCount = copyAssets(
  path.join(rootDir, 'node_modules', '@tensorflow', 'tfjs-backend-wasm', 'dist'),
  path.join(rootDir, 'public', 'tfjs-wasm'),
  (name) => name.endsWith('.wasm')
);

console.log(
  `[sightmate] Copied ${mpCount} MediaPipe WASM files and ${tfWasmCount} TF.js WASM files`
);
