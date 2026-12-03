-- ════════════════════════════════════════════════════════════════════
-- Smart Roam — notifications et photos de profil
--
-- Section 1 : table des notifications (centre de notifications de
-- l'application, notifications push). Section 2 : espace de stockage privé
-- des photos de profil (users.avatar_url) ; le serveur le crée aussi de
-- lui-même au premier envoi s'il manque. Aucune donnée existante modifiée.
-- ════════════════════════════════════════════════════════════════════


-- ════════════════════════════════════════════════════════════════════
-- SECTION 1 — Notifications
-- Accès par le serveur seulement (clé secrète) : RLS activée, sans règle
-- d'accès public, comme les autres tables.
-- ════════════════════════════════════════════════════════════════════
create table if not exists public.notification (
  notification_id  uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.users (user_id) on delete cascade,
  type             text not null check (type in (
                     'ARRIVAL', 'RETURN', 'FRAUD', 'NUMBER_SUSPENDED', 'NUMBER_RESTORED',
                     'PLAN', 'PLAN_RENEWAL', 'PAYMENT', 'RESIDENCE', 'KYC', 'SECURITY')),
  title            text not null,
  body             text not null,
  data             jsonb,
  read_at          timestamptz,
  pushed_at        timestamptz,
  created_at       timestamptz not null default now()
);

create index if not exists notification_user_idx on public.notification (user_id, created_at desc);
alter table public.notification enable row level security;


-- ════════════════════════════════════════════════════════════════════
-- SECTION 2 — Photos de profil (Supabase Storage)
-- Espace privé : les photos sont servies par l'API, jamais en accès public.
-- ════════════════════════════════════════════════════════════════════
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;


-- ════════════════════════════════════════════════════════════════════
-- CONTRÔLE (lecture seule)
-- ════════════════════════════════════════════════════════════════════
select column_name, data_type from information_schema.columns
where table_schema = 'public' and table_name = 'notification' order by ordinal_position;
select id, public, file_size_limit from storage.buckets where id = 'avatars';
