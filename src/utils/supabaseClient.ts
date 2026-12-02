import { createClient, SupabaseClient } from '@supabase/supabase-js';

export interface PublicRuntimeConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseConfigured: boolean;
  appUrl: string;
  n8nConfigured: boolean;
}

let cachedConfig: PublicRuntimeConfig | null = null;
let cachedClient: SupabaseClient | null = null;
let initPromise: Promise<{ config: PublicRuntimeConfig; client: SupabaseClient | null }> | null = null;

async function fetchPublicConfig(): Promise<PublicRuntimeConfig> {
  const fallbackUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined) || '';
  const fallbackAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) || '';

  try {
    const res = await fetch('/api/public-config');
    if (res.ok) {
      const data = await res.json();
      const supabaseUrl = data.supabaseUrl || fallbackUrl;
      const supabaseAnonKey = data.supabaseAnonKey || fallbackAnonKey;
      return {
        supabaseUrl,
        supabaseAnonKey,
        supabaseConfigured: Boolean(supabaseUrl && supabaseAnonKey),
        appUrl: data.appUrl || window.location.origin,
        n8nConfigured: Boolean(data.n8nConfigured),
      };
    }
  } catch (err) {
    console.warn('Could not load /api/public-config, falling back to Vite env:', err);
  }

  return {
    supabaseUrl: fallbackUrl,
    supabaseAnonKey: fallbackAnonKey,
    supabaseConfigured: Boolean(fallbackUrl && fallbackAnonKey),
    appUrl: window.location.origin,
    n8nConfigured: false,
  };
}

export function initSupabase(): Promise<{ config: PublicRuntimeConfig; client: SupabaseClient | null }> {
  if (!initPromise) {
    initPromise = (async () => {
      const config = await fetchPublicConfig();
      cachedConfig = config;
      if (config.supabaseConfigured) {
        cachedClient = createClient(config.supabaseUrl, config.supabaseAnonKey, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
          },
          realtime: {
            params: {
              eventsPerSecond: 10,
            },
          },
        });
      }
      return { config, client: cachedClient };
    })();
  }
  return initPromise;
}

export function getSupabaseClient(): SupabaseClient | null {
  return cachedClient;
}

export function getCachedRuntimeConfig(): PublicRuntimeConfig | null {
  return cachedConfig;
}
