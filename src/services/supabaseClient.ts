import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;

function readSupabaseConfig(): { url: string; key: string } | null {
  const rawUrl = (
    import.meta.env?.VITE_SUPABASE_URL ||
    import.meta.env?.NEXT_PUBLIC_SUPABASE_URL
  )?.trim();

  const key = (
    import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY ||
    import.meta.env?.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    import.meta.env?.VITE_SUPABASE_ANON_KEY ||
    import.meta.env?.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();

  if (!rawUrl || !key) {
    return null;
  }

  return {
    url: rawUrl.replace(/\/+$/, ''),
    key,
  };
}

export function isSupabaseConfigured(): boolean {
  return readSupabaseConfig() !== null;
}

/**
 * Returns the shared Supabase browser client if VITE_SUPABASE_* or NEXT_PUBLIC_SUPABASE_*
 * URL and publishable/anon key are configured; otherwise returns null (local fallback).
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (cachedClient) return cachedClient;
  const config = readSupabaseConfig();
  if (!config) return null;

  cachedClient = createClient(config.url, config.key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  return cachedClient;
}
