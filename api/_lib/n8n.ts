import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { VercelRequest, VercelResponse } from '@vercel/node';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let cachedSupabaseAdmin: SupabaseClient | null = null;

export function setJsonHeaders(res: VercelResponse): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
}

export function requireMethod(
  req: VercelRequest,
  res: VercelResponse,
  allowedMethod: 'GET' | 'POST'
): boolean {
  if (req.method !== allowedMethod) {
    res.setHeader('Allow', allowedMethod);
    res.status(405).json({ ok: false, error: 'method_not_allowed' });
    return false;
  }
  return true;
}

function constantTimeCompare(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function verifyApiKey(req: VercelRequest, res: VercelResponse): boolean {
  const expectedKey = (process.env.N8N_API_KEY || '').trim();
  const rawHeader = req.headers['x-api-key'];
  const providedKey = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader || '').trim();

  if (!expectedKey || !providedKey || !constantTimeCompare(providedKey, expectedKey)) {
    res.status(401).json({ ok: false, error: 'unauthorized' });
    return false;
  }

  return true;
}

export function getSupabaseAdmin(): SupabaseClient | null {
  const url = (process.env.SUPABASE_URL || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (!url || !serviceRoleKey) {
    return null;
  }

  if (!cachedSupabaseAdmin) {
    cachedSupabaseAdmin = createClient(url, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }

  return cachedSupabaseAdmin;
}

export function getOwnerUserId(): string | null {
  const userId = (process.env.N8N_USER_ID || '').trim();
  if (!userId || !UUID_REGEX.test(userId)) {
    return null;
  }
  return userId;
}

export interface N8nContext {
  supabase: SupabaseClient;
  userId: string;
}

export function requireN8nContext(
  req: VercelRequest,
  res: VercelResponse,
  allowedMethod: 'GET' | 'POST'
): N8nContext | null {
  setJsonHeaders(res);

  if (!requireMethod(req, res, allowedMethod)) {
    return null;
  }

  if (!verifyApiKey(req, res)) {
    return null;
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    res.status(500).json({
      ok: false,
      error: 'Supabase não configurado no servidor (defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY).',
    });
    return null;
  }

  const userId = getOwnerUserId();
  if (!userId) {
    res.status(500).json({
      ok: false,
      error: 'N8N_USER_ID ausente ou inválido (deve ser um UUID de usuário do Supabase).',
    });
    return null;
  }

  return { supabase, userId };
}

export function parseJsonBody(req: VercelRequest): Record<string, any> | null {
  if (req.body === undefined || req.body === null) {
    return {};
  }
  if (typeof req.body === 'string') {
    if (!req.body.trim()) return {};
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  if (typeof req.body === 'object' && !Array.isArray(req.body)) {
    return req.body as Record<string, any>;
  }
  return null;
}

export function getQueryParam(req: VercelRequest, key: string): string {
  const value = req.query?.[key];
  if (Array.isArray(value)) {
    return typeof value[0] === 'string' ? value[0].trim() : '';
  }
  return typeof value === 'string' ? value.trim() : '';
}

export function normalizeBrPhone(phone: unknown): string {
  if (typeof phone !== 'string' && typeof phone !== 'number') return '';
  const digits = String(phone).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length <= 11) {
    return '55' + digits;
  }
  return digits;
}

export function normalizeTagText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function hasNormalizedTag(tags: unknown, target: string): boolean {
  if (!Array.isArray(tags)) return false;
  const targetNorm = normalizeTagText(target);
  if (!targetNorm) return false;
  return tags.some((t) => normalizeTagText(t) === targetNorm);
}

export function sanitizeString(value: unknown, fallback = '', maxLen = 500): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

export function sanitizeIsoDate(value: unknown): string {
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return new Date().toISOString();
}
