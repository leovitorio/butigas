-- =====================================================================
-- Butigás · CNPJ e autorização da ANP deixam de ser obrigatórios para receber pedidos
-- O depósito recebe pedidos com ou sem os documentos. O painel continua pedindo os dois,
-- destacando que são muito importantes (a venda de gás exige a autorização da ANP).
-- Passado o prazo (prazo_documentos_dias), o dono recebe um lembrete, mas nada é desligado.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

-- Recebe pedidos sempre que não foi excluído; os documentos não desligam mais o depósito
create or replace function public._atendendo_com_documentos() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.cnpj := nullif(regexp_replace(coalesce(new.cnpj, ''), '[^0-9]', '', 'g'), '');
  new.registro_anp := nullif(trim(coalesce(new.registro_anp, '')), '');
  if new.documentos_ate is null and not coalesce(new.aguardando_validacao, false) then
    new.documentos_ate := now() + make_interval(days => cfg_num('prazo_documentos_dias', 7)::int);
  end if;
  new.atendendo := new.excluida_em is null;
  return new;
end $$;
-- Quem tinha parado por falta de documentos volta a receber pedidos
update public.revendas set atendendo = atendendo where not atendendo and excluida_em is null;

-- De hora em hora: passado o prazo sem os documentos, lembra o dono uma vez (sem desligar nada)
create or replace function public._conferir_prazo_documentos() returns json
language plpgsql security definer set search_path = public as $$
declare x record; v_lemb int := 0;
begin
  for x in select id, tipos_botijao from revendas
            where ativa and excluida_em is null and documentos_vencido_em is null and documentos_ate <= now()
              and not public._documentos_completos(cnpj, registro_anp, tipos_botijao) loop
    update revendas set documentos_vencido_em = now() where id = x.id;
    perform public._notificar_revenda(x.id, array['dono'], 'documentos', 'Informe os documentos do depósito',
      case when public._so_agua_tipos(x.tipos_botijao)
           then 'O CNPJ é muito importante: dá segurança aos clientes e protege o seu depósito. Informe em Dados do depósito.'
           else 'O CNPJ e a autorização da ANP são muito importantes: a venda de gás exige a autorização, e os dados dão segurança aos clientes e protegem o seu depósito. Informe em Dados do depósito.' end,
      '/empresa/dados');
    v_lemb := v_lemb + 1;
  end loop;
  return json_build_object('lembretes', v_lemb);
end $$;

-- O dono informa o que tiver: os dois campos são opcionais, mas o que for preenchido é conferido
create or replace function public.definir_documentos_revenda(p_cnpj text, p_registro_anp text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v_cnpj text := regexp_replace(coalesce(p_cnpj, ''), '[^0-9]', '', 'g');
        v_anp text := trim(coalesce(p_registro_anp, ''));
begin
  m := public._exigir_membro(array['dono']);
  if v_cnpj = '' then
    v_cnpj := null;
  else
    if not public._cnpj_valido(v_cnpj) then raise exception 'cnpj_invalido'; end if;
    if exists (select 1 from revendas where cnpj = v_cnpj and id <> m.revenda_id) then raise exception 'cnpj_ja_cadastrado'; end if;
  end if;
  if v_anp = '' then
    v_anp := null;
  -- Registro/autorização da ANP: de 4 a 30 caracteres, com pelo menos 4 números
  elsif length(v_anp) not between 4 and 30 or length(regexp_replace(v_anp, '[^0-9]', '', 'g')) < 4 then
    raise exception 'anp_invalido';
  end if;
  update revendas set cnpj = v_cnpj, registro_anp = v_anp where id = m.revenda_id;
  return json_build_object('ok', true);
end $$;

revoke execute on function public._atendendo_com_documentos(), public._conferir_prazo_documentos() from public, anon, authenticated;
revoke execute on function public.definir_documentos_revenda(text, text) from public, anon;
grant execute on function public.definir_documentos_revenda(text, text) to authenticated;
