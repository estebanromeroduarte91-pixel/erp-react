-- Firma de aceptación de riesgos de una reparación.
--
-- El técnico marca los riesgos en la orden y le manda al cliente un link
-- (public/firmar-riesgos.html). El cliente ve sus datos ya cargados desde la
-- orden, lee los riesgos y firma con el dedo. Queda guardado con fecha, IP y
-- dispositivo como respaldo del taller.
--
-- Mismo diseño que `aprobaciones` (supabase/19_aprobaciones_publica.sql): la
-- tabla solo la ve la empresa dueña, y el link público entra únicamente por
-- dos funciones SECURITY DEFINER acotadas por token.
--
-- Lo que el cliente firmó se guarda tal cual se le mostró (datos, riesgos y
-- declaración copiados al crear el link) y una vez firmado no se puede
-- modificar ni borrar: es la prueba de que aceptó.

create table if not exists public.firmas_riesgo (
  token text primary key,
  empresa_id uuid not null,
  orden_id text not null,
  orden_num text,
  cliente text,
  rut text,
  equipo text,
  trabajo text,
  taller text,
  sucursal text,
  logo_url text,
  riesgos jsonb not null default '[]'::jsonb,
  declaracion text not null,
  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'firmado', 'anulado')),
  firma text,
  firmado_en timestamptz,
  firma_ip text,
  firma_user_agent text,
  correo_enviado_en timestamptz,
  creado_en timestamptz not null default now(),
  creado_por uuid default auth.uid(),
  constraint firmas_riesgo_riesgos_array check (jsonb_typeof(riesgos) = 'array' and jsonb_array_length(riesgos) > 0)
);

create index if not exists firmas_riesgo_orden_idx
  on public.firmas_riesgo (empresa_id, orden_id, creado_en desc);
create index if not exists firmas_riesgo_correo_pendiente_idx
  on public.firmas_riesgo (empresa_id)
  where estado = 'firmado' and correo_enviado_en is null;

alter table public.firmas_riesgo enable row level security;

drop policy if exists "empresa aisla firmas_riesgo" on public.firmas_riesgo;
create policy "empresa aisla firmas_riesgo"
on public.firmas_riesgo
for all
using (empresa_id = public.mi_empresa_id())
with check (empresa_id = public.mi_empresa_id());

-- Una firma hecha es inmutable. Desde la app solo se puede marcar que ya se
-- envió el correo; el resto lo cambia únicamente firmar_riesgo().
create or replace function public.fn_firmas_riesgo_proteger()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    if old.estado = 'firmado' then
      raise exception 'Una firma de riesgos ya firmada no se puede borrar';
    end if;
    return old;
  end if;

  if old.estado = 'firmado' then
    if (to_jsonb(new) - 'correo_enviado_en') is distinct from (to_jsonb(old) - 'correo_enviado_en') then
      raise exception 'Una firma de riesgos ya firmada no se puede modificar';
    end if;
    return new;
  end if;

  -- Antes de firmar, lo que se le muestra al cliente no cambia: para cambiar
  -- los riesgos se anula el link y se crea otro.
  if new.estado <> 'anulado'
     and (new.riesgos, new.declaracion, new.cliente, new.rut, new.equipo, new.trabajo)
         is distinct from
         (old.riesgos, old.declaracion, old.cliente, old.rut, old.equipo, old.trabajo) then
    raise exception 'Para cambiar los riesgos, anula este link y crea uno nuevo';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_firmas_riesgo_proteger on public.firmas_riesgo;
create trigger trg_firmas_riesgo_proteger
before update or delete on public.firmas_riesgo
for each row execute function public.fn_firmas_riesgo_proteger();

-- Lo que ve el cliente al abrir el link. Nunca devuelve el empresa_id ni la
-- firma de otra persona: solo los datos de ese token.
create or replace function public.get_firma_riesgo_publica(p_token text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare v json;
begin
  select json_build_object(
    'orden_num', orden_num, 'cliente', cliente, 'rut', rut, 'equipo', equipo,
    'trabajo', trabajo, 'taller', taller, 'sucursal', sucursal, 'logo_url', logo_url,
    'riesgos', riesgos, 'declaracion', declaracion, 'estado', estado, 'firmado_en', firmado_en
  ) into v
  from public.firmas_riesgo
  where token = p_token and estado <> 'anulado';
  return v;
end;
$$;

-- Guarda la firma una sola vez. La IP sale de la cabecera que pone el
-- gateway de Supabase, no de lo que mande el navegador.
create or replace function public.firmar_riesgo(p_token text, p_firma text, p_user_agent text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
  v_ip text;
begin
  if p_firma is null
     or left(p_firma, 22) <> 'data:image/png;base64,'
     or length(p_firma) > 400000 then
    return false;
  end if;

  begin
    v_ip := split_part(current_setting('request.headers', true)::json->>'x-forwarded-for', ',', 1);
  exception when others then
    v_ip := null;
  end;

  update public.firmas_riesgo
     set estado = 'firmado',
         firma = p_firma,
         firmado_en = now(),
         firma_ip = nullif(btrim(v_ip), ''),
         firma_user_agent = left(p_user_agent, 400)
   where token = p_token and estado = 'pendiente';
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

-- Varios computadores con Pixit abierto revisan si hay firmas nuevas para
-- mandar el correo al cliente. Solo el primero que reclama una lo envía.
create or replace function public.reclamar_correo_firma_riesgo(p_token text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare v_count int;
begin
  update public.firmas_riesgo
     set correo_enviado_en = now()
   where token = p_token
     and empresa_id = public.mi_empresa_id()
     and estado = 'firmado'
     and correo_enviado_en is null;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

revoke all on function public.get_firma_riesgo_publica(text) from public;
revoke all on function public.firmar_riesgo(text, text, text) from public;
revoke all on function public.reclamar_correo_firma_riesgo(text) from public;
grant execute on function public.get_firma_riesgo_publica(text) to anon, authenticated;
grant execute on function public.firmar_riesgo(text, text, text) to anon, authenticated;
grant execute on function public.reclamar_correo_firma_riesgo(text) to authenticated;
