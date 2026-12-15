-- =====================================================================
-- Butigás · 06 · Importação de prospects pela busca do app (ANP + Receita)
-- O admin busca no app as revendas de GLP autorizadas pela ANP, confirma
-- o CNAE 4784-9/00 na Receita (BrasilAPI) e importa aqui.
-- Nunca muda o status de quem já existe: um "descartado" (pediu para não
-- ser contatado) continua descartado.
-- =====================================================================
create or replace function public.admin_importar_prospects(p_itens jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  it jsonb;
  v_cnpj text;
  v_ins int := 0;
  v_upd int := 0;
  v_ign int := 0;
  v_novo boolean;
begin
  perform public._exigir_admin();
  if jsonb_typeof(p_itens) is distinct from 'array' then raise exception 'dados_invalidos'; end if;
  if jsonb_array_length(p_itens) > 1000 then raise exception 'muitos_itens'; end if;

  for it in select * from jsonb_array_elements(p_itens) loop
    v_cnpj := regexp_replace(coalesce(it->>'cnpj', ''), '[^0-9]', '', 'g');
    if v_cnpj !~ '^[0-9]{14}$'
       or coalesce(it->>'regiao', '') not in ('BH','Itabira')
       or coalesce(it->>'cnae_origem', '') not in ('principal','secundario')
       or coalesce(trim(it->>'municipio'), '') = '' then
      v_ign := v_ign + 1;
      continue;
    end if;

    insert into prospects (cnpj, razao_social, nome_fantasia, cnae_origem, regiao, municipio, bairro, endereco, cep,
                           telefone1, telefone2, email, data_inicio_atividade, ativo_receita, registro_anp, anp_verificado)
    values (v_cnpj,
            nullif(trim(it->>'razao_social'), ''),
            nullif(trim(it->>'nome_fantasia'), ''),
            it->>'cnae_origem',
            it->>'regiao',
            trim(it->>'municipio'),
            nullif(trim(it->>'bairro'), ''),
            nullif(trim(it->>'endereco'), ''),
            nullif(regexp_replace(coalesce(it->>'cep', ''), '[^0-9]', '', 'g'), ''),
            nullif(regexp_replace(coalesce(it->>'telefone1', ''), '[^0-9]', '', 'g'), ''),
            nullif(regexp_replace(coalesce(it->>'telefone2', ''), '[^0-9]', '', 'g'), ''),
            nullif(lower(trim(it->>'email')), ''),
            case when it->>'data_inicio_atividade' ~ '^\d{4}-\d{2}-\d{2}$' then (it->>'data_inicio_atividade')::date end,
            true,
            nullif(trim(it->>'registro_anp'), ''),
            nullif(trim(it->>'registro_anp'), '') is not null)
    on conflict (cnpj) do update set
      -- só completa o que está vazio; status, observações e descarte ficam como estão
      razao_social          = coalesce(prospects.razao_social, excluded.razao_social),
      nome_fantasia         = coalesce(prospects.nome_fantasia, excluded.nome_fantasia),
      bairro                = coalesce(prospects.bairro, excluded.bairro),
      endereco              = coalesce(prospects.endereco, excluded.endereco),
      cep                   = coalesce(prospects.cep, excluded.cep),
      telefone1             = coalesce(prospects.telefone1, excluded.telefone1),
      telefone2             = coalesce(prospects.telefone2, excluded.telefone2),
      email                 = coalesce(prospects.email, excluded.email),
      data_inicio_atividade = coalesce(prospects.data_inicio_atividade, excluded.data_inicio_atividade),
      ativo_receita         = true,
      registro_anp          = coalesce(excluded.registro_anp, prospects.registro_anp),
      anp_verificado        = prospects.anp_verificado or excluded.anp_verificado
    returning (xmax = 0) into v_novo;

    if v_novo then v_ins := v_ins + 1; else v_upd := v_upd + 1; end if;
  end loop;

  return json_build_object('inseridos', v_ins, 'atualizados', v_upd, 'ignorados', v_ign);
end $$;

revoke execute on function public.admin_importar_prospects(jsonb) from public, anon, authenticated;
grant execute on function public.admin_importar_prospects(jsonb) to authenticated;
