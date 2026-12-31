import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  checkSupabaseLive,
  loadEnvLocal,
  resolveSupabaseEnv,
} from './check-supabase.mjs';

const args = new Set(process.argv.slice(2));
const shouldDeploy = args.has('--deploy');
const cwd = process.cwd();
const isWindows = process.platform === 'win32';
const npxCmd = isWindows ? 'npx.cmd' : 'npx';

function runCmd(cmd, cmdArgs, options = {}) {
  const res = spawnSync(cmd, cmdArgs, {
    cwd,
    encoding: 'utf8',
    shell: isWindows,
    ...options,
  });
  return res;
}

function hasSupabaseAuth(env) {
  if (env.SUPABASE_ACCESS_TOKEN?.trim()) return true;
  const tokenFile = path.join(os.homedir(), '.supabase', 'access-token');
  if (fs.existsSync(tokenFile)) return true;

  // On Windows/macOS, `supabase login` stores the token in the OS keyring rather than a file.
  const probe = runCmd(
    npxCmd,
    ['--yes', 'supabase', 'projects', 'list', '--output', 'json'],
    { env, stdio: 'pipe' }
  );
  return probe.status === 0;
}

function hasVercelAuth(env) {
  if (env.VERCEL_TOKEN?.trim()) return true;
  const winRoamingAuth = path.join(
    process.env.APPDATA || '',
    'com.vercel.cli',
    'Data',
    'auth.json'
  );
  const winLocalAuth = path.join(
    process.env.LOCALAPPDATA || '',
    'com.vercel.cli',
    'Data',
    'auth.json'
  );
  const unixAuth = path.join(
    os.homedir(),
    '.local',
    'share',
    'com.vercel.cli',
    'auth.json'
  );
  const homeAuth = path.join(os.homedir(), '.vercel', 'auth.json');
  if (
    fs.existsSync(winRoamingAuth) ||
    fs.existsSync(winLocalAuth) ||
    fs.existsSync(unixAuth) ||
    fs.existsSync(homeAuth)
  ) {
    return true;
  }

  // Fallback for Vercel CLI v54+ when auth is stored outside legacy paths.
  const probe = runCmd(
    npxCmd,
    ['--yes', 'vercel', 'whoami', '--non-interactive'],
    { input: '', env, stdio: 'pipe' }
  );
  return probe.status === 0;
}

