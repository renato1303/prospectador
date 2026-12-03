import React, { useState, useEffect, useRef } from 'react';
import { SupabaseClient, User } from '@supabase/supabase-js';
import { Loader2, Database, Download } from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { ImportScreen } from './components/ImportScreen';
import { KanbanScreen } from './components/KanbanScreen';
import { HistoryScreen } from './components/HistoryScreen';
import { DashboardScreen } from './components/DashboardScreen';
import { SettingsScreen } from './components/SettingsScreen';
import { LeadDetailModal } from './components/LeadDetailModal';
import { AiPitchModal } from './components/AiPitchModal';
import { ConfirmDialog } from './components/ConfirmDialog';
import { ToastContainer, ToastMessage } from './components/Toast';
import { AuthScreen } from './components/AuthScreen';
import {
  loadLeads,
  saveLeads,
  loadColumns,
  saveColumns,
  loadSearches,
  saveSearches,
  loadSettings,
  saveSettings,
  DEFAULT_COLUMNS,
  DEFAULT_SETTINGS,
  exportBackupJSON,
  parseBackupJSON,
  hasLocalStorageData,
} from './utils/storage';
import { initSupabase, PublicRuntimeConfig } from './utils/supabaseClient';
import {
  fetchAllUserData,
  upsertLeadsRemote,
  deleteLeadRemote,
  deleteAllLeadsRemote,
  saveColumnsRemote,
  insertSearchRemote,
  clearSearchesRemote,
  saveSettingsRemote,
  subscribeUserCrm,
} from './utils/supabaseRepo';
import { Lead, KanbanColumn, SearchQuery, AppSettings } from './types';
import { DEFAULT_LEAD_TAG, ensureLeadTag, newId, normalizeBrPhone, WEBSITE_STATUS_LABELS } from './utils/status';

