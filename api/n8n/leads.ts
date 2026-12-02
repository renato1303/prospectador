import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  getQueryParam,
  hasNormalizedTag,
  normalizeBrPhone,
  requireN8nContext,
} from '../_lib/n8n.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const ctx = requireN8nContext(req, res, 'GET');
  if (!ctx) return;

  try {
    const { supabase, userId } = ctx;

    const columnId = getQueryParam(req, 'column') || 'novo_lead';
    const tagFilter = getQueryParam(req, 'tag');
    const rawLimitStr = getQueryParam(req, 'limit');
    const parsedLimit = rawLimitStr ? parseInt(rawLimitStr, 10) : 30;
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 100) : 30;

    const { data: rows, error: leadsErr } = await supabase
      .from('crm_leads')
      .select('id, name, phone, normalized_phone, segment, city, tags, created_at')
      .eq('user_id', userId)
      .eq('column_id', columnId)
      .order('created_at', { ascending: true });

    if (leadsErr) {
      console.error('Error loading leads in /api/n8n/leads:', leadsErr);
      return res.status(500).json({ ok: false, error: 'Erro ao consultar leads no banco.' });
    }

    const filtered = (rows || [])
      .filter((row: any) => {
        const digitsOnly = String(row.normalized_phone || row.phone || '').replace(/\D/g, '');
        if (!digitsOnly) return false;
        if (hasNormalizedTag(row.tags, 'Falha no envio')) return false;
        if (tagFilter && !hasNormalizedTag(row.tags, tagFilter)) return false;
        return true;
      })
      .slice(0, limit)
      .map((row: any) => ({
        id: String(row.id),
        name: String(row.name || ''),
        phone: normalizeBrPhone(row.normalized_phone || row.phone),
        segment: String(row.segment || ''),
        city: String(row.city || ''),
      }));

    return res.status(200).json({
      ok: true,
      count: filtered.length,
      leads: filtered,
    });
  } catch (error: any) {
    console.error('Unexpected error in /api/n8n/leads:', error);
    return res.status(500).json({ ok: false, error: 'Erro interno ao listar leads.' });
  }
}
