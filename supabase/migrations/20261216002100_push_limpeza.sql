-- =====================================================================
-- Butigás · 21 · Limpeza dos aparelhos que não recebem mais notificação
-- Quando o navegador troca a inscrição (app atualizado, dados limpos), a antiga
-- passa a ser recusada pelo Google/Microsoft. A Edge Function apaga essas por aqui
-- (a service_role não apaga direto na tabela).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public._remover_pushes(p_endpoints text[])
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from push_subscriptions where endpoint = any(p_endpoints);
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public._remover_pushes(text[]) from public, anon, authenticated;
grant execute on function public._remover_pushes(text[]) to service_role;
