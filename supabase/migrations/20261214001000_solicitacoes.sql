-- =====================================================================
-- Butigás · 10 · Tela Solicitações da empresa e raio de entrega
-- A revenda acompanha os pedidos feitos dentro do raio dela (do aberto ao
-- entregue) e o dono define esse raio. Só bairro e distância aparecem:
-- nunca endereço, telefone, nem quem atendeu ou o preço de outra revenda.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create index if not exists pedidos_criado_em_idx on public.pedidos (criado_em desc);

-- Começa em 20 km e vai até 100 km
create or replace function public.definir_raio(p_raio_km numeric)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  if p_raio_km is null or p_raio_km < 1 or p_raio_km > 100 then raise exception 'raio_invalido'; end if;
  update revendas set raio_km = p_raio_km where id = m.revenda_id;
  return json_build_object('ok', true, 'raio_km', p_raio_km);
end $$;

-- Devolve tudo até o raio máximo; a tela filtra pelo raio (assim o dono vê o efeito antes de salvar)
create or replace function public.solicitacoes_revenda(p_dias int default 7)
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; r revendas; v_max numeric := 100; v json;
begin
  m := public._exigir_membro(array['dono','atendente']);
  select * into r from revendas where id = m.revenda_id;

  select coalesce(json_agg(x order by x.criado_em desc), '[]'::json) into v from (
    select p.id as pedido_id, p.criado_em, coalesce(p.bairro, t.bairro) as bairro, coalesce(p.municipio, t.municipio) as municipio, p.quantidade, p.itens, round(d.km::numeric, 1) as distancia_km,
           o.valor as minha_oferta_valor, o.tempo_estimado_min as minha_oferta_tempo,
           (o.id is not null or coalesce(p.revenda_id = r.id, false)) as participei,
           case
             when p.revenda_id = r.id and p.status in ('oferta_escolhida','em_rota') then 'em_entrega'
             when p.revenda_id = r.id and p.status = 'entregue' then 'entregue'
             when p.status = 'cancelado' then 'cancelada'
             when p.status = 'expirado' then 'expirada'
             when p.status = 'aguardando_ofertas' and o.status = 'pendente' then 'aguardando_cliente'
             when p.status = 'aguardando_ofertas' and o.id is not null then 'expirada'
             when p.status = 'aguardando_ofertas' and d.km > p.raio_km then 'busca_perto'
             when p.status = 'aguardando_ofertas' and p.ofertas_ate > now() then 'aberta'
             when p.status = 'aguardando_ofertas' then 'encerrada'
             when o.id is not null then 'nao_escolhida'
             else 'outra'
           end as situacao
      from pedidos p
      join tags t on t.id = p.tag_id
      cross join lateral (select public.distancia_km(r.lat, r.lng, coalesce(p.lat, t.lat), coalesce(p.lng, t.lng)) as km) d
      left join ofertas o on o.pedido_id = p.id and o.revenda_id = r.id
     where p.criado_em >= ((public._hoje_brt() - (least(greatest(coalesce(p_dias, 7), 1), 90) - 1))::timestamp at time zone 'America/Sao_Paulo')
       and ((d.km <= greatest(v_max, r.raio_km) and public._vende_tudo(r.tipos_botijao, p.itens)) or o.id is not null or p.revenda_id = r.id)
     order by p.criado_em desc
     limit 500
  ) x;
  return json_build_object('raio_km', r.raio_km, 'raio_maximo', v_max, 'itens', v);
end $$;

revoke execute on function public.definir_raio(numeric), public.solicitacoes_revenda(int) from public, anon, authenticated;
grant execute on function public.definir_raio(numeric), public.solicitacoes_revenda(int) to authenticated;

-- O dono troca o endereço da revenda. A posição no mapa vai junto, porque o raio é medido a partir dela.
create or replace function public.definir_endereco_revenda(
  p_endereco text, p_municipio text, p_regiao text, p_lat double precision, p_lng double precision)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  if coalesce(trim(p_endereco), '') = '' or coalesce(trim(p_municipio), '') = ''
     or coalesce(p_regiao, '') not in ('BH','Itabira') then
    raise exception 'dados_invalidos';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -34 and 6 or p_lng not between -74 and -34 then
    raise exception 'localizacao_obrigatoria';
  end if;
  update revendas set endereco = trim(p_endereco), municipio = trim(p_municipio), regiao = p_regiao, lat = p_lat, lng = p_lng
   where id = m.revenda_id;
  return json_build_object('ok', true);
end $$;
revoke execute on function public.definir_endereco_revenda(text, text, text, double precision, double precision) from public, anon, authenticated;
grant execute on function public.definir_endereco_revenda(text, text, text, double precision, double precision) to authenticated;
