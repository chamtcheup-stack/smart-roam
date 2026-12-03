-- ════════════════════════════════════════════════════════════════════
-- Smart Roam — règle hybride de conservation des numéros (algo 23)
--
-- DÉJÀ PRÉSENTE dans la base de production : colonnes et statut ajoutés
-- directement dans Supabase le 3 décembre 2026. Ce fichier les décrit pour
-- recréer une base identique (test, autre environnement). Rejouable sans
-- risque : colonnes ajoutées seulement si absentes, contrainte de statut
-- remplacée par la même définition. Aucune donnée existante modifiée.
--
-- Règle (src/algorithms/algo23_nettoyageAutomatique.js) :
--   abonné payant ou keep_forever → numéro gardé à vie ;
--   utilisateur Free → parqué 180 jours (rappels aux jours 120 et 165),
--   puis QUARANTINE 30 jours (récupérable par son propriétaire), puis
--   EXPIRED sans propriétaire (réattribuable, algo 15) ;
--   compte supprimé → libéré après 730 jours.
-- ════════════════════════════════════════════════════════════════════

alter table public.virtual_number
  add column if not exists parked_at         timestamptz,            -- début du parking (délai de conservation)
  add column if not exists released_at       timestamptz,            -- libération (entrée en quarantaine)
  add column if not exists quarantine_until  timestamptz,            -- fin de quarantaine
  add column if not exists warning_1_sent_at timestamptz,            -- rappel du jour 120
  add column if not exists warning_2_sent_at timestamptz,            -- rappel du jour 165
  add column if not exists keep_forever      boolean default false;  -- conservé à vie quel que soit le forfait

alter table public.virtual_number drop constraint if exists virtual_number_status_check;
alter table public.virtual_number add constraint virtual_number_status_check
  check (status in ('AWAITING_ARRIVAL', 'ACTIVE', 'SUSPENDED', 'PARKED', 'QUARANTINE', 'RESERVED', 'EXPIRED'));


-- ════════════════════════════════════════════════════════════════════
-- CONTRÔLE (lecture seule)
-- ════════════════════════════════════════════════════════════════════
select column_name, data_type, column_default from information_schema.columns
where table_schema = 'public' and table_name = 'virtual_number'
  and column_name in ('parked_at', 'released_at', 'quarantine_until', 'warning_1_sent_at', 'warning_2_sent_at', 'keep_forever');
select pg_get_constraintdef(oid) from pg_constraint where conname = 'virtual_number_status_check';
