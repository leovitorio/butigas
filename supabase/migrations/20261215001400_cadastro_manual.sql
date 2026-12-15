-- =====================================================================
-- Butigás · 14 · Cadastro manual de revendas
-- O admin cadastra a revenda (nome, endereço e WhatsApp) e ela já fica ativa.
-- Depois é só enviar o código de acesso. CNPJ e registro ANP ficam pendentes.
-- Quem pediu para não ser contatado (prospects 'descartado') não é cadastrado.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public.admin_criar_revenda(
  p_nome text, p_telefone text, p_endereco text, p_municipio text, p_regiao text,
  p_lat double precision, p_lng double precision)
returns json language plpgsql security definer set search_path = public as $$
declare v_tel text; v_rev uuid;
begin
  perform public._exigir_admin();
  if coalesce(trim(p_nome), '') = '' or coalesce(trim(p_endereco), '') = '' or coalesce(trim(p_municipio), '') = ''
     or coalesce(p_regiao, '') not in ('BH','Itabira') then
    raise exception 'dados_invalidos';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -34 and 6 or p_lng not between -74 and -34 then
    raise exception 'localizacao_obrigatoria';
  end if;
  v_tel := public._normalizar_telefone(p_telefone);
  if exists (select 1 from prospects p where p.status_prospeccao = 'descartado'
              and public._chave_tel(v_tel) in (public._chave_tel(p.telefone1), public._chave_tel(p.telefone2))) then
    raise exception 'prospect_descartado';
  end if;
  if exists (select 1 from revenda_membros m where public._chave_tel(m.telefone) = public._chave_tel(v_tel)) then
    raise exception 'telefone_em_outra_revenda';
  end if;

  insert into revendas (nome, telefone_principal, endereco, municipio, regiao, lat, lng, raio_km, limite_credito)
  values (trim(p_nome), v_tel, trim(p_endereco), trim(p_municipio), p_regiao, p_lat, p_lng, 20, cfg_num('limite_credito_padrao', 300))
  returning id into v_rev;
  perform public._adicionar_membro(v_rev, v_tel, 'dono', null);

  -- Cadastro antigo com o mesmo número: passa a ser esta revenda
  update prospects p set status_prospeccao = 'cadastrado', revenda_id = v_rev
   where p.revenda_id is null
     and public._chave_tel(v_tel) in (public._chave_tel(p.telefone1), public._chave_tel(p.telefone2));
  return json_build_object('ok', true, 'revenda_id', v_rev);
end $$;

revoke execute on function public.admin_criar_revenda(text, text, text, text, text, double precision, double precision) from public, anon, authenticated;
grant execute on function public.admin_criar_revenda(text, text, text, text, text, double precision, double precision) to authenticated;
