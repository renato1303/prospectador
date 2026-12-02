import React, { useState, useEffect } from 'react';
import { AppSettings } from '../types';
import {
  Key,
  MessageSquare,
  Download,
  Upload,
  CheckCircle2,
  ShieldAlert,
  Trash2,
  RefreshCw,
  Webhook,
  Copy,
  Check,
} from 'lucide-react';

interface SettingsScreenProps {
  settings: AppSettings;
  appUrl: string;
  onUpdateSettings: (newSettings: Partial<AppSettings>) => void;
  onExportBackup: () => void;
  onImportBackup: (jsonStr: string) => Promise<boolean>;
  onRestoreDefaultColumns: () => Promise<void>;
  onClearAllLeads: () => Promise<void>;
  askConfirm: (
    title: string,
    message: string,
    onConfirm: () => void,
    confirmLabel?: string,
    cancelLabel?: string,
    isDanger?: boolean
  ) => void;
  showToast: (message: string, type: 'success' | 'error') => void;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  settings,
  appUrl,
  onUpdateSettings,
  onExportBackup,
  onImportBackup,
  onRestoreDefaultColumns,
  onClearAllLeads,
  askConfirm,
  showToast,
}) => {
  const [googlePlacesApiKey, setGooglePlacesApiKey] = useState(settings.googlePlacesApiKey);
  const [geminiApiKey, setGeminiApiKey] = useState(settings.geminiApiKey);
  const [whatsappTemplate, setWhatsappTemplate] = useState(settings.whatsappTemplate);
  const [whatsappTemplateSocial, setWhatsappTemplateSocial] = useState(settings.whatsappTemplateSocial || '');
  const [whatsappTemplateSite, setWhatsappTemplateSite] = useState(settings.whatsappTemplateSite || '');
  const [savedMessage, setSavedMessage] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'url' | 'leadsCurl' | 'contactCurl' | null>(null);

  useEffect(() => {
    setGooglePlacesApiKey(settings.googlePlacesApiKey);
    setGeminiApiKey(settings.geminiApiKey);
    setWhatsappTemplate(settings.whatsappTemplate);
    setWhatsappTemplateSocial(settings.whatsappTemplateSocial || '');
    setWhatsappTemplateSite(settings.whatsappTemplateSite || '');
  }, [settings]);

  const publicBaseUrl = (appUrl || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/+$/, '');
  const healthEndpoint = `${publicBaseUrl}/api/n8n/health`;
  const leadsEndpoint = `${publicBaseUrl}/api/n8n/leads`;
  const contactEndpoint = `${publicBaseUrl}/api/n8n/contact`;
  const replyEndpoint = `${publicBaseUrl}/api/n8n/reply`;

  const leadsCurlExample = `curl -X GET "${leadsEndpoint}?column=novo_lead&tag=An%C3%BAncio&limit=30" \\
  -H "x-api-key: SEU_SECRET_N8N_API_KEY"`;

  const contactCurlExample = `curl -X POST "${contactEndpoint}" \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: SEU_SECRET_N8N_API_KEY" \\
  -d '{
    "leadId": "ID_DO_LEAD_OU_OPCIONAL",
    "phone": "5563999998888",
    "name": "Refrigeração Nunes",
    "status": "enviado",
    "sentAt": "2026-12-01T14:30:00.000Z",
    "message": "Boa tarde, tudo bem? Aqui é o Renato...",
    "source": "n8n-whatsapp"
  }'`;

  const handleCopy = async (text: string, which: 'url' | 'leadsCurl' | 'contactCurl') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(which);
      setTimeout(() => setCopiedKey(null), 2000);
      showToast('Copiado para a área de transferência.', 'success');
    } catch {
      showToast('Não foi possível copiar automaticamente.', 'error');
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSettings({
      googlePlacesApiKey,
      geminiApiKey,
      whatsappTemplate,
      whatsappTemplateSocial,
      whatsappTemplateSite,
    });
    setSavedMessage(true);
    showToast('Configurações salvas com sucesso!', 'success');
    setTimeout(() => setSavedMessage(false), 2500);
  };

  const handleFileImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      const content = event.target?.result as string;
      if (content && (await onImportBackup(content))) {
        showToast('Backup importado com sucesso!', 'success');
      } else {
        showToast('Erro ao importar arquivo de backup. Verifique se o formato JSON é válido.', 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="p-8 max-w-4xl mx-auto space-y-8 animate-in fade-in duration-300">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Configurações do LeadSite</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Gerencie suas chaves de API, templates de WhatsApp, integração com n8n e backup de dados.
        </p>
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        {/* API Keys Card */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 rounded-2xl shadow-sm space-y-6">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Key className="w-5 h-5 text-indigo-500" /> Chaves de API
          </h2>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Google Places API Key (Opcional)</label>
              <input
                type="password"
                value={googlePlacesApiKey}
                onChange={(e) => setGooglePlacesApiKey(e.target.value)}
                placeholder="AIzaSy..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 px-4 py-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 font-mono"
              />
              <p className="text-xs text-slate-400">Usada para busca online opcional via Google Places.</p>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Gemini API Key (Para análises de planilhas e pitches com IA)
              </label>
              <input
                type="password"
                value={geminiApiKey}
                onChange={(e) => setGeminiApiKey(e.target.value)}
                placeholder="AIzaSy..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 px-4 py-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 font-mono"
              />
              <p className="text-xs text-slate-400">Necessária para a análise inteligente de planilhas e pitches de vendas.</p>
            </div>
          </div>
        </div>

        {/* WhatsApp Templates Card */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 rounded-2xl shadow-sm space-y-6">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <MessageSquare className="w-5 h-5 text-emerald-500" /> Templates de WhatsApp por Tipo de Lead
          </h2>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            Variáveis disponíveis: <code className="text-indigo-600 dark:text-indigo-400 font-bold">{'{saudacao}'}</code>,{' '}
            <code className="text-indigo-600 dark:text-indigo-400 font-bold">{'{nome_empresa}'}</code>,{' '}
            <code className="text-indigo-600 dark:text-indigo-400 font-bold">{'{cidade}'}</code>,{' '}
            <code className="text-indigo-600 dark:text-indigo-400 font-bold">{'{segmento}'}</code>
          </p>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-rose-600 dark:text-rose-400">Template para Leads "Sem Site"</label>
              <textarea
                value={whatsappTemplate}
                onChange={(e) => setWhatsappTemplate(e.target.value)}
                rows={4}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 p-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 leading-relaxed"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-amber-600 dark:text-amber-400">Template para Leads "Só Rede Social"</label>
              <textarea
                value={whatsappTemplateSocial}
                onChange={(e) => setWhatsappTemplateSocial(e.target.value)}
                rows={4}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 p-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 leading-relaxed"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">Template para Leads "Tem Site"</label>
              <textarea
                value={whatsappTemplateSite}
                onChange={(e) => setWhatsappTemplateSite(e.target.value)}
                rows={4}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 p-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 leading-relaxed"
              />
            </div>
          </div>
        </div>

        {/* Save Bar */}
        <div className="flex items-center justify-between">
          {savedMessage && (
            <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-4 h-4" /> Configurações salvas com sucesso!
            </span>
          )}
          <div className="ml-auto">
            <button
              type="submit"
              className="px-6 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-xl text-sm shadow-lg shadow-indigo-600/25 transition-all"
            >
              Salvar Configurações
            </button>
          </div>
        </div>
      </form>

      {/* n8n Integration Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 rounded-2xl shadow-sm space-y-5">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Webhook className="w-5 h-5 text-indigo-500" /> Integração n8n
          </h2>
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          Configure o nó <strong>HTTP Request</strong> no n8n para registrar envios e respostas de WhatsApp diretamente no CRM em tempo real.
          Todas as rotas exigem o cabeçalho <code className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">x-api-key</code>{' '}
          igual ao secret <code className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">N8N_API_KEY</code> definido nas variáveis
          de ambiente do servidor (Cloud Run / Secrets do AI Studio). A chave nunca fica salva no navegador.
        </p>

        <div className="space-y-2">
          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">URL pública do CRM</label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={publicBaseUrl}
              className="flex-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 px-4 py-2.5 text-sm font-mono text-slate-900 dark:text-white"
            />
            <button
              type="button"
              onClick={() => handleCopy(publicBaseUrl, 'url')}
              className="flex items-center gap-1.5 px-4 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-medium transition-all"
            >
              {copiedKey === 'url' ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
              {copiedKey === 'url' ? 'Copiado' : 'Copiar'}
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800 truncate" title={healthEndpoint}>
              <span className="font-bold text-emerald-600 dark:text-emerald-400 mr-1.5">GET</span>/api/n8n/health
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800 truncate" title={leadsEndpoint}>
              <span className="font-bold text-emerald-600 dark:text-emerald-400 mr-1.5">GET</span>/api/n8n/leads
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800 truncate" title={contactEndpoint}>
              <span className="font-bold text-indigo-600 dark:text-indigo-400 mr-1.5">POST</span>/api/n8n/contact
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800 truncate" title={replyEndpoint}>
              <span className="font-bold text-indigo-600 dark:text-indigo-400 mr-1.5">POST</span>/api/n8n/reply
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Exemplo de curl para buscar fila — GET /api/n8n/leads
            </label>
            <button
              type="button"
              onClick={() => handleCopy(leadsCurlExample, 'leadsCurl')}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 rounded-lg text-xs font-medium transition-all"
            >
              {copiedKey === 'leadsCurl' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedKey === 'leadsCurl' ? 'Copiado' : 'Copiar curl'}
            </button>
          </div>
          <pre className="p-4 rounded-xl bg-slate-900 text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed border border-slate-800">
            {leadsCurlExample}
          </pre>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Exemplo de curl para registrar envio — POST /api/n8n/contact
            </label>
            <button
              type="button"
              onClick={() => handleCopy(contactCurlExample, 'contactCurl')}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 rounded-lg text-xs font-medium transition-all"
            >
              {copiedKey === 'contactCurl' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedKey === 'contactCurl' ? 'Copiado' : 'Copiar curl'}
            </button>
          </div>
          <pre className="p-4 rounded-xl bg-slate-900 text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed border border-slate-800">
            {contactCurlExample}
          </pre>
        </div>
      </div>

      {/* Backup & Restore Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 rounded-2xl shadow-sm space-y-6">
        <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <ShieldAlert className="w-5 h-5 text-amber-500" /> Backup, Restauração e Limpeza de Dados
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Você pode exportar um backup completo em JSON, restaurar seus dados, redefinir as colunas padrão ou limpar todos os leads do CRM.
        </p>

        <div className="flex flex-wrap items-center gap-4 pt-2">
          <button
            type="button"
            onClick={onExportBackup}
            className="flex items-center gap-2 px-5 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-medium rounded-xl text-sm transition-all"
          >
            <Download className="w-4 h-4" /> Exportar Backup JSON
          </button>

          <label className="flex items-center gap-2 px-5 py-2.5 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-medium rounded-xl text-sm transition-all cursor-pointer">
            <Upload className="w-4 h-4" /> Restaurar Backup JSON
            <input type="file" accept=".json" onChange={handleFileImport} className="hidden" />
          </label>

          <button
            type="button"
            onClick={() => {
              onRestoreDefaultColumns();
            }}
            className="flex items-center gap-2 px-5 py-2.5 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-medium rounded-xl text-sm transition-all"
          >
            <RefreshCw className="w-4 h-4" /> Restaurar Colunas Padrão
          </button>

          <button
            type="button"
            onClick={() => {
              askConfirm(
                'Apagar Todos os Leads',
                'ATENÇÃO: Deseja apagar TODOS os leads salvos no CRM? Esta ação não pode ser desfeita.',
                () => {
                  onClearAllLeads();
                },
                'Apagar tudo',
                'Cancelar',
                true
              );
            }}
            className="flex items-center gap-2 px-5 py-2.5 bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900 font-medium rounded-xl text-sm transition-all"
          >
            <Trash2 className="w-4 h-4" /> Apagar Todos os Leads do CRM
          </button>
        </div>
      </div>
    </div>
  );
};
