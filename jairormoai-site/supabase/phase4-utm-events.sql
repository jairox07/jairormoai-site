-- ============================================================
-- jairoromo.ai — Phase 4: Origen / UTM del Kit Editor IA
-- NO aplicada todavía. Correr en Supabase SQL Editor ANTES de
-- publicar el código que escribe en public.utm_events.
-- Es idempotente (se puede correr dos veces sin romper nada).
--
-- Privacidad: solo origen (utm_*), página, tipo de evento y fecha.
-- No hay IP, user agent, cookies, user_id ni datos personales.
-- ============================================================

create table if not exists public.utm_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  event_type text not null check (event_type in ('visit', 'buy_click')),
  page text not null check (char_length(page) <= 100),
  -- 'directo' cuando no hubo utm_* (así los grupos nunca son null)
  utm_source text not null default 'directo' check (char_length(utm_source) <= 60),
  utm_medium text not null default 'directo' check (char_length(utm_medium) <= 60),
  utm_campaign text not null default '' check (char_length(utm_campaign) <= 60)
);

create index if not exists utm_events_created_at_idx on public.utm_events (created_at desc);
create index if not exists utm_events_type_created_idx on public.utm_events (event_type, created_at desc);

-- RLS activo y SIN políticas: anon/authenticated no pueden leer ni escribir.
-- Solo el service role (que salta RLS) puede insertar y leer: la inserción
-- ocurre únicamente en POST /api/kit-editor-ia/evento (servidor) y la lectura
-- únicamente en GET /api/admin/utm (servidor, verificado como admin).
alter table public.utm_events enable row level security;
revoke all on public.utm_events from anon, authenticated;
grant select, insert on public.utm_events to service_role;

-- Resumen agregado para el admin (evita traer miles de filas al servidor).
create or replace function public.utm_summary(since timestamptz default null)
returns table (
  event_type text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  total bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  select e.event_type, e.utm_source, e.utm_medium, e.utm_campaign, count(*)::bigint
  from public.utm_events e
  where since is null or e.created_at >= since
  group by 1, 2, 3, 4
  order by 5 desc;
$$;

revoke all on function public.utm_summary(timestamptz) from public, anon, authenticated;
grant execute on function public.utm_summary(timestamptz) to service_role;
