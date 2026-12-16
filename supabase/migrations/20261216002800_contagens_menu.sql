-- =====================================================================
-- Butigás · 28 · Contadores do menu lateral do depósito
-- Solicitações: pedidos em "Ofertas" (abertos, dentro do raio, que o depósito
-- atende inteiros e ainda não ofertou). Financeiro (dono): faturas fechadas
-- esperando pagamento ou atrasadas.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public.contagens_menu()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; r revendas; v_ofertas int := 0; v_faturas int := 0;
begin
  m := public._exigir_membro();
  select * into r from revendas where id = m.revenda_id;
  if m.papel in ('dono','atendente') then
    -- Mesma regra do filtro "Ofertas" da tela Solicitações
    select count(*) into v_ofertas
      from pedidos p
      join tags t on t.id = p.tag_id
      cross join lateral (select public.distancia_km(r.lat, r.lng, coalesce(p.lat, t.lat), coalesce(p.lng, t.lng)) as km) d
     where p.status = 'aguardando_ofertas' and p.ofertas_ate > now()
       and d.km <= p.raio_km and d.km <= r.raio_km
       and public._vende_tudo(r.tipos_botijao, p.itens)
       and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.revenda_id = r.id);
  end if;
  if m.papel = 'dono' then
    select count(*) into v_faturas from faturas where revenda_id = r.id and status in ('aberta','vencida');
  end if;
  return json_build_object('ofertas', v_ofertas, 'faturas', v_faturas);
end $$;

revoke execute on function public.contagens_menu() from public, anon, authenticated;
grant execute on function public.contagens_menu() to authenticated;
