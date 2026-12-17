-- Firma de riesgos pedida al crear la orden y correo inmediato.
--
-- con_ingreso: la firma se pidió en el ingreso del equipo. En ese caso el
-- correo de ingreso no sale al crear la orden: sale una sola vez, cuando el
-- cliente firma, ya con la aceptación de riesgos (ver src/lib/firmasRiesgo.ts).
--
-- Realtime: Pixit se entera de la firma en el momento y manda el correo en
-- segundos, en vez de esperar la revisión periódica. Las suscripciones
-- respetan la RLS de la tabla, así que cada empresa solo recibe las suyas.

alter table public.firmas_riesgo
  add column if not exists con_ingreso boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'firmas_riesgo'
  ) then
    alter publication supabase_realtime add table public.firmas_riesgo;
  end if;
end;
$$;
