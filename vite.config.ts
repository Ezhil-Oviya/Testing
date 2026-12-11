import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

function devDescribeApiPlugin(mode: string): Plugin {
  return {
    name: 'sightmate-dev-api',
    apply: 'serve',
    configureServer(server) {
      const env = loadEnv(mode, process.cwd(), '');
      if (env.GEMINI_API_KEY && !process.env.GEMINI_API_KEY) {
        process.env.GEMINI_API_KEY = env.GEMINI_API_KEY;
      }
      if (env.GEMINI_MODEL && !process.env.GEMINI_MODEL) {
        process.env.GEMINI_MODEL = env.GEMINI_MODEL;
      }

      server.middlewares.use(
        '/api/describe',
        async (req: IncomingMessage, res: ServerResponse) => {
          try {
            const chunks: Buffer[] = [];
            for await (const chunk of req) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            }
            const rawBody = Buffer.concat(chunks).toString('utf-8');

            const mod = await server.ssrLoadModule('/api/describe.ts');
            const handler = mod.default as (
              vercelReq: unknown,
              vercelRes: unknown
            ) => Promise<void>;

            const fakeReq = {
              method: req.method,
              headers: req.headers,
              body: rawBody || undefined,
            };

            const fakeRes = {
              statusCode: 200,
              setHeader(name: string, value: string) {
                res.setHeader(name, value);
                return this;
              },
              status(code: number) {
                this.statusCode = code;
                res.statusCode = code;
                return this;
              },
              json(payload: unknown) {
                if (!res.headersSent) {
                  res.setHeader('Content-Type', 'application/json; charset=utf-8');
                }
                res.end(JSON.stringify(payload));
                return this;
              },
            };

            await handler(fakeReq, fakeRes);
          } catch (err) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                error:
                  err instanceof Error
                    ? err.message
                    : 'Local API middleware error.',
              })
            );
          }
        }
      );
    },
  };
}

export default defineConfig(({ mode }) => {
  const hasLocalWasm = fs.existsSync(
    path.resolve(__dirname, 'public', 'mediapipe', 'wasm', 'vision_wasm_internal.wasm')
  );

  return {
    worker: {
      format: 'es',
    },
    build: {
      chunkSizeWarningLimit: 3200,
      rollupOptions: {
        output: {
          manualChunks: {
            'react-vendor': ['react', 'react-dom', 'lucide-react'],
            'tfjs-vendor': [
              '@tensorflow/tfjs',
              '@tensorflow/tfjs-backend-webgpu',
              '@tensorflow/tfjs-backend-wasm',
              '@tensorflow-models/coco-ssd',
            ],
            'mediapipe-vendor': ['@mediapipe/tasks-vision'],
          },
        },
      },
    },
    plugins: [
      react(),
      tailwindcss(),
      devDescribeApiPlugin(mode),
      VitePWA({
        registerType: 'autoUpdate',
        manifest: false,
        injectRegister: 'auto',
        devOptions: {
          enabled: false,
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest}'],
          globIgnores: ['**/mediapipe/wasm/**', '**/tfjs-wasm/**', '**/ort-wasm/**'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//],
          runtimeCaching: [
            {
              // Never cache private camera images or AI API responses
              urlPattern: /\/api\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /\/ort-wasm\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'sightmate-ort-wasm-v1',
                expiration: {
                  maxEntries: 12,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /\/tfjs-wasm\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'sightmate-tfjs-wasm-v1',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            ...(hasLocalWasm
              ? [
                  {
                    urlPattern: /\/mediapipe\/wasm\/.*/i,
                    handler: 'CacheFirst' as const,
                    options: {
                      cacheName: 'sightmate-mediapipe-wasm-v1',
                      expiration: {
                        maxEntries: 10,
                        maxAgeSeconds: 60 * 60 * 24 * 30,
                      },
                      cacheableResponse: {
                        statuses: [0, 200],
                      },
                    },
                  },
                ]
              : []),
            {
              urlPattern:
                /^https:\/\/(storage\.googleapis\.com\/(mediapipe-models|tfjs-models)|tfhub\.dev|www\.kaggle\.com|cdn\.jsdelivr\.net\/npm\/@mediapipe\/tasks-vision|huggingface\.co|cdn-lfs.*\.hf\.co)\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'sightmate-ml-models-v1',
                expiration: {
                  maxEntries: 40,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
      }),
    ],
  };
});
