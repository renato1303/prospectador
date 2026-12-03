import { SupabaseClient } from '@supabase/supabase-js';
import { AppSettings, Interaction, KanbanColumn, Lead, SearchQuery, WebsiteStatus } from '../types';
import { DEFAULT_COLUMNS, DEFAULT_SETTINGS } from './storage';
import { DEFAULT_LEAD_TAG, ensureLeadTag, hasTagInsensitive, normalizeBrPhone } from './status';

export interface CrmLeadRow {
  id: string;
  user_id: string;
  place_id?: string | null;
  name: string;
  segment: string;
  city: string;
  address: string;
  phone: string;
  normalized_phone: string;
  international_phone_number?: string | null;
  rating: number;
  user_rating_count: number;
  google_maps_uri: string;
  website_uri: string;
  status: string;
  column_id: string;
  tags: string[] | null;
  notes: string;
  deal_value: number;
  next_follow_up?: string | null;
  loss_reason?: string | null;
  history: Interaction[] | null;
  created_at: string;
  updated_at: string;
}

export interface CrmColumnRow {
  user_id: string;
  id: string;
  title: string;
  color: string;
  sort_order: number;
}

export interface CrmSearchRow {
  id: string;
  user_id: string;
  segment: string;
  city: string;
  neighborhoods: string[] | null;
  timestamp: string;
  total_found: number;
  total_no_website: number;
}

export interface CrmSettingsRow {
  user_id: string;
  email?: string | null;
  google_places_api_key: string;
  gemini_api_key: string;
  whatsapp_template: string;
  whatsapp_template_social: string;
  whatsapp_template_site: string;
  theme: 'light' | 'dark';
  updated_at?: string;
}

function normalizeStatus(status?: string): WebsiteStatus {
  if (status === 'social_only' || status === 'has_website') return status;
  return 'no_website';
}

export function rowToLead(row: CrmLeadRow): Lead {
  return {
    id: row.id,
    placeId: row.place_id || undefined,
    name: row.name,
    segment: row.segment || 'Comércio',
    city: row.city || 'Não informada',
    address: row.address || '',
    phone: row.phone || '',
    internationalPhoneNumber: row.international_phone_number || undefined,
    rating: Number(row.rating) || 0,
    userRatingCount: Number(row.user_rating_count) || 0,
    googleMapsUri: row.google_maps_uri || '',
    websiteUri: row.website_uri || '',
    status: normalizeStatus(row.status),
    columnId: row.column_id || 'novo_lead',
    tags: Array.isArray(row.tags) ? row.tags : [],
    notes: row.notes || '',
    dealValue: Number(row.deal_value) || 0,
    nextFollowUp: row.next_follow_up || undefined,
    lossReason: row.loss_reason || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    history: Array.isArray(row.history) ? row.history : [],
  };
}

export function leadToRow(lead: Lead, userId: string): CrmLeadRow {
  return {
    id: lead.id,
    user_id: userId,
    place_id: lead.placeId || null,
    name: lead.name,
    segment: lead.segment || 'Comércio',
    city: lead.city || 'Não informada',
    address: lead.address || '',
    phone: lead.phone || '',
    normalized_phone: normalizeBrPhone(lead.phone),
    international_phone_number: lead.internationalPhoneNumber || null,
    rating: Number(lead.rating) || 0,
    user_rating_count: Number(lead.userRatingCount) || 0,
    google_maps_uri: lead.googleMapsUri || '',
    website_uri: lead.websiteUri || '',
    status: normalizeStatus(lead.status),
    column_id: lead.columnId || 'novo_lead',
    tags: ensureLeadTag(lead.tags, DEFAULT_LEAD_TAG),
    notes: lead.notes || '',
    deal_value: Number(lead.dealValue) || 0,
    next_follow_up: lead.nextFollowUp || null,
    loss_reason: lead.lossReason || null,
    history: Array.isArray(lead.history) ? lead.history : [],
    created_at: lead.createdAt || new Date().toISOString(),
    updated_at: lead.updatedAt || new Date().toISOString(),
  };
}

export function rowToColumn(row: CrmColumnRow): KanbanColumn {
  return {
    id: row.id,
    title: row.title,
    color: row.color,
    order: row.sort_order,
  };
}

export function columnToRow(col: KanbanColumn, userId: string, idx: number): CrmColumnRow {
  return {
    user_id: userId,
    id: col.id,
    title: col.title,
    color: col.color,
    sort_order: typeof col.order === 'number' ? col.order : idx,
  };
}

