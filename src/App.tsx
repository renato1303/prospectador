import React, { useState, useEffect, useRef } from 'react';
import { SupabaseClient, User } from '@supabase/supabase-js';
import { Loader2 } from 'lucide-react';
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
  importBackupJSON,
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
import { newId, normalizeBrPhone, WEBSITE_STATUS_LABELS } from './utils/status';

export default function App() {
  const [activeTab, setActiveTab] = useState<string>('import');

  // Supabase & Auth state
  const [runtimeConfig, setRuntimeConfig] = useState<PublicRuntimeConfig | null>(null);
  const [supabase, setSupabase] = useState<SupabaseClient | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [dataLoading, setDataLoading] = useState<boolean>(false);

  // CRM state
  const [leads, setLeads] = useState<Lead[]>(() => loadLeads());
  const [columns, setColumns] = useState<KanbanColumn[]>(() => loadColumns());
  const [searches, setSearches] = useState<SearchQuery[]>(() => loadSearches());
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());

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
          localStorage.setItem(migratedFlagKey, 'true');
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

  const isRemoteMode = Boolean(supabase && user);

  const handleUpdateLeads = (newLeads: Lead[]) => {
    const prevLeads = leadsRef.current;
    setLeads(newLeads);

    if (!isRemoteMode || !supabase || !user) {
      saveLeads(newLeads);
      return;
    }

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
    setColumns(newCols);
    if (!isRemoteMode || !supabase || !user) {
      saveColumns(newCols);
      return;
    }
    saveColumnsRemote(supabase, user.id, newCols).catch((err) => {
      console.error('Error saving columns to Supabase:', err);
      showToast('Erro ao salvar colunas no Supabase.', 'error');
    });
  };

  const handleUpdateSettings = (newSettings: Partial<AppSettings>) => {
    const updated = { ...settingsRef.current, ...newSettings };
    setSettings(updated);
    if (!isRemoteMode || !supabase || !user) {
      saveSettings(updated);
      return;
    }
    saveSettingsRemote(supabase, user.id, updated, user.email).catch((err) => {
      console.error('Error saving settings to Supabase:', err);
      showToast('Erro ao salvar configurações no Supabase.', 'error');
    });
  };

  const handleAddLeadsBatch = (newLeadsBatch: Partial<Lead>[]): { addedCount: number; skippedCount: number } => {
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
        tags: lData.tags || ['Importação', WEBSITE_STATUS_LABELS[st]],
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
      const updated = [...uniqueBatch, ...currentLeads];
      setLeads(updated);
      if (isRemoteMode && supabase && user) {
        upsertLeadsRemote(supabase, user.id, uniqueBatch).catch((err) => {
          console.error('Error importing batch to Supabase:', err);
          showToast('Erro ao salvar lote de leads no Supabase.', 'error');
        });
      } else {
        saveLeads(updated);
      }
    }

    return { addedCount, skippedCount };
  };

  const handleSaveSearchQuery = (query: SearchQuery) => {
    setSearches((prev) => {
      const updated = [query, ...prev];
      if (!isRemoteMode) saveSearches(updated);
      return updated;
    });
    if (isRemoteMode && supabase && user) {
      insertSearchRemote(supabase, user.id, query).catch((err) => {
        console.error('Error saving search to Supabase:', err);
      });
    }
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
    askConfirm(
      'Excluir Lead',
      `Tem certeza que deseja excluir o lead "${leadName || 'selecionado'}" do CRM?`,
      () => {
        const updated = leadsRef.current.filter((l) => l.id !== leadId);
        setLeads(updated);
        setSelectedLeadForDetail((prev) => (prev && prev.id === leadId ? null : prev));

        if (isRemoteMode && supabase && user) {
          deleteLeadRemote(supabase, user.id, leadId).catch((err) => {
            console.error('Error deleting lead from Supabase:', err);
            showToast('Erro ao excluir lead no Supabase.', 'error');
          });
        } else {
          saveLeads(updated);
        }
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
    const parsed = parseBackupJSON(jsonStr);
    if (!parsed) return false;

    if (!isRemoteMode || !supabase || !user) {
      if (!importBackupJSON(jsonStr)) return false;
      setLeads(loadLeads());
      setColumns(loadColumns());
      setSearches(loadSearches());
      setSettings(loadSettings());
      return true;
    }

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
    setColumns(DEFAULT_COLUMNS);
    if (isRemoteMode && supabase && user) {
      try {
        await saveColumnsRemote(supabase, user.id, DEFAULT_COLUMNS);
        showToast('Colunas padrão do CRM restauradas com sucesso!', 'success');
      } catch (err) {
        console.error('Error restoring default columns:', err);
        showToast('Erro ao restaurar colunas no Supabase.', 'error');
      }
    } else {
      saveColumns(DEFAULT_COLUMNS);
      showToast('Colunas padrão do CRM restauradas com sucesso!', 'success');
    }
  };

  const handleClearAllLeads = async () => {
    setLeads([]);
    setSelectedLeadForDetail(null);
    if (isRemoteMode && supabase && user) {
      try {
        await deleteAllLeadsRemote(supabase, user.id);
        showToast('Todos os leads do CRM foram apagados.', 'success');
      } catch (err) {
        console.error('Error clearing leads from Supabase:', err);
        showToast('Erro ao apagar leads no Supabase.', 'error');
      }
    } else {
      saveLeads([]);
      showToast('Todos os leads do CRM foram apagados.', 'success');
    }
  };

  const handleSignOut = async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
    setUser(null);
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

  if (supabase && !user) {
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
        onSignOut={supabase ? handleSignOut : undefined}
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
                      if (isRemoteMode && supabase && user) {
                        clearSearchesRemote(supabase, user.id).catch((err) => {
                          console.error('Error clearing searches:', err);
                        });
                      } else {
                        saveSearches([]);
                      }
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
