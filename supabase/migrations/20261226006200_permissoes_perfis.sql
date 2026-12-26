-- =====================================================================
-- Butigás · 62 · Permissões dos perfis
--   * O suporte ajuda em tudo no painel, menos excluir o depósito.
--   * Recusar um pedido vale para o depósito inteiro: só o dono e o atendente.
--   * Pedido novo avisa o dono e os atendentes junto com os entregadores livres.
-- =====================================================================

create or replace function public.excluir_meu_deposito(p_confirmacao text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; r revendas; v_hist boolean;
begin
  m := public._exigir_membro(array['dono']);
  if m.suporte_ate is not null then raise exception 'suporte_nao_exclui'; end if;
  -- O dono precisa escrever a frase (maiúsculas ou minúsculas, com ou sem acento)
  if upper(translate(trim(coalesce(p_confirmacao, '')), 'óÓ', 'oO')) <> 'EXCLUIR MEU DEPOSITO' then
    raise exception 'confirmacao_exclusao';
  end if;
  select * into r from revendas where id = m.revenda_id for update;
  if exists (select 1 from pedidos where revenda_id = r.id and status in ('oferta_escolhida','em_rota')) then
    raise exception 'deposito_com_entregas';
  end if;
  -- Só bloqueia o que tem valor a pagar: fatura em aberto zerada não impede
  if coalesce((select sum(valor) from lancamentos where revenda_id = r.id and fatura_id is null), 0) > 0
     or coalesce((select sum(valor_total) from faturas where revenda_id = r.id and status in ('aberta','vencida')), 0) > 0 then
    raise exception 'deposito_com_pendencia';
  end if;
  -- Fatura em aberto sem valor: nada a pagar, fica como quitada
  update faturas set status = 'paga', paga_em = now()
   where revenda_id = r.id and status in ('aberta','vencida') and valor_total <= 0;

  update ofertas set status = 'expirada' where revenda_id = r.id and status = 'pendente';
  v_hist := exists (select 1 from pedidos where revenda_id = r.id)
         or exists (select 1 from lancamentos where revenda_id = r.id)
         or exists (select 1 from faturas where revenda_id = r.id);
  if v_hist then
    -- Pedidos e faturas ficam guardados (obrigação fiscal); ninguém entra mais
    update revendas set ativa = false, atendendo = false, excluida_em = now() where id = r.id;
    delete from revenda_membros where revenda_id = r.id;
  else
    delete from ofertas where revenda_id = r.id;
    update prospects set revenda_id = null where revenda_id = r.id;
    delete from revendas where id = r.id;  -- membros e acessos saem junto
  end if;
  perform public._notificar_admins('cadastro_revenda', 'Depósito excluiu o cadastro',
    r.nome || coalesce(' · ' || r.municipio, '') || case when v_hist then '. O histórico de pedidos e faturas ficou guardado.' else '.' end,
    '/admin/revendas');
  return json_build_object('ok', true, 'historico', v_hist);
end $$;

create or replace function public.recusar_pedido(p_pedido_id uuid)
returns json language plpgsql security definer set search_path = public as $f$
declare m revenda_membros; o ofertas; v_nome text;
begin
  m := public._exigir_membro(array['dono','atendente']);
  select * into o from ofertas
   where pedido_id = p_pedido_id and revenda_id = m.revenda_id and status = 'aguardando_aceite' for update;
  if not found then return json_build_object('ok', false, 'erro', 'pedido_indisponivel'); end if;
  update ofertas set status = 'nao_aceita', motivo = 'recusou' where id = o.id;
  select nome into v_nome from revendas where id = m.revenda_id;
  perform public._nova_rodada(p_pedido_id, v_nome);
  return json_build_object('ok', true);
end $f$;

create or replace function public._avisar_escolha(p_revenda_id uuid, p_titulo text, p_corpo text)
returns void language plpgsql security definer set search_path = public as $f$
begin
  insert into notificacoes (user_id, tipo, titulo, corpo, link)
  select m.user_id, 'pedido_para_aceitar', p_titulo, p_corpo, '/empresa'
    from revenda_membros m
   where m.revenda_id = p_revenda_id and m.ativo and m.papel = 'entregador' and not public._entregador_ocupado(m.id);
  perform public._notificar_revenda(p_revenda_id, array['dono','atendente'], 'pedido_para_aceitar', p_titulo, p_corpo, '/empresa');
end $f$;

revoke execute on function public._avisar_escolha(uuid, text, text) from public, anon, authenticated;

-- O suporte não conta como dono: o depósito nunca fica sem um dono de verdade
create or replace function public.desativar_membro(p_membro_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare m revenda_membros; alvo revenda_membros;
begin
  select * into alvo from revenda_membros where id = p_membro_id for update;
  if alvo.id is null then raise exception 'membro_inexistente'; end if;

  if not public.is_admin() then
    m := public._exigir_membro(array['dono']);
    if alvo.revenda_id <> m.revenda_id then raise exception 'membro_inexistente'; end if;
    if alvo.id = m.id then raise exception 'nao_pode_desativar_a_si'; end if;
  end if;

  if alvo.papel = 'dono' and alvo.ativo
     and (select count(*) from revenda_membros where revenda_id = alvo.revenda_id and papel = 'dono' and ativo and suporte_ate is null) <= 1 then
    raise exception 'ultimo_dono';
  end if;

  update revenda_membros set ativo = false where id = alvo.id;
  delete from push_subscriptions where user_id = alvo.user_id;
  update pedidos set entregador_membro_id = null
   where entregador_membro_id = alvo.id and status in ('oferta_escolhida','em_rota');
  return alvo.user_id;
end $$;

create or replace function public.alterar_papel_membro(p_membro_id uuid, p_papel text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; alvo revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  if p_papel not in ('dono','atendente','entregador') then raise exception 'papel_invalido'; end if;
  select * into alvo from revenda_membros where id = p_membro_id and revenda_id = m.revenda_id for update;
  if alvo.id is null then raise exception 'membro_inexistente'; end if;
  if alvo.link_token is not null and p_papel <> alvo.papel then raise exception 'papel_link_fixo'; end if;
  if p_papel = 'dono' and alvo.telefone is null then raise exception 'papel_invalido'; end if;
  if alvo.papel = 'dono' and p_papel <> 'dono'
     and (select count(*) from revenda_membros where revenda_id = m.revenda_id and papel = 'dono' and ativo and suporte_ate is null) <= 1 then
    raise exception 'ultimo_dono';
  end if;
  update revenda_membros set papel = p_papel where id = alvo.id;
  return json_build_object('ok', true);
end $$;

