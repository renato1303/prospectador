import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import path from 'path';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

// Ensure all /api/* routes return JSON
app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Content-Type', 'application/json');
  next();
});

// Handle JSON parse & payload-too-large errors cleanly as JSON
app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith('/api')) {
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ ok: false, error: 'Payload excede o limite de 1 MB.' });
    }
    if (err instanceof SyntaxError && 'body' in err) {
      return res.status(400).json({ ok: false, error: 'JSON inválido no corpo da requisição.' });
    }
    console.error('Unhandled API middleware error:', err);
    return res.status(500).json({ ok: false, error: 'Erro interno do servidor.' });
  }
  return next(err);
});

const RATE_LIMIT_MSG = 'Limite gratuito do Gemini atingido. Aguarde cerca de 1 minuto e tente de novo.';

function is429(error: any): boolean {
  const msg = error?.message || error?.toString() || '';
  return (
    error?.status === 429 ||
    error?.statusCode === 429 ||
    msg.includes('429') ||
    msg.toLowerCase().includes('resource_exhausted') ||
    msg.toLowerCase().includes('quota')
  );
}

// =============================================================================
// Server-side Supabase Admin client (uses SUPABASE_SERVICE_ROLE_KEY)
// =============================================================================
let cachedAdminSupabase: SupabaseClient | null = null;

function getAdminSupabase(): SupabaseClient | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceRoleKey) {
    return null;
  }
  if (!cachedAdminSupabase) {
    cachedAdminSupabase = createClient(url, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return cachedAdminSupabase;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function resolveTargetUserId(supabase: SupabaseClient): Promise<string | null> {
  const envUserId = (process.env.N8N_USER_ID || '').trim();
  if (envUserId && UUID_REGEX.test(envUserId)) {
    return envUserId;
  }

  const { data: settingsRows, error: settingsErr } = await supabase
    .from('crm_settings')
    .select('user_id')
    .order('updated_at', { ascending: false })
    .limit(1);

  if (!settingsErr && settingsRows && settingsRows.length > 0 && settingsRows[0].user_id) {
    return settingsRows[0].user_id as string;
  }

  const { data: usersData, error: usersErr } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1 });
  if (!usersErr && usersData?.users && usersData.users.length > 0) {
    return usersData.users[0].id;
  }

  return null;
}

function normalizeBrPhone(phone: unknown): string {
  if (typeof phone !== 'string' && typeof phone !== 'number') return '';
  const digits = String(phone).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length <= 11) {
    return '55' + digits;
  }
  return digits;
}

function sanitizeString(value: unknown, fallback = '', maxLen = 500): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function sanitizeIsoDate(value: unknown): string {
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return new Date().toISOString();
}

function normalizeTagText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function hasNormalizedTag(tags: unknown, target: string): boolean {
  if (!Array.isArray(tags)) return false;
  const targetNorm = normalizeTagText(target);
  if (!targetNorm) return false;
  return tags.some((t) => normalizeTagText(t) === targetNorm);
}

// =============================================================================
// Public runtime config (safe browser keys only — never exposes private secrets)
// =============================================================================
app.get('/api/public-config', (req: Request, res: Response) => {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const supabaseAnonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const host = req.get('x-forwarded-host') || req.get('host') || '';
  const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
  const inferredUrl = host ? `${proto}://${host}` : '';
  const appUrl = (process.env.APP_URL || inferredUrl).replace(/\/+$/, '');

  return res.json({
    supabaseUrl,
    supabaseAnonKey,
    supabaseConfigured: Boolean(supabaseUrl && supabaseAnonKey),
    appUrl,
    n8nConfigured: Boolean((process.env.N8N_API_KEY || '').trim()),
  });
});

// =============================================================================
// n8n API Security Middleware: Rate Limit (60 req/min/IP) + Constant-Time API Key
// =============================================================================
const N8N_RATE_LIMIT_MAX = 60;
const N8N_RATE_LIMIT_WINDOW_MS = 60_000;
const n8nRateMap = new Map<string, { count: number; resetAt: number }>();

