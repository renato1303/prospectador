import crypto from 'crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  hasNormalizedTag,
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

    const { supabase, userId } = ctx;

    const statusRaw = sanitizeString(body.status, '', 160);
    const statusLower = statusRaw.toLowerCase();
    const isSent = statusLower === 'enviado';
    const isError = statusLower.startsWith('erro');

    const leadIdInput = sanitizeString(body.leadId, '', 120);
    const normalizedPhone = normalizeBrPhone(body.phone);

    if (!leadIdInput && !normalizedPhone) {
      return res.status(400).json({
        ok: false,
        error: 'Informe "leadId" ou "phone" (com dígitos) para localizar o lead.',
      });
    }

    let existingLead: any = null;

    if (leadIdInput) {
      const { data: rowsById, error: findByIdErr } = await supabase
        .from('crm_leads')
        .select('*')
        .eq('user_id', userId)
        .eq('id', leadIdInput)
        .limit(1);

      if (findByIdErr) {
        console.error('Error finding lead by id in /api/n8n/contact:', findByIdErr);
        return res.status(500).json({ ok: false, error: 'Erro ao consultar lead no banco.' });
      }
      existingLead = rowsById && rowsById.length > 0 ? rowsById[0] : null;
    } else if (normalizedPhone) {
      const { data: rowsByPhone, error: findByPhoneErr } = await supabase
        .from('crm_leads')
        .select('*')
        .eq('user_id', userId)
        .eq('normalized_phone', normalizedPhone)
        .limit(1);

      if (findByPhoneErr) {
        console.error('Error finding lead by phone in /api/n8n/contact:', findByPhoneErr);
        return res.status(500).json({ ok: false, error: 'Erro ao consultar lead no banco.' });
      }
      existingLead = rowsByPhone && rowsByPhone.length > 0 ? rowsByPhone[0] : null;
    }

    if (!existingLead) {
      return res.status(404).json({ ok: false, error: 'lead_not_found' });
    }

    if (!isSent && !isError) {
      return res.status(200).json({
        ok: true,
        leadId: existingLead.id,
        movedTo: null,
        ignored: true,
      });
    }

    const nowIso = new Date().toISOString();
    const rawSentAt = typeof body.sentAt === 'string' && body.sentAt.trim() ? body.sentAt.trim() : '';
    const sentAtIso = sanitizeIsoDate(rawSentAt || nowIso);
    const idempotencyKey = rawSentAt || sentAtIso;

    const currentHistory: Array<Record<string, any>> = Array.isArray(existingLead.history)
      ? existingLead.history
      : [];

    // Idempotency: avoid duplicating history entries with the same sentAt
    if (rawSentAt) {
      const alreadyLogged = currentHistory.some(
        (entry) =>
          entry &&
          entry.source === 'n8n' &&
          (entry.sentAt === rawSentAt || entry.sentAt === sentAtIso || entry.timestamp === sentAtIso)
      );
      if (alreadyLogged) {
        return res.status(200).json({
          ok: true,
          leadId: existingLead.id,
          movedTo: null,
        });
      }
    }

    if (isSent) {
      const messageSnippet = sanitizeString(body.message, '', 300);
      const whatsappDescription = messageSnippet
        ? `Mensagem de boas-vindas enviada via n8n: ${messageSnippet}`
        : 'Mensagem de boas-vindas enviada via n8n';

      const shouldMove = existingLead.column_id === 'novo_lead';
      const movedTo: string | null = shouldMove ? 'contatado' : null;
      const nextColumnId = movedTo || existingLead.column_id;

      const newEntries: Array<Record<string, any>> = [];
      if (movedTo) {
        newEntries.push({
          id: crypto.randomUUID(),
          timestamp: nowIso,
          type: 'column_change',
          description: 'Movido para a coluna: Contatado',
          source: 'n8n',
        });
      }
      newEntries.push({
        id: crypto.randomUUID(),
        timestamp: sentAtIso,
        type: 'whatsapp',
        description: whatsappDescription,
        source: 'n8n',
        sentAt: idempotencyKey,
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
        console.error('Error updating lead in /api/n8n/contact (enviado):', updateErr);
        return res.status(500).json({ ok: false, error: 'Erro ao atualizar lead no banco.' });
      }

      return res.status(200).json({
        ok: true,
        leadId: existingLead.id,
        movedTo,
      });
    }

    // Error branch: status starts with "erro"
    const statusSuffix = statusRaw.replace(/^erro\s*[:\-]?\s*/i, '').trim();
    const reason =
      sanitizeString(body.reason, '', 300) ||
      sanitizeString(body.error, '', 300) ||
      sanitizeString(body.message, '', 300) ||
      statusSuffix ||
      'Erro no envio';

    const existingTags: string[] = Array.isArray(existingLead.tags) ? existingLead.tags : [];
    const nextTags = hasNormalizedTag(existingTags, 'Falha no envio')
      ? existingTags
      : [...existingTags, 'Falha no envio'].slice(0, 30);

    const failureEntry = {
      id: crypto.randomUUID(),
      timestamp: sentAtIso,
      type: 'whatsapp',
      description: `Falha no envio via n8n: ${reason}`,
      source: 'n8n',
      sentAt: idempotencyKey,
    };

    const mergedHistory = [failureEntry, ...currentHistory].slice(0, 500);

    const { error: updateErr } = await supabase
      .from('crm_leads')
      .update({
        tags: nextTags,
        history: mergedHistory,
        updated_at: nowIso,
      })
      .eq('id', existingLead.id)
      .eq('user_id', userId);

    if (updateErr) {
      console.error('Error updating lead in /api/n8n/contact (erro):', updateErr);
      return res.status(500).json({ ok: false, error: 'Erro ao atualizar lead no banco.' });
    }

    return res.status(200).json({
      ok: true,
      leadId: existingLead.id,
      movedTo: null,
    });
  } catch (error: any) {
    console.error('Unexpected error in /api/n8n/contact:', error);
    return res.status(500).json({ ok: false, error: 'Erro interno ao processar contato.' });
  }
}
