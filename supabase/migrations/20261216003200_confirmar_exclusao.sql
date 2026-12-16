-- =====================================================================
-- Butigás · 32 · Excluir o depósito só escrevendo "EXCLUIR MEU DEPOSITO"
-- A frase é conferida também no banco, não só na tela.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
drop function if exists public.excluir_meu_deposito();
create or replace function public.excluir_meu_deposito(p_confirmacao text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; r revendas; v_hist boolean;
begin
  m := public._exigir_membro(array['dono']);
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
revoke execute on function public.excluir_meu_deposito(text) from public, anon, authenticated;
grant execute on function public.excluir_meu_deposito(text) to authenticated;
