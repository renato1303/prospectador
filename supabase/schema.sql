-- =============================================================================
-- LeadSite CRM - Schema Supabase (PostgreSQL + RLS + Realtime)
-- Execute este script uma única vez no SQL Editor do seu projeto Supabase.
-- =============================================================================

-- 1. Tabela de Leads
create table if not exists public.crm_leads (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  place_id text,
  name text not null,
  segment text not null default 'Comércio',
  city text not null default 'Não informada',
  address text not null default '',
  phone text not null default '',
  normalized_phone text not null default '',
  international_phone_number text,
  rating double precision not null default 0,
  user_rating_count integer not null default 0,
  google_maps_uri text not null default '',
  website_uri text not null default '',
  status text not null default 'no_website' check (status in ('no_website', 'social_only', 'has_website')),
  column_id text not null default 'novo_lead',
  tags jsonb not null default '[]'::jsonb,
  notes text not null default '',
  deal_value double precision not null default 0,
  next_follow_up text,
  loss_reason text,
  history jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_crm_leads_user_phone on public.crm_leads (user_id, normalized_phone);
create index if not exists idx_crm_leads_user_updated on public.crm_leads (user_id, updated_at desc);

-- 2. Tabela de Colunas do Kanban
create table if not exists public.crm_columns (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  title text not null,
  color text not null,
  sort_order integer not null default 0,
  primary key (user_id, id)
);

-- 3. Tabela de Histórico de Buscas / Importações
create table if not exists public.crm_searches (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  segment text not null default '',
  city text not null default '',
  neighborhoods jsonb not null default '[]'::jsonb,
  timestamp timestamptz not null default now(),
  total_found integer not null default 0,
  total_no_website integer not null default 0
);

create index if not exists idx_crm_searches_user_ts on public.crm_searches (user_id, timestamp desc);

-- 4. Tabela de Configurações do Usuário
create table if not exists public.crm_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  google_places_api_key text not null default '',
  gemini_api_key text not null default '',
  whatsapp_template text not null default '',
  whatsapp_template_social text not null default '',
  whatsapp_template_site text not null default '',
  theme text not null default 'light' check (theme in ('light', 'dark')),
  updated_at timestamptz not null default now()
);

-- =============================================================================
-- Row Level Security (RLS) - cada usuário acessa apenas seus próprios dados
-- (O servidor server.ts usa SUPABASE_SERVICE_ROLE_KEY para gravar dados do n8n)
-- =============================================================================

alter table public.crm_leads enable row level security;
alter table public.crm_columns enable row level security;
alter table public.crm_searches enable row level security;
alter table public.crm_settings enable row level security;

drop policy if exists "crm_leads_owner_all" on public.crm_leads;
create policy "crm_leads_owner_all"
  on public.crm_leads
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "crm_columns_owner_all" on public.crm_columns;
create policy "crm_columns_owner_all"
  on public.crm_columns
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "crm_searches_owner_all" on public.crm_searches;
create policy "crm_searches_owner_all"
  on public.crm_searches
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "crm_settings_owner_all" on public.crm_settings;
create policy "crm_settings_owner_all"
  on public.crm_settings
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- =============================================================================
-- Supabase Realtime (para o Kanban atualizar em tempo real sem recarregar)
-- =============================================================================

alter table public.crm_leads replica identity full;
alter table public.crm_columns replica identity full;
alter table public.crm_searches replica identity full;
alter table public.crm_settings replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'crm_leads'
  ) then
    alter publication supabase_realtime add table public.crm_leads;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'crm_columns'
  ) then
    alter publication supabase_realtime add table public.crm_columns;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'crm_searches'
  ) then
    alter publication supabase_realtime add table public.crm_searches;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'crm_settings'
  ) then
    alter publication supabase_realtime add table public.crm_settings;
  end if;
end $$;