function n8nRateLimiter(req: Request, res: Response, next: NextFunction) {
  const now = Date.now();
  const ip = req.ip || req.socket.remoteAddress || 'unknown';

  // Opportunistic cleanup to keep memory bounded
  if (n8nRateMap.size > 500) {
    for (const [key, entry] of n8nRateMap.entries()) {
      if (entry.resetAt <= now) n8nRateMap.delete(key);
    }
  }

  let bucket = n8nRateMap.get(ip);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + N8N_RATE_LIMIT_WINDOW_MS };
    n8nRateMap.set(ip, bucket);
  }

  bucket.count += 1;
  const remaining = Math.max(0, N8N_RATE_LIMIT_MAX - bucket.count);
  res.setHeader('X-RateLimit-Limit', String(N8N_RATE_LIMIT_MAX));
  res.setHeader('X-RateLimit-Remaining', String(remaining));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

  if (bucket.count > N8N_RATE_LIMIT_MAX) {
    return res.status(429).json({
      ok: false,
      error: 'Limite de 60 requisições por minuto por IP excedido.',
    });
  }

  return next();
}

function constantTimeCompare(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function requireN8nApiKey(req: Request, res: Response, next: NextFunction) {
  const expectedKey = (process.env.N8N_API_KEY || '').trim();
  const providedHeader = req.headers['x-api-key'];
  const providedKey = typeof providedHeader === 'string' ? providedHeader.trim() : '';

  if (!expectedKey || !providedKey || !constantTimeCompare(providedKey, expectedKey)) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }

  return next();
}

app.use('/api/n8n', n8nRateLimiter, requireN8nApiKey);

// GET /api/n8n/health -> { ok: true }
app.get('/api/n8n/health', (_req: Request, res: Response) => {
  return res.json({ ok: true });
});

// GET /api/n8n/leads?column=novo_lead&tag=Anúncio&limit=30
app.get('/api/n8n/leads', async (req: Request, res: Response) => {
  try {
    const supabase = getAdminSupabase();
    if (!supabase) {
      return res.status(503).json({
        ok: false,
        error: 'Supabase não configurado no servidor (defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY).',
      });
    }

    const userId = await resolveTargetUserId(supabase);
    if (!userId) {
      return res.status(503).json({
        ok: false,
        error: 'Nenhum usuário CRM encontrado. Faça login no LeadSite ao menos uma vez ou defina N8N_USER_ID.',
      });
    }

    let columnId = typeof req.query.column === 'string' ? req.query.column.trim() : '';
    const tagFilter = typeof req.query.tag === 'string' ? req.query.tag.trim() : '';
    const rawLimit = typeof req.query.limit === 'string' ? parseInt(req.query.limit, 10) : 30;
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 30;

    if (!columnId) {
      const { data: colsData, error: colsErr } = await supabase
        .from('crm_columns')
        .select('id')
        .eq('user_id', userId)
        .order('sort_order', { ascending: true })
        .limit(1);

      if (colsErr) {
        console.error('Error loading columns in /api/n8n/leads:', colsErr);
        return res.status(500).json({ ok: false, error: 'Erro ao consultar colunas do CRM.' });
      }
      columnId = (colsData && colsData.length > 0 && colsData[0].id) ? String(colsData[0].id) : 'novo_lead';
    }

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
    return res.status(500).json({ ok: false, error: 'Erro interno ao listar leads para o n8n.' });
  }
});

