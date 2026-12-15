-- =====================================================================
-- Butigás · 13 · Valores por entrega e faturas em construção
-- O admin define a comissão de cada tipo de botijão. O valor é fixado no
-- lançamento, quando a entrega é confirmada: mudar depois não altera o que
-- já foi entregue. As chaves ficam em config: comissao_p5, _p8, _p13, _p45;
-- tipo sem valor próprio usa comissao_por_botijao.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public.admin_valores_entrega()
returns json language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  return public._comissoes();
end $$;

-- p_valores: {"P5": 2.00, "P13": 2.50, ...}. Só muda os tipos enviados.
create or replace function public.admin_definir_valores_entrega(p_valores jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare v record;
begin
  perform public._exigir_admin();
  if jsonb_typeof(p_valores) is distinct from 'object' or p_valores = '{}'::jsonb then raise exception 'valor_invalido'; end if;
  for v in select key, value from jsonb_each_text(p_valores) loop
    if v.key not in ('P5','P8','P13','P45') then raise exception 'tipo_invalido'; end if;
    if coalesce(v.value, '') !~ '^[0-9]{1,3}([.][0-9]{1,2})?$' then raise exception 'valor_invalido'; end if;
    insert into config (chave, valor, descricao)
    values ('comissao_' || lower(v.key), v.value, 'Comissão (R$) por botijão ' || v.key || ' entregue')
    on conflict (chave) do update set valor = excluded.valor, atualizado_em = now()
      where config.valor is distinct from excluded.valor;
  end loop;
  return public._comissoes();
end $$;

-- Entregas ainda sem fatura, somadas por revenda. fechada = false: semana atual, ainda somando;
-- fechada = true: semana que já terminou e espera o fechamento de segunda-feira.
create or replace function public.admin_faturas_em_construcao()
returns table (revenda_id uuid, revenda_nome text, fechada boolean, periodo_inicio date, periodo_fim date,
               entregas int, botijoes int, valor_total numeric, ultima_entrega timestamptz,
               fecha_em date, bloqueada_financeiro boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_seg date := date_trunc('week', now() at time zone 'America/Sao_Paulo')::date; -- segunda desta semana
begin
  perform public._exigir_admin();
  return query
    select r.id, r.nome, x.antes,
           case when x.antes then min(x.semana) else v_seg end,
           case when x.antes then v_seg - 1 else v_seg + 6 end,
           count(*)::int, sum(x.quantidade)::int, sum(x.valor), max(x.criado_em),
           case when x.antes then v_seg else v_seg + 7 end, r.bloqueada_financeiro
      from (select l.revenda_id, l.quantidade, l.valor, l.criado_em,
                   date_trunc('week', l.criado_em at time zone 'America/Sao_Paulo')::date as semana,
                   (l.criado_em at time zone 'America/Sao_Paulo')::date < v_seg as antes
              from lancamentos l where l.fatura_id is null) x
      join revendas r on r.id = x.revenda_id
     group by r.id, r.nome, r.bloqueada_financeiro, x.antes
     order by x.antes desc, sum(x.valor) desc, r.nome;
end $$;

revoke execute on function public.admin_valores_entrega(), public.admin_definir_valores_entrega(jsonb),
  public.admin_faturas_em_construcao() from public, anon, authenticated;
grant execute on function public.admin_valores_entrega(), public.admin_definir_valores_entrega(jsonb),
  public.admin_faturas_em_construcao() to authenticated;
