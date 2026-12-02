-- ════════════════════════════════════════════════════════════════════
-- Smart Roam — photographie de la structure de la base (LECTURE SEULE)
--
-- Produit le JSON de database/schema_reel.json (clé « tables ») :
-- colonnes, types, valeurs par défaut, champs obligatoires, valeurs
-- autorisées (contraintes CHECK) et unicités de chaque table du schéma
-- public. Aucune donnée n'est lue.
--
-- Après une modification du schéma dans Supabase :
--   1. exécuter cette requête dans l'éditeur SQL ;
--   2. remplacer la valeur de « tables » dans database/schema_reel.json
--      par le résultat, et mettre à jour « releve_le » ;
--   3. lancer npm test : les tests confrontent le serveur à ces règles.
-- ════════════════════════════════════════════════════════════════════

with colonnes as (
  select c.table_name, c.column_name, c.ordinal_position, c.udt_name, c.is_nullable = 'YES' as nullable, c.column_default
  from information_schema.columns c
  where c.table_schema = 'public'
),
checks as (
  select cl.relname as table_name, a.attname as column_name,
         array(select m[1] from regexp_matches(pg_get_constraintdef(co.oid), '''([^'']*)''::(?:text|character varying)', 'g') as m) as valeurs
  from pg_constraint co
  join pg_class cl on cl.oid = co.conrelid
  join pg_namespace n on n.oid = cl.relnamespace
  join pg_attribute a on a.attrelid = cl.oid and a.attnum = co.conkey[1]
  where n.nspname = 'public' and co.contype = 'c' and array_length(co.conkey, 1) = 1
),
index_uniques as (
  select distinct cl.relname as table_name, i.indisprimary as primaire,
         (select array_agg(a.attname order by a.attname) from pg_attribute a where a.attrelid = cl.oid and a.attnum = any(i.indkey)) as colonnes
  from pg_index i
  join pg_class cl on cl.oid = i.indrelid
  join pg_namespace n on n.oid = cl.relnamespace
  where n.nspname = 'public' and i.indisunique
)
select json_object_agg(t.table_name, json_build_object(
  'cle', (select u.colonnes[1] from index_uniques u where u.table_name = t.table_name and u.primaire limit 1),
  'uniques', (select json_agg(distinct array_to_string(u.colonnes, ',')) from index_uniques u where u.table_name = t.table_name and not u.primaire),
  'colonnes', (select json_object_agg(c.column_name, json_build_object('type', c.udt_name, 'nul', c.nullable, 'defaut', c.column_default) order by c.ordinal_position) from colonnes c where c.table_name = t.table_name),
  'valeurs', (select json_object_agg(k.column_name, k.valeurs) from checks k where k.table_name = t.table_name)
) order by t.table_name) as tables
from information_schema.tables t
where t.table_schema = 'public' and t.table_type = 'BASE TABLE';
