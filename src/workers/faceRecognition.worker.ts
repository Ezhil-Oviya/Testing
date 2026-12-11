import * as ort from 'onnxruntime-web/wasm';
import type { ExecutionBackend } from '../types/detection';

const MODEL_URLS = [
  'https://huggingface.co/WePrompt/buffalo_sc/resolve/main/w600k_mbf.onnx',
  'https://huggingface.co/immich-app/buffalo_s/resolve/main/recognition/model.onnx',
];

const FACE_INPUT_SIZE = 112;

interface WorkerScopeLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<WorkerInMessage>) => void) | null;
  close(): void;
}

type WorkerInMessage =
  | { type: 'INIT' }
  | {
      type: 'EXTRACT';
      requestId: number;
      rgbaBuffer: ArrayBuffer;
      width: number;
      height: number;
    }
  | { type: 'DISPOSE' };

const workerSelf = self as unknown as WorkerScopeLike;

let session: ort.InferenceSession | null = null;
let initPromise: Promise<void> | null = null;
let activeBackend: ExecutionBackend = 'unknown';
let isDisposed = false;

async function fetchModelBuffer(): Promise<ArrayBuffer> {
  let lastError: unknown = null;
  for (const url of MODEL_URLS) {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} fetching ${url}`);
      }
      return await response.arrayBuffer();
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('Failed to download ArcFace ONNX recognition model.');
}

async function createOrtSession(): Promise<{
  session: ort.InferenceSession;
  backend: ExecutionBackend;
}> {
  ort.env.wasm.wasmPaths = '/ort-wasm/';
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;

  const modelBytes = await fetchModelBuffer();

  const wasmSession = await ort.InferenceSession.create(modelBytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  return { session: wasmSession, backend: 'ort-wasm' };
}

async function ensureSessionReady(): Promise<void> {
  if (isDisposed || session) return;
  if (!initPromise) {
    initPromise = (async () => {
      workerSelf.postMessage({ type: 'STATUS', status: 'initializing' });
      const created = await createOrtSession();
      if (isDisposed) {
        await created.session.release();
        return;
      }
      session = created.session;
      activeBackend = created.backend;
      workerSelf.postMessage({
        type: 'READY',
        backend: activeBackend,
      });
    })().catch((err) => {
      initPromise = null;
      workerSelf.postMessage({
        type: 'ERROR',
        error:
          err instanceof Error
            ? err.message
            : 'Failed to initialize ArcFace ONNX worker.',
      });
      throw err;
    });
  }
  await initPromise;
}

function preprocessRgbaToNchw(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Float32Array {
  const area = width * height;
  const nchw = new Float32Array(3 * area);
  const gOffset = area;
  const bOffset = area * 2;

  for (let i = 0; i < area; i++) {
    const px = i * 4;
    // InsightFace ArcFace normalization: RGB in [-1, 1] via (px - 127.5) / 127.5.
    nchw[i] = (rgba[px] - 127.5) / 127.5;
    nchw[gOffset + i] = (rgba[px + 1] - 127.5) / 127.5;
    nchw[bOffset + i] = (rgba[px + 2] - 127.5) / 127.5;
  }

  return nchw;
}

function l2Normalize(vec: Float32Array): number[] {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    normSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(normSq) || 1;
  const out = new Array<number>(vec.length);
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i] / norm;
  }
  return out;
}

workerSelf.onmessage = async (event: MessageEvent<WorkerInMessage>) => {
  const data = event.data;

  if (data.type === 'INIT') {
    void ensureSessionReady();
    return;
  }

  if (data.type === 'DISPOSE') {
    isDisposed = true;
    try {
      await session?.release();
    } catch {
      // Ignore release errors.
    }
    session = null;
    initPromise = null;
    workerSelf.close();
    return;
  }

  if (data.type === 'EXTRACT') {
    if (isDisposed) return;
    const t0 = performance.now();
    try {
      await ensureSessionReady();
      if (!session || isDisposed) return;

      const w = data.width || FACE_INPUT_SIZE;
      const h = data.height || FACE_INPUT_SIZE;
      const rgba = new Uint8ClampedArray(data.rgbaBuffer);
      const nchw = preprocessRgbaToNchw(rgba, w, h);

      const inputTensor = new ort.Tensor('float32', nchw, [1, 3, h, w]);
      const inputName = session.inputNames[0];
      const outputs = await session.run({ [inputName]: inputTensor });
      const outputName = session.outputNames[0];
      const outputTensor = outputs[outputName];
      const embedding = l2Normalize(outputTensor.data as Float32Array);
      inputTensor.dispose();
      outputTensor.dispose();

      const inferenceMs = performance.now() - t0;
      workerSelf.postMessage({
        type: 'EMBEDDING_RESULT',
        requestId: data.requestId,
        embedding,
        inferenceMs,
        backend: activeBackend,
      });
    } catch (err) {
      workerSelf.postMessage({
        type: 'EXTRACT_ERROR',
        requestId: data.requestId,
        error:
          err instanceof Error
            ? err.message
            : 'Face embedding extraction failed.',
      });
    }
  }
};
