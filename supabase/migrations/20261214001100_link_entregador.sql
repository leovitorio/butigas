-- =====================================================================
-- Butigás · 11 · Link da entrega para o entregador
-- A revenda manda o link pelo WhatsApp e o entregador avança a entrega sem
-- login: Saiu para entrega -> Chegou no local -> Confirmar (com o código do
-- cliente). O token é próprio: não é o do cliente, e o código de entrega
-- nunca sai por aqui. Terminada a entrega, o link não mostra mais os dados.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

-- Pedidos que já estavam em andamento ganham o link
update public.pedidos set token_entregador = public._token_hex()
 where token_entregador is null and status in ('oferta_escolhida','em_rota');

create or replace function public._pedido_do_link(p_token text)
returns uuid language sql stable security definer set search_path = public as $$
  select id from pedidos where p_token ~ '^[0-9a-f]{32}$' and token_entregador = p_token
$$;

create or replace function public.entrega_por_link(p_token text)
returns json language plpgsql stable security definer set search_path = public as $$
declare p pedidos; t tags; v_rev text;
begin
  select * into p from pedidos where id = public._pedido_do_link(p_token);
  if not found then return null; end if;
  select nome into v_rev from revendas where id = p.revenda_id;
  if p.status not in ('oferta_escolhida','em_rota') then
    return json_build_object('status', p.status, 'revenda_nome', v_rev);
  end if;
  select * into t from tags where id = p.tag_id;
  return json_build_object(
    'status', p.status, 'revenda_nome', v_rev, 'quantidade', p.quantidade, 'itens', p.itens, 'valor', p.valor,
    'nome_cliente', t.nome_cliente, 'telefone_cliente', t.telefone_cliente,
    'endereco', t.endereco_completo, 'lat', t.lat, 'lng', t.lng,
    'prazo_em', p.aceito_em + make_interval(mins => p.tempo_prometido_min),
    'saiu_em', p.saiu_em, 'chegou_em', p.chegou_em, 'travado', p.travado_em is not null,
    'servidor_agora', now());
end $$;

-- p_etapa: 'saiu' ou 'chegou'. Repetir a mesma etapa (toque duplo, sinal ruim) não dá erro.
create or replace function public.avancar_entrega_link(p_token text, p_etapa text)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform public._avancar_entrega(public._pedido_do_link(p_token), p_etapa, null);
  return public.entrega_por_link(p_token);
end $$;

create or replace function public.confirmar_entrega_link(p_token text, p_codigo text,
  p_lat double precision default null, p_lng double precision default null)
returns json language plpgsql security definer set search_path = public as $$
begin
  return public._confirmar_entrega(public._pedido_do_link(p_token), p_codigo, p_lat, p_lng, null);
end $$;

revoke execute on function
  public._pedido_do_link(text), public.entrega_por_link(text),
  public.avancar_entrega_link(text, text), public.confirmar_entrega_link(text, text, double precision, double precision)
  from public, anon, authenticated;
grant execute on function
  public.entrega_por_link(text), public.avancar_entrega_link(text, text),
  public.confirmar_entrega_link(text, text, double precision, double precision)
  to anon, authenticated;