async function main() {
  const env = loadEnvLocal(cwd);
  const supabase = resolveSupabaseEnv(env);
  if (!supabase) {
    console.error(
      '[sightmate] Missing Supabase credentials in .env.local (VITE_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL and publishable key).'
    );
    process.exit(1);
  }

  console.log(`[sightmate] Detected Supabase project: ${supabase.projectRef}`);

  // 1. Check live Supabase tables; push migrations automatically if Supabase CLI is authenticated.
  let report = await checkSupabaseLive(supabase);
  console.log(
    `[sightmate] Supabase Auth reachable: ${report.authReachable} | Schema ready: ${report.allTablesExist}`
  );

  if (!report.allTablesExist) {
    if (hasSupabaseAuth(env) && supabase.projectRef) {
      console.log('[sightmate] Linking Supabase project and pushing migration...');
      const linkArgs = [
        '--yes',
        'supabase',
        'link',
        '--project-ref',
        supabase.projectRef,
        '--yes',
      ];
      if (env.SUPABASE_DB_PASSWORD?.trim()) {
        linkArgs.push('--password', env.SUPABASE_DB_PASSWORD.trim());
      }
      const linkRes = runCmd(npxCmd, linkArgs, {
        input: '',
        stdio: ['pipe', 'inherit', 'inherit'],
        env,
      });
      if (linkRes.status === 0) {
        const pushRes = runCmd(
          npxCmd,
          ['--yes', 'supabase', 'db', 'push', '--remote', '--yes'],
          { input: '', stdio: ['pipe', 'inherit', 'inherit'], env }
        );
        if (pushRes.status === 0) {
          report = await checkSupabaseLive(supabase);
        }
      }
    } else {
      console.log(
        '[sightmate] Action needed for Supabase DB: run `npx supabase login` + `npm run setup:cloud` OR paste supabase/migrations/0001_sightmate_contacts.sql into the Supabase SQL Editor.'
      );
    }
  }

  // 2. Link Vercel & sync all env variables non-interactively when Vercel auth is present.
  if (hasVercelAuth(env)) {
    const tokenArgs = env.VERCEL_TOKEN?.trim()
      ? ['--token', env.VERCEL_TOKEN.trim()]
      : [];

    let linkedOk = fs.existsSync(path.join(cwd, '.vercel', 'project.json'));
    if (!linkedOk) {
      console.log('[sightmate] Linking Vercel project...');
      const projectName = env.VERCEL_PROJECT_ID?.trim() || 'sightmate';
      const linkRes = runCmd(
        npxCmd,
        ['--yes', 'vercel', 'link', '--project', projectName, '--yes', '--non-interactive', ...tokenArgs],
        { input: '', stdio: ['pipe', 'inherit', 'inherit'], env }
      );
      linkedOk = linkRes.status === 0;
    } else {
      console.log('[sightmate] Using linked Vercel project (.vercel/project.json).');
    }

    if (linkedOk) {
      const envEntries = [
        ['VITE_SUPABASE_URL', supabase.url],
        ['VITE_SUPABASE_PUBLISHABLE_KEY', supabase.key],
        ['NEXT_PUBLIC_SUPABASE_URL', supabase.url],
        ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', supabase.key],
      ];

      if (env.GEMINI_API_KEY?.trim()) {
        envEntries.push(['GEMINI_API_KEY', env.GEMINI_API_KEY.trim()]);
      }
      if (env.GEMINI_MODEL?.trim()) {
        envEntries.push(['GEMINI_MODEL', env.GEMINI_MODEL.trim()]);
      }

      for (const targetEnv of ['production', 'development', 'preview']) {
        for (const [name, value] of envEntries) {
          const safeValue = isWindows && /[\s"&|<>^]/.test(value)
            ? `"${value.replace(/"/g, '\\"')}"`
            : value;
          const isPreview = targetEnv === 'preview';
          const envRes = runCmd(
            npxCmd,
            [
              '--yes',
              'vercel',
              'env',
              'add',
              name,
              targetEnv,
              '--value',
              safeValue,
              '--force',
              '--yes',
              '--non-interactive',
              ...tokenArgs,
            ],
            {
              input: '',
              stdio: isPreview ? 'pipe' : ['pipe', 'inherit', 'inherit'],
              env,
            }
          );
          if (envRes.status !== 0) {
            if (isPreview) {
              console.log(
                `[sightmate] Skipped non-interactive preview env for ${name} (Vercel CLI 54 requires a branch argument for preview in non-interactive mode; production & development are synced).`
              );
              break;
            }
            console.error(`[sightmate] Failed to set Vercel env ${name} (${targetEnv}).`);
            process.exit(envRes.status ?? 1);
          }
        }
      }
      console.log('[sightmate] Synced Supabase & Gemini environment variables to Vercel.');

      if (shouldDeploy) {
        console.log('[sightmate] Deploying production build to Vercel...');
        const deployRes = runCmd(
          npxCmd,
          ['--yes', 'vercel', '--prod', '--yes', '--non-interactive', ...tokenArgs],
          { input: '', stdio: ['pipe', 'inherit', 'inherit'], env }
        );
        if (deployRes.status !== 0) {
          process.exit(deployRes.status ?? 1);
        }
      }
    }
  } else {
    console.log(
      '[sightmate] Action needed for Vercel: run `npx vercel login` once (or set VERCEL_TOKEN), then run `npm run deploy:cloud`.'
    );
  }
}

main().catch((err) => {
  console.error('[sightmate] Setup failed:', err.message);
  process.exit(1);
});
