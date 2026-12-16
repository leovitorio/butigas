-- =====================================================================
-- Butigás · 13 · Comissão e faturas em construção
-- O admin define a comissão: uma porcentagem do valor de cada entrega
-- (config comissao_percentual, 1% no início). O valor é fixado no lançamento,
-- quando a entrega é confirmada: mudar depois não altera o que já foi entregue.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
-- A comissão era por tipo de botijão: essas funções saíram
drop function if exists public.admin_valores_entrega();
drop function if exists public.admin_definir_valores_entrega(jsonb);
delete from config where chave in ('comissao_p5', 'comissao_p8', 'comissao_p13', 'comissao_p45');

create or replace function public.admin_comissao()
returns json language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  return json_build_object('percentual', cfg_num('comissao_percentual', 1));
end $$;

-- De 0 a 30%, com até 2 casas
create or replace function public.admin_definir_comissao(p_percentual numeric)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  if p_percentual is null or p_percentual < 0 or p_percentual > 30 or p_percentual <> round(p_percentual, 2) then
    raise exception 'valor_invalido';
  end if;
  insert into config (chave, valor, descricao)
  values ('comissao_percentual', p_percentual::text, 'Comissão (%) sobre o valor de cada entrega')
  on conflict (chave) do update set valor = excluded.valor, atualizado_em = now()
    where config.valor is distinct from excluded.valor;
  return json_build_object('percentual', cfg_num('comissao_percentual', 1));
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

revoke execute on function public.admin_comissao(), public.admin_definir_comissao(numeric),
  public.admin_faturas_em_construcao() from public, anon, authenticated;
grant execute on function public.admin_comissao(), public.admin_definir_comissao(numeric),
  public.admin_faturas_em_construcao() to authenticated;