export function rowToSearch(row: CrmSearchRow): SearchQuery {
  return {
    id: row.id,
    segment: row.segment,
    city: row.city,
    neighborhoods: Array.isArray(row.neighborhoods) ? row.neighborhoods : [],
    timestamp: row.timestamp,
    totalFound: Number(row.total_found) || 0,
    totalNoWebsite: Number(row.total_no_website) || 0,
  };
}

export function searchToRow(search: SearchQuery, userId: string): CrmSearchRow {
  return {
    id: search.id,
    user_id: userId,
    segment: search.segment || '',
    city: search.city || '',
    neighborhoods: Array.isArray(search.neighborhoods) ? search.neighborhoods : [],
    timestamp: search.timestamp || new Date().toISOString(),
    total_found: Number(search.totalFound) || 0,
    total_no_website: Number(search.totalNoWebsite) || 0,
  };
}

export function rowToSettings(row: CrmSettingsRow): AppSettings {
  return {
    googlePlacesApiKey: row.google_places_api_key || '',
    geminiApiKey: row.gemini_api_key || '',
    whatsappTemplate: row.whatsapp_template || DEFAULT_SETTINGS.whatsappTemplate,
    whatsappTemplateSocial: row.whatsapp_template_social || DEFAULT_SETTINGS.whatsappTemplateSocial,
    whatsappTemplateSite: row.whatsapp_template_site || DEFAULT_SETTINGS.whatsappTemplateSite,
    theme: row.theme === 'dark' ? 'dark' : 'light',
  };
}

export function settingsToRow(settings: AppSettings, userId: string, email?: string | null): CrmSettingsRow {
  return {
    user_id: userId,
    email: email || null,
    google_places_api_key: settings.googlePlacesApiKey || '',
    gemini_api_key: settings.geminiApiKey || '',
    whatsapp_template: settings.whatsappTemplate || DEFAULT_SETTINGS.whatsappTemplate,
    whatsapp_template_social: settings.whatsappTemplateSocial || DEFAULT_SETTINGS.whatsappTemplateSocial,
    whatsapp_template_site: settings.whatsappTemplateSite || DEFAULT_SETTINGS.whatsappTemplateSite,
    theme: settings.theme === 'dark' ? 'dark' : 'light',
    updated_at: new Date().toISOString(),
  };
}

export async function fetchAllUserData(client: SupabaseClient, userId: string, email?: string | null) {
  const [leadsRes, colsRes, searchesRes, settingsRes] = await Promise.all([
    client.from('crm_leads').select('*').eq('user_id', userId).order('updated_at', { ascending: false }),
    client.from('crm_columns').select('*').eq('user_id', userId).order('sort_order', { ascending: true }),
    client.from('crm_searches').select('*').eq('user_id', userId).order('timestamp', { ascending: false }),
    client.from('crm_settings').select('*').eq('user_id', userId).maybeSingle(),
  ]);

  if (leadsRes.error) throw leadsRes.error;
  if (colsRes.error) throw colsRes.error;
  if (searchesRes.error) throw searchesRes.error;
  if (settingsRes.error) throw settingsRes.error;

  let columns: KanbanColumn[] = (colsRes.data || []).map((r) => rowToColumn(r as CrmColumnRow));
  if (columns.length === 0) {
    columns = DEFAULT_COLUMNS;
    await saveColumnsRemote(client, userId, columns);
  } else if (!columns.some((c) => c.id === 'novo_lead')) {
    const novoLeadCol: KanbanColumn = {
      id: 'novo_lead',
      title: 'Novo Lead',
      color: 'bg-blue-500/10 text-blue-600 border-blue-200 dark:border-blue-800',
      order: 0,
    };
    columns = [novoLeadCol, ...columns.map((c, i) => ({ ...c, order: i + 1 }))];
    await saveColumnsRemote(client, userId, columns);
  }

  let settings: AppSettings;
  if (!settingsRes.data) {
    settings = DEFAULT_SETTINGS;
    await saveSettingsRemote(client, userId, settings, email);
  } else {
    settings = rowToSettings(settingsRes.data as CrmSettingsRow);
  }

  const colIds = new Set(columns.map((c) => c.id));
  const firstColId = columns[0]?.id || 'novo_lead';
  const leadsNeedingSync: Lead[] = [];
  const leads: Lead[] = (leadsRes.data || []).map((r) => {
    let l = rowToLead(r as CrmLeadRow);
    let dirty = false;
    if (!colIds.has(l.columnId)) {
      l = { ...l, columnId: firstColId };
      dirty = true;
    }
    if (!hasTagInsensitive(l.tags, DEFAULT_LEAD_TAG)) {
      l = { ...l, tags: ensureLeadTag(l.tags, DEFAULT_LEAD_TAG) };
      dirty = true;
    }
    if (dirty) {
      leadsNeedingSync.push(l);
    }
    return l;
  });

  if (leadsNeedingSync.length > 0) {
    upsertLeadsRemote(client, userId, leadsNeedingSync).catch((err) => {
      console.error('Error backfilling default lead tag in Supabase:', err);
    });
  }

  const searches: SearchQuery[] = (searchesRes.data || []).map((r) => rowToSearch(r as CrmSearchRow));

  return { leads, columns, searches, settings };
}

