-- =====================================================================
-- Butigás · 39 · Visitas aos depósitos (admin)
-- O admin visita os depósitos para apresentar o app: marca a visita com um toque
-- (fica a data), filtra os não visitados e monta a rota na tela.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.revendas add column if not exists visitado_em timestamptz;

create or replace function public.admin_marcar_visita(p_revenda_id uuid, p_visitado boolean)
returns json language plpgsql security definer set search_path = public as $$
declare v timestamptz;
begin
  perform public._exigir_admin();
  update revendas set visitado_em = case when coalesce(p_visitado, true) then now() end
   where id = p_revenda_id returning visitado_em into v;
  if not found then raise exception 'revenda_inexistente'; end if;
  return json_build_object('ok', true, 'visitado_em', v);
end $$;
revoke execute on function public.admin_marcar_visita(uuid, boolean) from public, anon, authenticated;
grant execute on function public.admin_marcar_visita(uuid, boolean) to authenticated;

drop function if exists public.admin_revendas();
create or replace function public.admin_revendas()
returns table (id uuid, nome text, cnpj text, registro_anp text, telefone_principal text, endereco text,
               municipio text, regiao text, lat double precision, lng double precision, raio_km numeric,
               ativa boolean, bloqueada_financeiro boolean, limite_credito numeric, criado_em timestamptz,
               pendentes int, total_entregas int, mediana_min numeric, pontualidade_pct numeric,
               nao_faturado numeric, em_aberto numeric, membros json, teste boolean,
               aguardando_validacao boolean, dono_nunca_entrou boolean, origem text,
               visitado_em timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform public._exigir_admin();
  return query
    select r.id, r.nome, r.cnpj, r.registro_anp, r.telefone_principal, r.endereco, r.municipio, r.regiao,
           r.lat, r.lng, r.raio_km, r.ativa, r.bloqueada_financeiro, r.limite_credito, r.criado_em,
           public._pendentes_revenda(r.id),
           coalesce(e.total_entregas, 0), e.mediana_min, e.pontualidade_pct,
           coalesce((select sum(valor) from lancamentos l where l.revenda_id = r.id and l.fatura_id is null), 0),
           coalesce((select sum(valor_total) from faturas f where f.revenda_id = r.id and f.status in ('aberta','vencida')), 0),
           coalesce((select json_agg(json_build_object('id', mb.id, 'telefone', mb.telefone, 'nome', mb.nome,
                                                       'papel', mb.papel, 'ativo', mb.ativo) order by mb.papel)
                       from revenda_membros mb where mb.revenda_id = r.id), '[]'::json),
           r.teste, r.aguardando_validacao,
           -- O dono nunca abriu o painel: nenhum acesso registrado de um dono deste depósito
           not exists (select 1 from acessos a join revenda_membros d on d.user_id = a.user_id
                        where d.revenda_id = r.id and d.papel = 'dono'),
           r.origem, r.visitado_em
      from revendas r
      left join estatisticas_revenda e on e.revenda_id = r.id
     order by r.regiao, r.nome;
end $$;
revoke execute on function public.admin_revendas() from public, anon, authenticated;
grant execute on function public.admin_revendas() to authenticated;
