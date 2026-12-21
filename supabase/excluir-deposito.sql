-- =====================================================================
-- Butigás · Excluir um depósito e TUDO o que é dele (não dá para desfazer)
-- Rode no Supabase: SQL Editor > New query > cole > preencha o nome e o contato > Run.
--
-- Apaga: pedidos do depósito (e as opções, o feed e as comissões deles),
-- faturas, comissões, opções que ele apareceu em pedidos de outros,
-- membros e links (com o login, os avisos, as notificações e os aparelhos),
-- códigos de acesso, pesquisa, sinais, a parada na rota de visitas e o
-- cadastro de prospecção ligado a ele. As faturas em aberto são perdidas.
--
-- Tudo roda junto: se der erro em qualquer passo, nada é apagado.
-- =====================================================================

-- O depósito é achado pelo nome (ou parte dele) e pelo contato: o WhatsApp do depósito
-- ou o celular de um dos membros, do jeito que quiser: (31) 99999-9999, 31999999999...
-- Os dois precisam bater com o MESMO depósito; se achar nenhum ou mais de um, nada é apagado.
do $$
declare
  v_busca_nome    text := 'NOME DO DEPÓSITO';  -- << nome do depósito
  v_busca_contato text := '(31) 99999-9999';   -- << WhatsApp do depósito ou celular de um membro
  v_fone    text;
  v_achados int;
  v_lista   text;
  v_id      uuid;
  v_nome    text;
  v_tel     text;
  v_usuarios uuid[];
  v_fones   text[];
  v_pedidos int; v_faturas int; v_lanc int; v_membros int; v_logins int;
begin
  -- Contato só com números e o 55 do Brasil na frente, como fica salvo
  v_fone := regexp_replace(v_busca_contato, '\D', '', 'g');
  if length(v_fone) in (10, 11) then v_fone := '55' || v_fone; end if;
  if length(trim(v_busca_nome)) < 3 or length(v_fone) not in (12, 13) then
    raise exception 'Preencha o nome do depósito e o contato com DDD';
  end if;

  select count(*), string_agg(r.nome || ' (' || coalesce(r.municipio, '?') || ')', ', ')
    into v_achados, v_lista
    from revendas r
   where r.nome ilike '%' || trim(v_busca_nome) || '%'
     and (r.telefone_principal = v_fone
          or exists (select 1 from revenda_membros m where m.revenda_id = r.id and m.telefone = v_fone));
  if v_achados = 0 then
    raise exception 'Depósito não encontrado com o nome "%" e o contato %', v_busca_nome, v_busca_contato;
  elsif v_achados > 1 then
    raise exception 'Mais de um depósito com esse nome e contato: %. Escreva o nome completo.', v_lista;
  end if;
  select r.id into v_id
    from revendas r
   where r.nome ilike '%' || trim(v_busca_nome) || '%'
     and (r.telefone_principal = v_fone
          or exists (select 1 from revenda_membros m where m.revenda_id = r.id and m.telefone = v_fone));

  select nome, telefone_principal into v_nome, v_tel from revendas where id = v_id for update;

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
