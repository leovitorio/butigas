-- =====================================================================
-- Butigás · 20 · Ligar e desligar as notificações no celular pelo menu
-- Desligar tira só o cadastro desta conta neste aparelho: se o mesmo
-- celular tiver outra conta (cliente e depósito), a outra continua recebendo.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public.push_ativo(p_endpoint text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from push_subscriptions where user_id = auth.uid() and endpoint = p_endpoint)
$$;

create or replace function public.remover_push(p_endpoint text)
returns json language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  delete from push_subscriptions where user_id = auth.uid() and endpoint = p_endpoint;
  return json_build_object('ok', true);
end $$;

revoke execute on function public.push_ativo(text), public.remover_push(text) from public, anon, authenticated;
grant execute on function public.push_ativo(text), public.remover_push(text) to authenticated;
