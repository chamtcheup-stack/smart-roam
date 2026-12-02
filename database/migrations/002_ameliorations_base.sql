-- ════════════════════════════════════════════════════════════════════
-- Smart Roam — améliorations de la base Supabase
-- Établi d'après la lecture de la base du 02/12/2026 (structure, données de
-- référence, conseillers Supabase de sécurité et de performance).
--
-- À exécuter dans l'éditeur SQL de Supabase, SECTION PAR SECTION, dans
-- l'ordre, après lecture. Aucune instruction ne supprime de données.
-- Le serveur fonctionne déjà sans ces changements : ils corrigent des
-- données, accélèrent les lectures et datent les modifications.
-- Après la section 4, regénérer database/schema_reel.json
-- (database/instantane_schema.sql) puis relancer « npm test ».
-- ════════════════════════════════════════════════════════════════════


-- ════════════════════════════════════════════════════════════════════
-- SECTION 0 — DIAGNOSTIC (lecture seule, à lancer en premier)
-- ════════════════════════════════════════════════════════════════════

-- 0.1 Noms sans apostrophe (« Côte d Ivoire ») affichés tels quels dans l'application.
select 'country' as table_name, country_iso as cle, name_fr as nom from public.country where name_fr like '% d %'
union all
select 'mvno_partner', partner_id::text, name from public.mvno_partner where name like '% d %';

-- 0.2 Consentements en double (doit renvoyer 0 ligne avant la section 3).
select user_id, destination_country, data_type, count(*)
from public.data_sovereignty_consent
group by user_id, destination_country, data_type
having count(*) > 1;


-- ════════════════════════════════════════════════════════════════════
-- SECTION 1 — DONNÉES : apostrophe de « Côte d'Ivoire »
-- Visible à l'inscription (choix du pays) et chez le support.
-- ════════════════════════════════════════════════════════════════════
update public.country set name_fr = 'Côte d''Ivoire' where country_iso = 'CI' and name_fr = 'Côte d Ivoire';
update public.mvno_partner set name = 'Orange Côte d''Ivoire' where name = 'Orange Côte d Ivoire';


-- ════════════════════════════════════════════════════════════════════
-- SECTION 2 — INDEX EN DOUBLE (conseiller « Duplicate Index »)
-- Chaque index en double ralentit les écritures sans rien apporter :
--   - users_phone_number_uq double la contrainte users_phone_number_key ;
--   - esim_profile_iccid_uq (partiel) double esim_profile_iccid_key,
--     l'ICCID étant obligatoire.
-- ════════════════════════════════════════════════════════════════════
drop index if exists public.users_phone_number_uq;
drop index if exists public.esim_profile_iccid_uq;


-- ════════════════════════════════════════════════════════════════════
-- SECTION 3 — INDEX DES LECTURES DU SERVEUR (conseiller « Unindexed
-- foreign keys ») et unicité des consentements
-- Sans eux, chaque écran (numéros, voyages, renvois, historique de change,
-- alertes) parcourt toute la table : imperceptible aujourd'hui, lent avec
-- des milliers de clients.
-- ════════════════════════════════════════════════════════════════════
create index if not exists virtual_number_user_pays_idx      on public.virtual_number (user_id, country_iso);
create index if not exists forwarding_rule_user_idx          on public.forwarding_rule (user_id, is_active, priority);
create index if not exists forwarding_rule_number_idx        on public.forwarding_rule (number_id);
create index if not exists trip_declaration_user_idx         on public.trip_declaration (user_id, status);
create index if not exists travel_history_user_idx           on public.travel_history (user_id);
create index if not exists currency_transaction_user_idx     on public.currency_transaction (user_id, created_at desc);
create index if not exists fraud_alert_user_idx              on public.fraud_alert (user_id, created_at desc);
create index if not exists esim_profile_user_idx             on public.esim_profile (user_id);
create index if not exists esim_profile_number_idx           on public.esim_profile (number_id);
create index if not exists device_user_empreinte_idx         on public.device (user_id, device_fingerprint);
create index if not exists did_pool_pays_idx                 on public.did_pool (country_iso);
create index if not exists audit_log_user_idx                on public.audit_log (user_id);
create index if not exists audit_log_created_idx             on public.audit_log (created_at desc);

-- Un seul consentement par client, pays et type de donnée (le serveur met à
-- jour la ligne existante) : à exécuter seulement si la requête 0.2 est vide.
create unique index if not exists consent_user_pays_type_uq
  on public.data_sovereignty_consent (user_id, destination_country, data_type);


-- ════════════════════════════════════════════════════════════════════
-- SECTION 4 — DATE DE MODIFICATION AUTOMATIQUE (updated_at)
-- users, forwarding_rule et fraud_profile ont une colonne updated_at
-- remplie à la création seulement : elle suivra désormais chaque
-- modification (profil, règle de renvoi, profil de fraude).
-- Fonction de déclencheur uniquement (non appelable directement), chemin
-- de recherche vide, aucun droit d'exécution pour les rôles publics.
-- ════════════════════════════════════════════════════════════════════
create or replace function public.maj_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

revoke execute on function public.maj_updated_at() from public, anon, authenticated;

create or replace trigger users_updated_at
  before update on public.users
  for each row execute function public.maj_updated_at();

create or replace trigger forwarding_rule_updated_at
  before update on public.forwarding_rule
  for each row execute function public.maj_updated_at();

create or replace trigger fraud_profile_updated_at
  before update on public.fraud_profile
  for each row execute function public.maj_updated_at();


-- ════════════════════════════════════════════════════════════════════
-- SECTION 5 — FACULTATIF : distinguer la BCEAO (franc CFA d'Afrique de l'Ouest)
-- La base n'admet que BCE, BEAC et XE comme source de taux : le serveur
-- enregistre « BEAC » pour toute parité fixe du franc CFA, XOF compris.
-- Pour distinguer la BCEAO, exécuter ces deux instructions, puis demander
-- l'adaptation du serveur (algo 17, sourceTauxEnBase).
-- ════════════════════════════════════════════════════════════════════
-- alter table public.currency_transaction drop constraint currency_transaction_rate_source_check;
-- alter table public.currency_transaction add constraint currency_transaction_rate_source_check
--   check (rate_source = any (array['BCE', 'BEAC', 'BCEAO', 'XE']));


-- ════════════════════════════════════════════════════════════════════
-- CONTRÔLE (lecture seule)
-- ════════════════════════════════════════════════════════════════════
select country_iso, name_fr from public.country order by country_iso;
select tablename, indexname from pg_indexes where schemaname = 'public' order by tablename, indexname;
select event_object_table as table_name, trigger_name from information_schema.triggers where trigger_schema = 'public' order by 1;