// POST /api/n8n/contact
app.post('/api/n8n/contact', async (req: Request, res: Response) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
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

    const supabase = getAdminSupabase();
    if (!supabase) {
      return res.status(503).json({
        ok: false,
        error: 'Supabase não configurado no servidor (defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY).',
      });
    }

    const userId = await resolveTargetUserId(supabase);
    if (!userId) {
      return res.status(503).json({
        ok: false,
        error: 'Nenhum usuário CRM encontrado. Faça login no LeadSite ao menos uma vez ou defina N8N_USER_ID.',
      });
    }

    // Locate lead by leadId first; if not provided, locate by normalized phone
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
      return res.status(404).json({ ok: false, error: 'Lead não encontrado.' });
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

    // Idempotency: avoid duplicating if history already has an n8n entry with the same sentAt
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

    // Failure branch: status starts with "erro"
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
    return res.status(500).json({ ok: false, error: 'Erro interno ao processar contato do n8n.' });
  }
});

// POST /api/n8n/reply
app.post('/api/n8n/reply', async (req: Request, res: Response) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const normalizedPhone = normalizeBrPhone(body.phone);
    if (!normalizedPhone) {
      return res.status(400).json({ ok: false, error: 'Campo "phone" é obrigatório e deve conter dígitos.' });
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      return res.status(503).json({
        ok: false,
        error: 'Supabase não configurado no servidor (defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY).',
      });
    }

    const userId = await resolveTargetUserId(supabase);
    if (!userId) {
      return res.status(503).json({
        ok: false,
        error: 'Nenhum usuário CRM encontrado. Faça login no LeadSite ao menos uma vez ou defina N8N_USER_ID.',
      });
    }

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
      return res.status(404).json({ ok: false, error: 'Lead não encontrado.' });
    }

    const nowIso = new Date().toISOString();
    const rawReceivedAt = typeof body.receivedAt === 'string' && body.receivedAt.trim() ? body.receivedAt.trim() : '';
    const receivedAtIso = sanitizeIsoDate(rawReceivedAt || nowIso);
    const replyMessage = sanitizeString(body.message, '(sem texto)', 1500);
    const replyDescription = `Respondeu via WhatsApp: ${replyMessage}`;

    const currentHistory: Array<Record<string, any>> = Array.isArray(existingLead.history)
      ? existingLead.history
      : [];

    // Avoid duplicate retries with exact same receivedAt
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

    const shouldMove = existingLead.column_id === 'novo_lead' || existingLead.column_id === 'contatado';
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
    return res.status(500).json({ ok: false, error: 'Erro interno ao processar resposta do n8n.' });
  }
});

// =============================================================================
// Existing Gemini AI routes
// =============================================================================

// API route to analyze spreadsheet headers and sample data using Gemini
app.post('/api/analyze-spreadsheet', async (req: Request, res: Response) => {
  try {
    const { headers, sampleRows, apiKey } = req.body;
    const key = apiKey || process.env.GEMINI_API_KEY;

    if (!key) {
      return res.status(400).json({ error: 'Chave da API do Gemini não configurada.' });
    }

    const ai = new GoogleGenAI({ apiKey: key });
    const prompt = `Você é um analista de dados especialista em prospecção B2B e planilhas de leads.
Analise os cabeçalhos e as primeiras linhas de uma planilha enviada pelo usuário para entender o conteúdo, nicho/segmento das empresas, cidade/região e qualidade dos dados.

Cabeçalhos da planilha:
${JSON.stringify(headers)}

Amostra de dados (primeiras linhas):
${JSON.stringify(sampleRows)}

Responda estritamente em formato JSON válido, sem markdown e sem blocos de código, contendo exatamente estas chaves:
{
  "summary": "Resumo breve de 2 frases sobre o que a planilha contém (nicho, região, tipo de dados)",
  "detectedSegment": "Segmento ou nicho provável das empresas",
  "detectedCity": "Cidade ou região provável",
  "dataQuality": "Avaliação curta da qualidade dos dados",
  "suggestedMapping": {
    "name": "nome exato do cabeçalho na planilha para Nome da Empresa (ou string vazia)",
    "phone": "nome exato do cabeçalho para Telefone (ou string vazia)",
    "website": "nome exato do cabeçalho para Site (ou string vazia)",
    "address": "nome exato do cabeçalho para Endereço (ou string vazia)",
    "city": "nome exato do cabeçalho para Cidade (ou string vazia)",
    "category": "nome exato do cabeçalho para Categoria (ou string vazia)"
  }
}`;

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
    });

    const rawText = (response.text || '{}').trim();
    const cleanedText = rawText.replace(/```json/g, '').replace(/```/g, '').trim();
    const analysis = JSON.parse(cleanedText);
    return res.json(analysis);
  } catch (error: any) {
    console.error('Spreadsheet analysis error:', error);
    if (is429(error)) {
      return res.status(429).json({ error: RATE_LIMIT_MSG });
    }
    return res.status(500).json({ error: error.message || 'Erro ao analisar planilha com IA' });
  }
});

