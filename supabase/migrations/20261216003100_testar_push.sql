-- =====================================================================
-- Butigás · 31 · Botão "Testar" das notificações no celular
-- Manda um aviso pelo servidor para a própria conta (o mesmo caminho dos avisos de
-- verdade). No máximo 5 por hora, para não virar brincadeira.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public.testar_push()
returns json language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  select count(*) into v_n from notificacoes where user_id = auth.uid() and tipo = 'teste' and criado_em > now() - interval '1 hour';
  if v_n >= 5 then raise exception 'muitas_tentativas'; end if;
  perform public._notificar(auth.uid(), 'teste', 'Teste do servidor',
    'Este aviso veio pelo servidor, como os avisos de verdade. Está tudo certo!', '/');
  return json_build_object('ok', true, 'aparelhos', (select count(*) from push_subscriptions where user_id = auth.uid()));
end $$;
revoke execute on function public.testar_push() from public, anon, authenticated;
grant execute on function public.testar_push() to authenticated;
