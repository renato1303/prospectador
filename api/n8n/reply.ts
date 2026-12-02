import crypto from 'crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  normalizeBrPhone,
  parseJsonBody,
  requireN8nContext,
  sanitizeIsoDate,
  sanitizeString,
} from '../_lib/n8n.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const ctx = requireN8nContext(req, res, 'POST');
  if (!ctx) return;

  try {
    const body = parseJsonBody(req);
    if (!body) {
      return res.status(400).json({ ok: false, error: 'JSON inválido no corpo da requisição.' });
    }

    const normalizedPhone = normalizeBrPhone(body.phone);
    if (!normalizedPhone) {
      return res.status(400).json({
        ok: false,
        error: 'Campo "phone" é obrigatório e deve conter dígitos.',
      });
    }

    const { supabase, userId } = ctx;

    const { data: existingRows, error: findErr } = await supabase
      .from('crm_leads')
      .select('*')
      .eq('user_id', userId)
      .eq('normalized_phone', normalizedPhone)
      .limit(1);

    if (findErr) {
      console.error('Error finding lead in /api/n8n/reply:', findErr);
      return res.status(500).json({ ok: false, error: 'Erro ao consultar lead no banco.' });
    }

    const existingLead = existingRows && existingRows.length > 0 ? existingRows[0] : null;
    if (!existingLead) {
      return res.status(404).json({ ok: false, error: 'lead_not_found' });
    }

    const nowIso = new Date().toISOString();
    const rawReceivedAt =
      typeof body.receivedAt === 'string' && body.receivedAt.trim() ? body.receivedAt.trim() : '';
    const receivedAtIso = sanitizeIsoDate(rawReceivedAt || nowIso);
    const replyMessage = sanitizeString(body.message, '(sem texto)', 1500);
    const replyDescription = `Respondeu via WhatsApp: ${replyMessage}`;

    const currentHistory: Array<Record<string, any>> = Array.isArray(existingLead.history)
      ? existingLead.history
      : [];

    // Avoid duplicate retries with the same receivedAt
    if (rawReceivedAt) {
      const alreadyLogged = currentHistory.some(
        (entry) =>
          entry &&
          entry.source === 'n8n_reply' &&
          (entry.sentAt === rawReceivedAt || entry.sentAt === receivedAtIso)
      );
      if (alreadyLogged) {
        return res.status(200).json({
          ok: true,
          leadId: existingLead.id,
          movedTo: null,
        });
      }
    }

    const shouldMove =
      existingLead.column_id === 'novo_lead' || existingLead.column_id === 'contatado';
    const movedTo: string | null = shouldMove ? 'respondeu' : null;
    const nextColumnId = movedTo || existingLead.column_id;

    const newEntries: Array<Record<string, any>> = [];
    if (movedTo) {
      newEntries.push({
        id: crypto.randomUUID(),
        timestamp: nowIso,
        type: 'column_change',
        description: 'Movido para a coluna: Respondeu',
        source: 'n8n_reply',
      });
    }
    newEntries.push({
      id: crypto.randomUUID(),
      timestamp: receivedAtIso,
      type: 'whatsapp',
      description: replyDescription,
      source: 'n8n_reply',
      sentAt: rawReceivedAt || receivedAtIso,
    });

    const mergedHistory = [...newEntries, ...currentHistory].slice(0, 500);

    const { error: updateErr } = await supabase
      .from('crm_leads')
      .update({
        column_id: nextColumnId,
        history: mergedHistory,
        updated_at: nowIso,
      })
      .eq('id', existingLead.id)
      .eq('user_id', userId);

    if (updateErr) {
      console.error('Error updating lead in /api/n8n/reply:', updateErr);
      return res.status(500).json({ ok: false, error: 'Erro ao atualizar lead no banco.' });
    }

    return res.status(200).json({
      ok: true,
      leadId: existingLead.id,
      movedTo,
    });
  } catch (error: any) {
    console.error('Unexpected error in /api/n8n/reply:', error);
    return res.status(500).json({ ok: false, error: 'Erro interno ao processar resposta.' });
  }
}