// API route for AI Sales Pitch generation
app.post('/api/ai-pitch', async (req: Request, res: Response) => {
  try {
    const { businessName, segment, city, address, rating, reviewsCount, websiteStatus, apiKey } = req.body;
    const key = apiKey || process.env.GEMINI_API_KEY;

    if (!key) {
      return res.status(400).json({ error: 'Chave da API do Gemini não configurada.' });
    }

    const ai = new GoogleGenAI({ apiKey: key });

    const statusDesc =
      websiteStatus === 'no_website'
        ? 'Não possui nenhum site'
        : websiteStatus === 'social_only'
        ? 'Possui apenas redes sociais (Instagram/Facebook/etc)'
        : 'Já possui um site próprio na internet';

    const prompt = `Você é um especialista em vendas B2B e desenvolvimento web de alta conversão.
Crie uma mensagem de abordagem persuasiva, amigável e profissional para o WhatsApp oferecendo serviços web para a seguinte empresa local:

- Nome da Empresa: ${businessName}
- Segmento: ${segment}
- Cidade: ${city}
- Endereço: ${address}
- Nota no Google: ${rating || 'N/A'} (${reviewsCount || 0} avaliações)
- Situação atual na internet: ${statusDesc}

Instruções para a mensagem:
1. Comece cumprimentando pelo nome da empresa de forma cordial.
2. Destaque um elogio genuíno baseado na relevância local.
3. Se a empresa NÃO tem site ou usa SÓ rede social: aponte a oportunidade de ter um site profissional próprio que aparece no Google quando buscam por ${segment} em ${city}.
4. Se a empresa JÁ POSSUI site: a abordagem deve ser focada em melhorias (ex: velocidade de carregamento, design mobile mais moderno, otimização de SEO local para atrair mais clientes). NUNCA diga que eles não têm site.
5. Finalize com uma chamada para ação leve e de baixa fricção (perguntando se pode conversar 5 minutos).
6. Escreva em Português do Brasil natural, com espaçamento adequado para leitura no WhatsApp e emojis moderados. Não inclua placeholders, escreva a mensagem pronta para uso.`;

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
    });

    return res.json({ pitch: response.text });
  } catch (error: any) {
    console.error('AI Pitch generation error:', error);
    if (is429(error)) {
      return res.status(429).json({ error: RATE_LIMIT_MSG });
    }
    return res.status(500).json({ error: error.message || 'Erro ao gerar pitch com IA' });
  }
});

// Catch-all API error handler to always return JSON
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ ok: false, error: 'Endpoint da API não encontrado.' });
});

// Vite middleware integration for development / static serving in production
async function setupVite() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }
}

function resolvePort(): number {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port' && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    } else if (args[i].startsWith('--port=')) {
      const parsed = Number(args[i].slice('--port='.length));
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  if (process.env.NODE_ENV === 'production') {
    const envPort = Number(process.env.PORT);
    if (Number.isFinite(envPort) && envPort > 0) return envPort;
  }
  return 3000;
}

setupVite().then(() => {
  const PORT = resolvePort();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
});

