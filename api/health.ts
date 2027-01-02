import type { VercelRequest, VercelResponse } from '@vercel/node';

function getSupabaseEnv(): { url: string; key: string } | null {
  const url = (
    process.env.VITE_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.SUPABASE_URL
  )?.trim();

  const key = (
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY
  )?.trim();

  if (!url || !key) return null;
  return { url: url.replace(/\/+$/, ''), key };
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Method not allowed. Use GET.' });
    return;
  }

  const supabase = getSupabaseEnv();
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const geminiModel =
    process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';

  let supabaseAuthReachable: boolean | null = null;
  let supabaseTablesReady: Record<string, boolean> | null = null;

  const checkDb =
    req.url?.includes('check=db') ||
    (req.query && req.query.check === 'db');

  if (checkDb && supabase) {
    try {
      const authRes = await fetch(`${supabase.url}/auth/v1/settings`, {
        headers: { apikey: supabase.key },
      });
      supabaseAuthReachable = authRes.ok;

      const tables = [
        'profiles',
        'contacts',
        'contact_biometrics',
        'google_sync_metadata',
        'user_preferences',
      ];
      const results: Record<string, boolean> = {};
      await Promise.all(
        tables.map(async (table) => {
          const r = await fetch(
            `${supabase.url}/rest/v1/${table}?select=*&limit=0`,
            {
              headers: {
                apikey: supabase.key,
                Authorization: `Bearer ${supabase.key}`,
              },
            }
          );
          // 200 or 401/403 means table exists in schema cache; 404 PGRST205 means missing
          results[table] = r.status !== 404;
        })
      );
      supabaseTablesReady = results;
    } catch {
      supabaseAuthReachable = false;
    }
  }

  res.status(200).json({
    ok: true,
    geminiConfigured,
    geminiModel,
    supabaseConfigured: Boolean(supabase),
    supabaseAuthReachable,
    supabaseTablesReady,
  });
}
