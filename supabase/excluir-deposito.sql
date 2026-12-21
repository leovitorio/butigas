-- =====================================================================
-- Butigás · Excluir um depósito e TUDO o que é dele (não dá para desfazer)
-- Rode no Supabase: SQL Editor > New query > cole > troque o ID > Run.
--
-- Apaga: pedidos do depósito (e as opções, o feed e as comissões deles),
-- faturas, comissões, opções que ele apareceu em pedidos de outros,
-- membros e links (com o login, os avisos, as notificações e os aparelhos),
-- códigos de acesso, pesquisa, sinais, a parada na rota de visitas e o
-- cadastro de prospecção ligado a ele. As faturas em aberto são perdidas.
--
-- Tudo roda junto: se der erro em qualquer passo, nada é apagado.
-- =====================================================================

-- 1) Confira antes qual é o depósito (busque pelo nome):
-- select id, nome, municipio, telefone_principal, teste from revendas where nome ilike '%nome do depósito%';

-- 2) Troque o ID abaixo e rode:
do $$
declare
  v_id      uuid := '00000000-0000-0000-0000-000000000000';  -- << ID DO DEPÓSITO
  v_nome    text;
  v_tel     text;
  v_usuarios uuid[];
  v_fones   text[];
  v_pedidos int; v_faturas int; v_lanc int; v_membros int; v_logins int;
begin
  select nome, telefone_principal into v_nome, v_tel from revendas where id = v_id for update;
  if not found then raise exception 'Depósito % não encontrado', v_id; end if;

  -- Quem entra por este depósito (os logins de admin nunca são apagados)
  select coalesce(array_agg(user_id), '{}'), coalesce(array_agg(telefone) filter (where telefone is not null), '{}')
    into v_usuarios, v_fones
    from revenda_membros where revenda_id = v_id;
  v_fones := v_fones || coalesce(v_tel, '');
  select count(*) into v_membros from revenda_membros where revenda_id = v_id;

  -- Comissões e faturas
  delete from lancamentos
   where revenda_id = v_id or pedido_id in (select id from pedidos where revenda_id = v_id);
  get diagnostics v_lanc = row_count;
  delete from faturas where revenda_id = v_id;
  get diagnostics v_faturas = row_count;

  -- Pedidos que apontam para uma opção deste depósito (inclusive de quem não aceitou)
  update pedidos set oferta_id = null
   where oferta_id in (select id from ofertas where revenda_id = v_id);
  -- Pedidos do depósito (as opções e o feed deles saem junto)
  delete from pedidos where revenda_id = v_id;
  get diagnostics v_pedidos = row_count;
  -- Opções em que ele apareceu nos pedidos de outros depósitos
  delete from ofertas where revenda_id = v_id;

  -- Restos sem ligação direta
  delete from codigos_empresa where telefone = any (v_fones);
  delete from otp_pendentes where telefone = any (v_fones);
  update rotas_dia set paradas = array_remove(paradas, v_id) where v_id = any (paradas);
  delete from prospects where revenda_id = v_id;

  -- O depósito (membros, links, acessos e pesquisa saem junto)
  delete from revendas where id = v_id;

  -- Logins dos membros e links (notificações, avisos e sessões saem junto)
  delete from auth.users
   where id = any (v_usuarios) and id not in (select user_id from admins);
  get diagnostics v_logins = row_count;
  -- Avisos que os próprios gatilhos criaram durante a exclusão
  delete from sinais where revenda_id = v_id;

  raise notice 'Excluído: % · % pedido(s), % fatura(s), % comissão(ões), % membro(s)/link(s), % login(s)',
    v_nome, v_pedidos, v_faturas, v_lanc, v_membros, v_logins;
end $$;
