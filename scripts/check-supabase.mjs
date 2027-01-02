import fs from 'node:fs';
import path from 'node:path';

export function loadEnvLocal(cwd = process.cwd()) {
  const out = { ...process.env };
  for (const name of ['.env', '.env.local']) {
    const file = path.join(cwd, name);
    if (!fs.existsSync(file)) continue;
    const raw = fs.readFileSync(file, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!out[key]) {
        out[key] = val;
      }
    }
  }
  return out;
}

export function resolveSupabaseEnv(env) {
  const url = (
    env.VITE_SUPABASE_URL ||
    env.NEXT_PUBLIC_SUPABASE_URL ||
    env.SUPABASE_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');

  const key = (
    env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    env.VITE_SUPABASE_ANON_KEY ||
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    env.SUPABASE_ANON_KEY ||
    ''
  ).trim();

  if (!url || !key) return null;

  let projectRef = null;
  try {
    const host = new URL(url).hostname;
    projectRef = host.split('.')[0] || null;
  } catch {
    projectRef = null;
  }

  return { url, key, projectRef };
}

async function fetchWithRetry(url, init, retries = 2) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fetch(url, init);
    } catch (err) {
      lastErr = err;
      if (i < retries) {
        await new Promise((r) => setTimeout(r, 400 * (i + 1)));
      }
    }
  }
  throw lastErr;
}

export async function checkSupabaseLive(supabase) {
  const authRes = await fetchWithRetry(`${supabase.url}/auth/v1/settings`, {
    headers: { apikey: supabase.key },
  });

  const tables = [
    'profiles',
    'contacts',
    'contact_biometrics',
    'google_sync_metadata',
    'user_preferences',
  ];
  const tableStatus = {};

  for (const table of tables) {
    const res = await fetchWithRetry(
      `${supabase.url}/rest/v1/${table}?select=*&limit=0`,
      {
        headers: {
          apikey: supabase.key,
          Authorization: `Bearer ${supabase.key}`,
        },
      }
    );
    tableStatus[table] = {
      status: res.status,
      exists: res.status !== 404,
    };
  }

  const allTablesExist = tables.every((t) => tableStatus[t].exists);
  return {
    authReachable: authRes.ok,
    authStatus: authRes.status,
    allTablesExist,
    tableStatus,
  };
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('check-supabase.mjs')) {
  const env = loadEnvLocal();
  const supabase = resolveSupabaseEnv(env);
  if (!supabase) {
    console.error('[sightmate] Supabase URL/Key not found in .env.local or environment.');
    process.exit(1);
  }

  checkSupabaseLive(supabase)
    .then((report) => {
      console.log(
        JSON.stringify(
          {
            projectRef: supabase.projectRef,
            ...report,
          },
          null,
          2
        )
      );
      if (!report.authReachable || !report.allTablesExist) {
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error('[sightmate] Supabase connectivity check failed:', err.message);
      process.exit(1);
    });
}