export default function App() {
  const [activeTab, setActiveTab] = useState<string>('import');

  // Supabase & Auth state (Supabase is the sole source of truth)
  const [runtimeConfig, setRuntimeConfig] = useState<PublicRuntimeConfig | null>(null);
  const [supabase, setSupabase] = useState<SupabaseClient | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [dataLoading, setDataLoading] = useState<boolean>(false);

  // CRM state (populated exclusively from Supabase once authenticated)
  const [leads, setLeads] = useState<Lead[]>([]);
  const [columns, setColumns] = useState<KanbanColumn[]>(DEFAULT_COLUMNS);
  const [searches, setSearches] = useState<SearchQuery[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  const leadsRef = useRef<Lead[]>(leads);
  leadsRef.current = leads;
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;

  // Toast & Confirm state
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [confirmState, setConfirmState] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    isDanger?: boolean;
    onConfirm: () => void;
    onCancel?: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  // Modals state
  const [selectedLeadForDetail, setSelectedLeadForDetail] = useState<Lead | null>(null);
  const [selectedLeadForAi, setSelectedLeadForAi] = useState<Lead | null>(null);

  const showToast = (message: string, type: 'success' | 'error') => {
    const id = newId();
    setToasts((prev) => [...prev, { id, message, type }]);
  };

  const handleDismissToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const askConfirm = (
    title: string,
    message: string,
    onConfirm: () => void,
    confirmLabel = 'Excluir',
    cancelLabel = 'Cancelar',
    isDanger = true,
    onCancel?: () => void
  ) => {
    setConfirmState({
      isOpen: true,
      title,
      message,
      confirmLabel,
      cancelLabel,
      isDanger,
      onConfirm: () => {
        setConfirmState((prev) => ({ ...prev, isOpen: false }));
        onConfirm();
      },
      onCancel: () => {
        setConfirmState((prev) => ({ ...prev, isOpen: false }));
        onCancel?.();
      },
    });
  };

  // Keep dark mode synced with settings.theme
  useEffect(() => {
    if (settings.theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [settings.theme]);

  // Initialize Supabase runtime config & auth listener
  useEffect(() => {
    let active = true;
    let authUnsub: (() => void) | null = null;

    initSupabase().then(async ({ config, client }) => {
      if (!active) return;
      setRuntimeConfig(config);
      setSupabase(client);

      if (!client) {
        setAuthReady(true);
        return;
      }

      try {
        const { data } = await client.auth.getSession();
        if (!active) return;
        setUser(data.session?.user ?? null);
      } catch (err) {
        console.error('Supabase getSession error:', err);
      } finally {
        if (active) setAuthReady(true);
      }

      const { data: subData } = client.auth.onAuthStateChange((_event, session) => {
        if (!active) return;
        setUser(session?.user ?? null);
      });
      authUnsub = () => subData.subscription.unsubscribe();
    });

    return () => {
      active = false;
      authUnsub?.();
    };
  }, []);

  // Load Supabase data + subscribe to Realtime + prompt first-login localStorage import
  useEffect(() => {
    if (!supabase || !user) return;
    let active = true;
    setDataLoading(true);

    const migrateIfNeeded = (remoteLeads: Lead[]) => {
      const migratedFlagKey = `leadsite_migrated_${user.id}`;
      if (localStorage.getItem(migratedFlagKey) === 'true') return;

      const localCounts = hasLocalStorageData();
      if (localCounts.leadsCount === 0 && localCounts.searchesCount === 0) {
        localStorage.setItem(migratedFlagKey, 'true');
        return;
      }

      const parts: string[] = [];
      if (localCounts.leadsCount > 0) parts.push(`${localCounts.leadsCount} lead(s)`);
      if (localCounts.searchesCount > 0) parts.push(`${localCounts.searchesCount} busca(s)`);

      askConfirm(
        'Importar dados do navegador?',
        `Encontramos ${parts.join(' e ')} salvos localmente neste navegador. Deseja importar esses dados para sua conta Supabase agora?`,
        async () => {
          try {
            const localLeads = loadLeads();
            const localCols = loadColumns();
            const localSearches = loadSearches();
            const localSettings = loadSettings();

            const existingPhones = new Set(remoteLeads.map((l) => normalizeBrPhone(l.phone)).filter(Boolean));
            const existingNameCity = new Set(
              remoteLeads.map((l) => `${l.name.toLowerCase().trim()}|${l.city.toLowerCase().trim()}`)
            );

            const leadsToUpload = localLeads.filter((l) => {
              const p = normalizeBrPhone(l.phone);
              const nc = `${l.name.toLowerCase().trim()}|${l.city.toLowerCase().trim()}`;
              if ((p && existingPhones.has(p)) || existingNameCity.has(nc)) return false;
              if (p) existingPhones.add(p);
              existingNameCity.add(nc);
              return true;
            });

            if (leadsToUpload.length > 0) {
              await upsertLeadsRemote(supabase, user.id, leadsToUpload);
            }
            if (localCols.length >= 2) {
              await saveColumnsRemote(supabase, user.id, localCols);
            }
            for (const s of localSearches) {
              await insertSearchRemote(supabase, user.id, s);
            }
            await saveSettingsRemote(supabase, user.id, localSettings, user.email);

            const refreshed = await fetchAllUserData(supabase, user.id, user.email);
            localStorage.setItem(migratedFlagKey, 'true');
            if (active) {
              setLeads(refreshed.leads);
              setColumns(refreshed.columns);
              setSearches(refreshed.searches);
              setSettings(refreshed.settings);
            }
            showToast(`${leadsToUpload.length} lead(s) importado(s) do navegador para o Supabase!`, 'success');
          } catch (err) {
            console.error('Error migrating localStorage to Supabase:', err);
            showToast('Erro ao importar dados locais para o Supabase.', 'error');
          }
        },
        'Importar para Supabase',
        'Agora não',
        false,
        () => {
          localStorage.setItem(migratedFlagKey, 'true');
        }
      );
    };

    fetchAllUserData(supabase, user.id, user.email)
      .then((data) => {
        if (!active) return;
        setLeads(data.leads);
        setColumns(data.columns);
        setSearches(data.searches);
        setSettings(data.settings);
        migrateIfNeeded(data.leads);
      })
      .catch((err) => {
        console.error('Error loading Supabase CRM data:', err);
        if (active) {
          showToast('Erro ao carregar dados do Supabase. Verifique se o schema SQL foi executado.', 'error');
        }
      })
      .finally(() => {
        if (active) setDataLoading(false);
      });

    const unsubscribe = subscribeUserCrm(supabase, user.id, {
      onLeadUpsert: (incomingLead) => {
        setLeads((prev) => {
          const exists = prev.some((l) => l.id === incomingLead.id);
          if (exists) {
            return prev.map((l) => (l.id === incomingLead.id ? incomingLead : l));
          }
          return [incomingLead, ...prev];
        });
        setSelectedLeadForDetail((prev) => (prev && prev.id === incomingLead.id ? incomingLead : prev));
      },
      onLeadDelete: (deletedId) => {
        setLeads((prev) => prev.filter((l) => l.id !== deletedId));
        setSelectedLeadForDetail((prev) => (prev && prev.id === deletedId ? null : prev));
      },
      onColumnsChanged: () => {
        fetchAllUserData(supabase, user.id, user.email)
          .then((data) => {
            if (active) setColumns(data.columns);
          })
          .catch(() => {});
      },
      onSearchesChanged: () => {
        fetchAllUserData(supabase, user.id, user.email)
          .then((data) => {
            if (active) setSearches(data.searches);
          })
          .catch(() => {});
      },
      onSettingsChanged: (incomingSettings) => {
        setSettings(incomingSettings);
      },
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [supabase, user]);

  // Keep passive localStorage backup synced ONLY after initial migration decision
  useEffect(() => {
    if (!user || dataLoading) return;
    if (localStorage.getItem(`leadsite_migrated_${user.id}`) !== 'true') return;
    saveLeads(leads);
  }, [leads, user, dataLoading]);

  useEffect(() => {
    if (!user || dataLoading) return;
    if (localStorage.getItem(`leadsite_migrated_${user.id}`) !== 'true') return;
    saveColumns(columns);
  }, [columns, user, dataLoading]);

  useEffect(() => {
    if (!user || dataLoading) return;
    if (localStorage.getItem(`leadsite_migrated_${user.id}`) !== 'true') return;
    saveSearches(searches);
  }, [searches, user, dataLoading]);

  useEffect(() => {
    if (!user || dataLoading) return;
    if (localStorage.getItem(`leadsite_migrated_${user.id}`) !== 'true') return;
    saveSettings(settings);
  }, [settings, user, dataLoading]);

  const handleUpdateLeads = (newLeads: Lead[]) => {
    if (!supabase || !user) {
      showToast('Faça login no Supabase para salvar alterações.', 'error');
      return;
    }

    const prevLeads = leadsRef.current;
    setLeads(newLeads);

    const prevMap = new Map(prevLeads.map((l) => [l.id, l]));
    const newIds = new Set(newLeads.map((l) => l.id));

    const changedLeads = newLeads.filter((l) => {
      const old = prevMap.get(l.id);
      if (!old) return true;
      return old !== l;
    });
    const removedIds = prevLeads.filter((l) => !newIds.has(l.id)).map((l) => l.id);

    (async () => {
      try {
        if (changedLeads.length > 0) {
          await upsertLeadsRemote(supabase, user.id, changedLeads);
        }
        for (const id of removedIds) {
          await deleteLeadRemote(supabase, user.id, id);
        }
      } catch (err) {
        console.error('Error syncing leads to Supabase:', err);
        showToast('Erro ao salvar alterações no Supabase.', 'error');
      }
    })();
  };

  const handleUpdateColumns = (newCols: KanbanColumn[]) => {
    if (!supabase || !user) {
      showToast('Faça login no Supabase para salvar colunas.', 'error');
      return;
    }
    setColumns(newCols);
    saveColumnsRemote(supabase, user.id, newCols).catch((err) => {
      console.error('Error saving columns to Supabase:', err);
      showToast('Erro ao salvar colunas no Supabase.', 'error');
    });
  };

  const handleUpdateSettings = (newSettings: Partial<AppSettings>) => {
    if (!supabase || !user) {
      showToast('Faça login no Supabase para salvar configurações.', 'error');
      return;
    }
    const updated = { ...settingsRef.current, ...newSettings };
    setSettings(updated);
    saveSettingsRemote(supabase, user.id, updated, user.email).catch((err) => {
      console.error('Error saving settings to Supabase:', err);
      showToast('Erro ao salvar configurações no Supabase.', 'error');
    });
  };

  const handleAddLeadsBatch = async (
    newLeadsBatch: Partial<Lead>[]
  ): Promise<{ addedCount: number; skippedCount: number }> => {
    if (!supabase || !user) {
      throw new Error('Conecte-se à sua conta Supabase antes de importar leads.');
    }

    const currentLeads = leadsRef.current;
    const firstColId = columns[0]?.id || 'novo_lead';
    const now = new Date().toISOString();

    const formattedNewLeads: Lead[] = newLeadsBatch.map((lData) => {
      const st = lData.status || 'no_website';
      return {
        id: lData.placeId || newId(),
        placeId: lData.placeId,
        name: lData.name || 'Empresa',
        segment: lData.segment || 'Comércio',
        city: lData.city || 'Não informada',
        address: lData.address || '',
        phone: lData.phone || '',
        internationalPhoneNumber: lData.internationalPhoneNumber,
        rating: lData.rating || 0,
        userRatingCount: lData.userRatingCount || 0,
        googleMapsUri: lData.googleMapsUri || '',
        websiteUri: lData.websiteUri || '',
        status: st,
        columnId: firstColId,
        tags: ensureLeadTag(lData.tags || ['Importação', WEBSITE_STATUS_LABELS[st]], DEFAULT_LEAD_TAG),
        notes: lData.notes || '',
        dealValue: 0,
        createdAt: now,
        updatedAt: now,
        history: [
          {
            id: newId(),
            timestamp: now,
            type: 'created' as const,
            description: 'Lead importado para o CRM',
          },
        ],
      };
    });

    const existingPhones = new Set(currentLeads.map((l) => normalizeBrPhone(l.phone)).filter(Boolean));
    const existingNameCity = new Set(
      currentLeads.map((l) => `${l.name.toLowerCase().trim()}|${l.city.toLowerCase().trim()}`)
    );

    let addedCount = 0;
    let skippedCount = 0;
    const uniqueBatch: Lead[] = [];

    for (const nl of formattedNewLeads) {
      const normPhone = normalizeBrPhone(nl.phone);
      const nameCityKey = `${nl.name.toLowerCase().trim()}|${nl.city.toLowerCase().trim()}`;
      const isDuplicate = (normPhone && existingPhones.has(normPhone)) || existingNameCity.has(nameCityKey);

      if (isDuplicate) {
        skippedCount++;
      } else {
        if (normPhone) existingPhones.add(normPhone);
        existingNameCity.add(nameCityKey);
        uniqueBatch.push(nl);
        addedCount++;
      }
    }

    if (uniqueBatch.length > 0) {
      await upsertLeadsRemote(supabase, user.id, uniqueBatch);
      const updated = [...uniqueBatch, ...currentLeads];
      setLeads(updated);
    }

    return { addedCount, skippedCount };
  };

  const handleSaveSearchQuery = (query: SearchQuery) => {
    if (!supabase || !user) return;
    setSearches((prev) => [query, ...prev]);
    insertSearchRemote(supabase, user.id, query).catch((err) => {
      console.error('Error saving search to Supabase:', err);
      showToast('Erro ao salvar histórico de busca no Supabase.', 'error');
    });
  };

  const handleOpenWhatsApp = (lead: Lead, customText?: string) => {
    const cleanPhone = normalizeBrPhone(lead.phone);

    let template = settings.whatsappTemplate;
    if (lead.status === 'social_only') {
      template = settings.whatsappTemplateSocial || DEFAULT_SETTINGS.whatsappTemplateSocial;
    } else if (lead.status === 'has_website') {
      template = settings.whatsappTemplateSite || DEFAULT_SETTINGS.whatsappTemplateSite;
    }

    const hour = new Date().getHours();
    let saudacao = 'Bom dia';
    if (hour >= 12 && hour < 18) {
      saudacao = 'Boa tarde';
    } else if (hour >= 18) {
      saudacao = 'Boa noite';
    }

    let text = customText || template;
    text = text
      .replace(/{saudacao}/g, saudacao)
      .replace(/{nome_empresa}/g, lead.name)
      .replace(/{cidade}/g, lead.city)
      .replace(/{segmento}/g, lead.segment);

    const encoded = encodeURIComponent(text);
    const url = `https://wa.me/${cleanPhone}?text=${encoded}`;
    window.open(url, '_blank', 'noopener,noreferrer');

    const now = new Date().toISOString();
    const updatedHistory = [
      {
        id: newId(),
        timestamp: now,
        type: 'whatsapp' as const,
        description: 'Contato iniciado via WhatsApp',
      },
      ...lead.history,
    ];

    const firstColId = columns[0]?.id || 'novo_lead';
    const newColumnId = lead.columnId === firstColId ? 'contatado' : lead.columnId;
    if (newColumnId !== lead.columnId) {
      updatedHistory.unshift({
        id: newId(),
        timestamp: now,
        type: 'column_change' as const,
        description: 'Movido para a coluna: Contatado',
      });
    }

    const updatedLead: Lead = {
      ...lead,
      columnId: newColumnId,
      updatedAt: now,
      history: updatedHistory,
    };

    const updatedLeads = leadsRef.current.map((l) => (l.id === lead.id ? updatedLead : l));
    handleUpdateLeads(updatedLeads);

    if (selectedLeadForDetail && selectedLeadForDetail.id === lead.id) {
      setSelectedLeadForDetail(updatedLead);
    }
  };

  const handleRerunSearch = (_segment: string, _city: string) => {
    setActiveTab('import');
  };

  const handleDeleteLead = (leadId: string, leadName?: string) => {
    if (!supabase || !user) return;
    askConfirm(
      'Excluir Lead',
      `Tem certeza que deseja excluir o lead "${leadName || 'selecionado'}" do CRM?`,
      () => {
        const updated = leadsRef.current.filter((l) => l.id !== leadId);
        setLeads(updated);
        setSelectedLeadForDetail((prev) => (prev && prev.id === leadId ? null : prev));

        deleteLeadRemote(supabase, user.id, leadId).catch((err) => {
          console.error('Error deleting lead from Supabase:', err);
          showToast('Erro ao excluir lead no Supabase.', 'error');
        });
        showToast('Lead excluído.', 'success');
      }
    );
  };

  const handleExportBackup = () => {
    exportBackupJSON({
      leads,
      columns,
      searches,
      settings,
    });
  };

  const handleImportBackup = async (jsonStr: string): Promise<boolean> => {
    if (!supabase || !user) return false;
    const parsed = parseBackupJSON(jsonStr);
    if (!parsed) return false;

    try {
      await deleteAllLeadsRemote(supabase, user.id);
      if (parsed.leads.length > 0) {
        await upsertLeadsRemote(supabase, user.id, parsed.leads);
      }
      const nextCols = parsed.columns && parsed.columns.length >= 2 ? parsed.columns : DEFAULT_COLUMNS;
      await saveColumnsRemote(supabase, user.id, nextCols);
      if (parsed.searches) {
        await clearSearchesRemote(supabase, user.id);
        for (const s of parsed.searches) {
          await insertSearchRemote(supabase, user.id, s);
        }
      }
      if (parsed.settings) {
        await saveSettingsRemote(supabase, user.id, { ...DEFAULT_SETTINGS, ...parsed.settings }, user.email);
      }
      const refreshed = await fetchAllUserData(supabase, user.id, user.email);
      setLeads(refreshed.leads);
      setColumns(refreshed.columns);
      setSearches(refreshed.searches);
      setSettings(refreshed.settings);
      return true;
    } catch (err) {
      console.error('Error restoring backup into Supabase:', err);
      return false;
    }
  };

  const handleRestoreDefaultColumns = async () => {
    if (!supabase || !user) return;
    setColumns(DEFAULT_COLUMNS);
    try {
      await saveColumnsRemote(supabase, user.id, DEFAULT_COLUMNS);
      showToast('Colunas padrão do CRM restauradas com sucesso!', 'success');
    } catch (err) {
      console.error('Error restoring default columns:', err);
      showToast('Erro ao restaurar colunas no Supabase.', 'error');
    }
  };

  const handleClearAllLeads = async () => {
    if (!supabase || !user) return;
    setLeads([]);
    setSelectedLeadForDetail(null);
    try {
      await deleteAllLeadsRemote(supabase, user.id);
      showToast('Todos os leads do CRM foram apagados.', 'success');
    } catch (err) {
      console.error('Error clearing leads from Supabase:', err);
      showToast('Erro ao apagar leads no Supabase.', 'error');
    }
  };

  const handleSignOut = async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
    setUser(null);
    setLeads([]);
    setColumns(DEFAULT_COLUMNS);
    setSearches([]);
    setSettings(DEFAULT_SETTINGS);
    setSelectedLeadForDetail(null);
    setSelectedLeadForAi(null);
  };

  if (!authReady) {
    return (
      <div className="h-screen bg-slate-100 dark:bg-slate-950 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
      </div>
    );
  }

  if (!supabase) {
    const localBackup = hasLocalStorageData();
    return (
      <div className="min-h-screen bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl p-8 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Database className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">Configure o Supabase para continuar</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                O LeadSite CRM agora utiliza o Supabase como única fonte de dados.
              </p>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 space-y-2 leading-relaxed">
            <p className="font-semibold text-slate-900 dark:text-white">Variáveis obrigatórias no front-end (Vercel / .env):</p>
            <ul className="list-disc pl-4 space-y-1 font-mono text-[11px]">
              <li>VITE_SUPABASE_URL</li>
              <li>VITE_SUPABASE_ANON_KEY</li>
            </ul>
            <p className="text-slate-500 dark:text-slate-400 pt-1">
              Após adicionar essas variáveis no painel da Vercel, faça um <strong>Redeploy</strong> (sem cache) e recarregue esta página.
            </p>
          </div>

          {localBackup.leadsCount > 0 && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Você tem <strong>{localBackup.leadsCount} lead(s)</strong> salvos neste navegador.
              </p>
              <button
                type="button"
                onClick={() => exportBackupJSON()}
                className="flex items-center gap-1.5 px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-xl text-xs font-medium transition-all shrink-0"
              >
                <Download className="w-3.5 h-3.5" /> Exportar Backup JSON
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen supabase={supabase} />;
  }

  return (
    <div className="flex h-screen bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans overflow-hidden">
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        settings={settings}
        updateSettings={handleUpdateSettings}
        savedLeadsCount={leads.length}
        userEmail={user?.email}
        onSignOut={handleSignOut}
      />

      <main className="flex-1 overflow-y-auto">
        {dataLoading ? (
          <div className="h-full flex items-center justify-center">
            <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
          </div>
        ) : (
          <>
            {activeTab === 'import' && (
              <ImportScreen
                settings={settings}
                savedLeads={leads}
                onAddLeadsBatch={handleAddLeadsBatch}
                onSaveSearchQuery={handleSaveSearchQuery}
                showToast={showToast}
                onGoToKanban={() => setActiveTab('kanban')}
              />
            )}

            {activeTab === 'kanban' && (
              <KanbanScreen
                leads={leads}
                columns={columns}
                onUpdateLeads={handleUpdateLeads}
                onUpdateColumns={handleUpdateColumns}
                onSelectLead={(lead) => setSelectedLeadForDetail(lead)}
                onOpenWhatsApp={handleOpenWhatsApp}
                onOpenAiPitch={(lead) => setSelectedLeadForAi(lead)}
                onDeleteLead={(id) => {
                  const l = leads.find((item) => item.id === id);
                  handleDeleteLead(id, l?.name);
                }}
                askConfirm={askConfirm}
                showToast={showToast}
              />
            )}

            {activeTab === 'history' && (
              <HistoryScreen
                searches={searches}
                leads={leads}
                columns={columns}
                onRerunSearch={handleRerunSearch}
                onSelectLead={(lead) => setSelectedLeadForDetail(lead)}
                onDeleteLead={(id) => {
                  const l = leads.find((item) => item.id === id);
                  handleDeleteLead(id, l?.name);
                }}
                onClearSearches={() => {
                  askConfirm(
                    'Limpar Histórico de Buscas',
                    'Tem certeza que deseja apagar todo o histórico de buscas realizadas?',
                    () => {
                      setSearches([]);
                      clearSearchesRemote(supabase, user.id).catch((err) => {
                        console.error('Error clearing searches:', err);
                        showToast('Erro ao limpar histórico no Supabase.', 'error');
                      });
                      showToast('Histórico de buscas limpo.', 'success');
                    }
                  );
                }}
              />
            )}

            {activeTab === 'dashboard' && (
              <DashboardScreen
                leads={leads}
                columns={columns}
                onSelectLead={(lead) => setSelectedLeadForDetail(lead)}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsScreen
                settings={settings}
                appUrl={runtimeConfig?.appUrl || window.location.origin}
                onUpdateSettings={handleUpdateSettings}
                onExportBackup={handleExportBackup}
                onImportBackup={handleImportBackup}
                onRestoreDefaultColumns={handleRestoreDefaultColumns}
                onClearAllLeads={handleClearAllLeads}
                askConfirm={askConfirm}
                showToast={showToast}
              />
            )}
          </>
        )}
      </main>

      {/* Modals */}
      {selectedLeadForDetail && (
        <LeadDetailModal
          lead={selectedLeadForDetail}
          columns={columns}
          onClose={() => setSelectedLeadForDetail(null)}
          onUpdateLead={(updated) => {
            setSelectedLeadForDetail(updated);
            const updatedLeads = leadsRef.current.map((l) => (l.id === updated.id ? updated : l));
            handleUpdateLeads(updatedLeads);
          }}
          onOpenWhatsApp={handleOpenWhatsApp}
          onOpenAiPitch={(lead) => setSelectedLeadForAi(lead)}
          onDeleteLead={(id) => {
            handleDeleteLead(id, selectedLeadForDetail.name);
          }}
          askConfirm={askConfirm}
        />
      )}

      {selectedLeadForAi && (
        <AiPitchModal
          lead={selectedLeadForAi}
          settings={settings}
          onClose={() => setSelectedLeadForAi(null)}
          onOpenWhatsAppWithText={(lead, text) => {
            setSelectedLeadForAi(null);
            handleOpenWhatsApp(lead, text);
          }}
        />
      )}

      {/* Global Confirm Dialog & Toast */}
      <ConfirmDialog
        isOpen={confirmState.isOpen}
        title={confirmState.title}
        message={confirmState.message}
        confirmLabel={confirmState.confirmLabel}
        cancelLabel={confirmState.cancelLabel}
        isDanger={confirmState.isDanger}
        onConfirm={confirmState.onConfirm}
        onCancel={() => {
          if (confirmState.onCancel) {
            confirmState.onCancel();
          } else {
            setConfirmState((prev) => ({ ...prev, isOpen: false }));
          }
        }}
      />

      <ToastContainer toasts={toasts} onDismiss={handleDismissToast} />
    </div>
  );
}
