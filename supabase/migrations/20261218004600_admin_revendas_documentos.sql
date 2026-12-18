-- =====================================================================
-- Butigás · 46 · Lista de depósitos do admin com a situação dos documentos
-- Traz se os documentos estão completos (só água não precisa da ANP) e até quando vai
-- o prazo de 7 dias, para o selo da lista mostrar a situação certa.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
drop function if exists public.admin_revendas();
create or replace function public.admin_revendas()
returns table (id uuid, nome text, cnpj text, registro_anp text, telefone_principal text, endereco text,
               municipio text, regiao text, lat double precision, lng double precision, raio_km numeric,
               ativa boolean, bloqueada_financeiro boolean, limite_credito numeric, criado_em timestamptz,
               pendentes int, total_entregas int, mediana_min numeric, pontualidade_pct numeric,
               nao_faturado numeric, em_aberto numeric, membros json, teste boolean,
               aguardando_validacao boolean, dono_nunca_entrou boolean, origem text,
               visitado_em timestamptz, documentos_ok boolean, anp_obrigatorio boolean, documentos_ate timestamptz)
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
           r.origem, r.visitado_em,
           public._documentos_completos(r.cnpj, r.registro_anp, r.tipos_botijao), not public._so_agua_tipos(r.tipos_botijao), r.documentos_ate
      from revendas r
      left join estatisticas_revenda e on e.revenda_id = r.id
     order by r.regiao, r.nome;
end $$;
revoke execute on function public.admin_revendas() from public, anon, authenticated;
grant execute on function public.admin_revendas() to authenticated;
