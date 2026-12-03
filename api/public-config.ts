import type { VercelRequest, VercelResponse } from '@vercel/node';

// Exposes ONLY public browser-safe configuration (never service_role or N8N_API_KEY)
export default function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'method_not_allowed' });
  }

  const supabaseUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
  const supabaseAnonKey = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
  const proto = (req.headers['x-forwarded-proto'] || 'https') as string;
  const inferredUrl = host ? `${proto}://${host}` : '';
  const appUrl = (process.env.APP_URL || inferredUrl).replace(/\/+$/, '');

  return res.status(200).json({
    supabaseUrl,
    supabaseAnonKey,
    supabaseConfigured: Boolean(supabaseUrl && supabaseAnonKey),
    appUrl,
    n8nConfigured: Boolean((process.env.N8N_API_KEY || '').trim()),
  });
}
