import { Lead, KanbanColumn, SearchQuery, AppSettings } from '../types';
import { DEFAULT_LEAD_TAG, ensureLeadTag, hasTagInsensitive } from './status';

export const DEFAULT_COLUMNS: KanbanColumn[] = [
  { id: 'novo_lead', title: 'Novo Lead', color: 'bg-blue-500/10 text-blue-600 border-blue-200 dark:border-blue-800', order: 0 },
  { id: 'contatado', title: 'Contatado', color: 'bg-amber-500/10 text-amber-600 border-amber-200 dark:border-amber-800', order: 1 },
  { id: 'respondeu', title: 'Respondeu', color: 'bg-purple-500/10 text-purple-600 border-purple-200 dark:border-purple-800', order: 2 },
  { id: 'proposta', title: 'Proposta Enviada', color: 'bg-indigo-500/10 text-indigo-600 border-indigo-200 dark:border-indigo-800', order: 3 },
  { id: 'ganho', title: 'Fechado (Ganho)', color: 'bg-emerald-500/10 text-emerald-600 border-emerald-200 dark:border-emerald-800', order: 4 },
  { id: 'perdido', title: 'Perdido', color: 'bg-rose-500/10 text-rose-600 border-rose-200 dark:border-rose-800', order: 5 },
];

export const DEFAULT_SETTINGS: AppSettings = {
  googlePlacesApiKey: '',
  geminiApiKey: '',
  whatsappTemplate: '{saudacao} tudo bem? Aqui é o Renato. Pesquisei por empresas de {segmento} em {cidade} no Google e não encontrei um site da {nome_empresa}.\n\nPosso criar um para vocês sem custo pela criação. O único valor é o plano de hospedagens da Wix, que você paga direto para eles. Como sou parceiro deles consigo liberar um cupom de desconto também.\n\nEstou construindo um portfólio de sites e por esse motivo não haveria custo de minha mão de obra.\n\nFaz sentido para você continuar essa conversa?',
  whatsappTemplateSocial: '{saudacao} tudo bem? Aqui é o Renato. Pesquisei por empresas de {segmento} em {cidade} no Google e vi que a {nome_empresa} usa apenas redes sociais.\n\nPosso criar um site profissional para vocês sem custo pela criação. O único valor é o plano de hospedagens da Wix, que você paga direto para eles. Como sou parceiro deles consigo liberar um cupom de desconto também.\n\nEstou construindo um portfólio de sites e por esse motivo não haveria custo de minha mão de obra.\n\nFaz sentido para você continuar essa conversa?',
  whatsappTemplateSite: '{saudacao} tudo bem? Aqui é o Renato. Pesquisei por empresas de {segmento} em {cidade} no Google e encontrei o site da {nome_empresa}.\n\nDei uma olhada e vi oportunidades de melhorar velocidade, visual no celular e conversão. Posso te enviar algumas ideias rápidas sem compromisso?\n\nFaz sentido para você continuar essa conversa?',
  theme: 'light',
};

const STORAGE_KEYS = {
  LEADS: 'leadsite_leads_v1',
  COLUMNS: 'leadsite_columns_v1',
  SEARCHES: 'leadsite_searches_v1',
  SETTINGS: 'leadsite_settings_v1',
};

export function loadColumns(): KanbanColumn[] {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.COLUMNS);
    let cols: KanbanColumn[] = data ? JSON.parse(data) : DEFAULT_COLUMNS;
    if (!cols.some((c) => c.id === 'novo_lead')) {
      const novoLeadCol: KanbanColumn = {
        id: 'novo_lead',
        title: 'Novo Lead',
        color: 'bg-blue-500/10 text-blue-600 border-blue-200 dark:border-blue-800',
        order: 0,
      };
      cols = [novoLeadCol, ...cols.map((c, i) => ({ ...c, order: i + 1 }))];
      localStorage.setItem(STORAGE_KEYS.COLUMNS, JSON.stringify(cols));
    }
    return cols;
  } catch (e) {
    console.error('Error loading columns:', e);
    return DEFAULT_COLUMNS;
  }
}

export function saveColumns(columns: KanbanColumn[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.COLUMNS, JSON.stringify(columns));
  } catch (e) {
    console.error('Error saving columns:', e);
  }
}