export async function upsertLeadsRemote(client: SupabaseClient, userId: string, leads: Lead[]) {
  if (leads.length === 0) return;
  const rows = leads.map((l) => leadToRow(l, userId));
  // Batch in chunks of 200 to stay well within payload limits
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const { error } = await client.from('crm_leads').upsert(chunk, { onConflict: 'id' });
    if (error) throw error;
  }
}

export async function deleteLeadRemote(client: SupabaseClient, userId: string, leadId: string) {
  const { error } = await client.from('crm_leads').delete().eq('user_id', userId).eq('id', leadId);
  if (error) throw error;
}

export async function deleteAllLeadsRemote(client: SupabaseClient, userId: string) {
  const { error } = await client.from('crm_leads').delete().eq('user_id', userId);
  if (error) throw error;
}

export async function saveColumnsRemote(client: SupabaseClient, userId: string, columns: KanbanColumn[]) {
  const normalized = columns.map((c, idx) => columnToRow({ ...c, order: idx }, userId, idx));
  const { error: delErr } = await client.from('crm_columns').delete().eq('user_id', userId);
  if (delErr) throw delErr;
  if (normalized.length > 0) {
    const { error: insErr } = await client.from('crm_columns').insert(normalized);
    if (insErr) throw insErr;
  }
}

export async function insertSearchRemote(client: SupabaseClient, userId: string, search: SearchQuery) {
  const { error } = await client.from('crm_searches').upsert(searchToRow(search, userId), { onConflict: 'id' });
  if (error) throw error;
}

export async function clearSearchesRemote(client: SupabaseClient, userId: string) {
  const { error } = await client.from('crm_searches').delete().eq('user_id', userId);
  if (error) throw error;
}

export async function saveSettingsRemote(
  client: SupabaseClient,
  userId: string,
  settings: AppSettings,
  email?: string | null
) {
  const { error } = await client
    .from('crm_settings')
    .upsert(settingsToRow(settings, userId, email), { onConflict: 'user_id' });
  if (error) throw error;
}

export interface RealtimeCallbacks {
  onLeadUpsert: (lead: Lead) => void;
  onLeadDelete: (leadId: string) => void;
  onColumnsChanged: () => void;
  onSearchesChanged: () => void;
  onSettingsChanged: (settings: AppSettings) => void;
}

export function subscribeUserCrm(client: SupabaseClient, userId: string, callbacks: RealtimeCallbacks) {
  const channel = client
    .channel(`crm-realtime-${userId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'crm_leads', filter: `user_id=eq.${userId}` },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          const oldId = (payload.old as Partial<CrmLeadRow>)?.id;
          if (oldId) callbacks.onLeadDelete(oldId);
        } else if (payload.new) {
          callbacks.onLeadUpsert(rowToLead(payload.new as CrmLeadRow));
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'crm_columns', filter: `user_id=eq.${userId}` },
      () => {
        callbacks.onColumnsChanged();
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'crm_searches', filter: `user_id=eq.${userId}` },
      () => {
        callbacks.onSearchesChanged();
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'crm_settings', filter: `user_id=eq.${userId}` },
      (payload) => {
        if (payload.new) {
          callbacks.onSettingsChanged(rowToSettings(payload.new as CrmSettingsRow));
        }
      }
    )
    .subscribe();

  return () => {
    client.removeChannel(channel);
  };
}
