-- Cada entregador leva até 3 entregas ao mesmo tempo (decisão de 2026-12-21: o entregador escolhe o veículo).
-- "Ocupado" passa a ser "no limite": com menos de 3 entregas em andamento ele ainda recebe aviso e aceita.

insert into public.config (chave, valor, descricao) values
  ('entregas_por_entregador', '3', 'Quantas entregas em andamento cada entregador pode ter ao mesmo tempo')
on conflict (chave) do nothing;

create or replace function public._entregador_ocupado(p_membro_id uuid, p_exceto uuid default null)
returns boolean language sql stable security definer set search_path = public as $$
  select count(*) >= greatest(cfg_num('entregas_por_entregador', 3)::int, 1)
    from pedidos
   where entregador_membro_id = p_membro_id and status in ('oferta_escolhida','em_rota')
     and id is distinct from p_exceto
$$;
revoke execute on function public._entregador_ocupado(uuid, uuid) from public, anon, authenticated;