export function loadLeads(): Lead[] {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.LEADS);
    const leads: Lead[] = data ? JSON.parse(data) : [];
    const cols = loadColumns();
    const colIds = new Set(cols.map((c) => c.id));
    const firstColId = cols[0]?.id || 'novo_lead';
    let needsSave = false;
    const repaired = leads.map((l) => {
      let next = l;
      if (!l.columnId || !colIds.has(l.columnId)) {
        needsSave = true;
        next = { ...next, columnId: firstColId };
      }
      if (!hasTagInsensitive(next.tags, DEFAULT_LEAD_TAG)) {
        needsSave = true;
        next = { ...next, tags: ensureLeadTag(next.tags, DEFAULT_LEAD_TAG) };
      }
      return next;
    });
    if (needsSave) {
      localStorage.setItem(STORAGE_KEYS.LEADS, JSON.stringify(repaired));
    }
    return repaired;
  } catch (e) {
    console.error('Error loading leads:', e);
    return [];
  }
}

export function saveLeads(leads: Lead[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.LEADS, JSON.stringify(leads));
  } catch (e) {
    console.error('Error saving leads:', e);
  }
}

export function loadSearches(): SearchQuery[] {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.SEARCHES);
    return data ? JSON.parse(data) : [];
  } catch (e) {
    console.error('Error loading searches:', e);
    return [];
  }
}

export function saveSearches(searches: SearchQuery[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.SEARCHES, JSON.stringify(searches));
  } catch (e) {
    console.error('Error saving searches:', e);
  }
}

export function loadSettings(): AppSettings {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    return data ? { ...DEFAULT_SETTINGS, ...JSON.parse(data) } : DEFAULT_SETTINGS;
  } catch (e) {
    console.error('Error loading settings:', e);
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
  } catch (e) {
    console.error('Error saving settings:', e);
  }
}

export interface BackupPayload {
  leads: Lead[];
  columns?: KanbanColumn[];
  searches?: SearchQuery[];
  settings?: Partial<AppSettings>;
}

export function exportBackupJSON(overrideData?: BackupPayload): void {
  const backup = overrideData || {
    leads: loadLeads(),
    columns: loadColumns(),
    searches: loadSearches(),
    settings: loadSettings(),
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `leadsite_backup_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function parseBackupJSON(jsonStr: string): BackupPayload | null {
  try {
    const backup = JSON.parse(jsonStr);
    if (backup && Array.isArray(backup.leads)) {
      return {
        leads: backup.leads.map((l: Lead) => ({
          ...l,
          tags: ensureLeadTag(l.tags, DEFAULT_LEAD_TAG),
        })),
        columns: Array.isArray(backup.columns) ? backup.columns : undefined,
        searches: Array.isArray(backup.searches) ? backup.searches : undefined,
        settings: backup.settings && typeof backup.settings === 'object' ? backup.settings : undefined,
      };
    }
    return null;
  } catch (e) {
    console.error('Error parsing backup:', e);
    return null;
  }
}

export function importBackupJSON(jsonStr: string): boolean {
  const backup = parseBackupJSON(jsonStr);
  if (!backup) return false;
  try {
    localStorage.setItem(STORAGE_KEYS.LEADS, JSON.stringify(backup.leads));
    if (backup.columns) {
      localStorage.setItem(STORAGE_KEYS.COLUMNS, JSON.stringify(backup.columns));
    }
    if (backup.searches) {
      localStorage.setItem(STORAGE_KEYS.SEARCHES, JSON.stringify(backup.searches));
    }
    if (backup.settings) {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify({ ...DEFAULT_SETTINGS, ...backup.settings }));
    }
    return true;
  } catch (e) {
    console.error('Error importing backup:', e);
    return false;
  }
}

export function hasLocalStorageData(): { leadsCount: number; searchesCount: number } {
  try {
    const rawLeads = localStorage.getItem(STORAGE_KEYS.LEADS);
    const rawSearches = localStorage.getItem(STORAGE_KEYS.SEARCHES);
    const parsedLeads = rawLeads ? JSON.parse(rawLeads) : [];
    const parsedSearches = rawSearches ? JSON.parse(rawSearches) : [];
    return {
      leadsCount: Array.isArray(parsedLeads) ? parsedLeads.length : 0,
      searchesCount: Array.isArray(parsedSearches) ? parsedSearches.length : 0,
    };
  } catch {
    return { leadsCount: 0, searchesCount: 0 };
  }
}
