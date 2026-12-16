-- =====================================================================
-- Butigás · 16 · Pagamento das faturas por Pix (Mercado Pago)
-- Depois que a fatura fecha, o dono toca em "Gerar Pix". A Edge Function
-- gerar-pix-fatura cria a cobrança no Mercado Pago e guarda aqui o
-- copia-e-cola e o QR. Quando o Mercado Pago avisa que o Pix caiu
-- (webhook-mercadopago), a fatura vira paga e o bloqueio é recalculado.
-- O token do Mercado Pago fica só nas Edge Functions (secrets), nunca no banco nem no site.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.faturas add column if not exists pix_id         text;
alter table public.faturas add column if not exists pix_copia_cola text;
alter table public.faturas add column if not exists pix_qr         text;
alter table public.faturas add column if not exists pix_expira_em  timestamptz;

-- Dados para pagar uma fatura fechada: só o dono da revenda dela
create or replace function public.fatura_para_pix(p_fatura_id uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; f faturas;
begin
  m := public._exigir_membro(array['dono']);
  select * into f from faturas where id = p_fatura_id and revenda_id = m.revenda_id;
  if not found then raise exception 'fatura_inexistente'; end if;
  if f.status = 'paga' then raise exception 'fatura_paga'; end if;
  return json_build_object('id', f.id, 'valor_total', f.valor_total, 'periodo_inicio', f.periodo_inicio,
    'periodo_fim', f.periodo_fim, 'vencimento', f.vencimento, 'status', f.status,
    'pix_id', f.pix_id, 'pix_copia_cola', f.pix_copia_cola, 'pix_qr', f.pix_qr, 'pix_expira_em', f.pix_expira_em);
end $$;

-- Só a Edge Function (service_role): guarda a cobrança criada no Mercado Pago
create or replace function public._salvar_pix_fatura(p_fatura_id uuid, p_pix_id text, p_copia_cola text,
                                                     p_qr text, p_expira_em timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
  update faturas set pix_id = p_pix_id, pix_copia_cola = p_copia_cola, pix_qr = p_qr, pix_expira_em = p_expira_em
   where id = p_fatura_id and status <> 'paga';
end $$;

-- Só o webhook (service_role), depois de conferir o pagamento na API do Mercado Pago.
-- Vale para o Pix gerado para esta fatura e com o valor completo. Repetir não faz nada.
create or replace function public._confirmar_pix_fatura(p_fatura_id uuid, p_pix_id text, p_valor numeric)
returns json language plpgsql security definer set search_path = public as $$
declare f faturas; v_bloq boolean;
begin
  select * into f from faturas where id = p_fatura_id for update;
  if not found then return json_build_object('ok', false, 'erro', 'fatura_inexistente'); end if;
  if f.status = 'paga' then return json_build_object('ok', true, 'ja_paga', true); end if;
  if f.pix_id is distinct from p_pix_id then return json_build_object('ok', false, 'erro', 'pix_de_outra_cobranca'); end if;
  if p_valor is null or p_valor < f.valor_total then return json_build_object('ok', false, 'erro', 'valor_menor'); end if;
  update faturas set status = 'paga', paga_em = now(), cobranca_gateway_id = 'mercadopago:' || p_pix_id
   where id = f.id;
  v_bloq := public._recalcular_bloqueio(f.revenda_id);
  return json_build_object('ok', true, 'bloqueada_financeiro', v_bloq);
end $$;

revoke execute on function public.fatura_para_pix(uuid),
  public._salvar_pix_fatura(uuid, text, text, text, timestamptz),
  public._confirmar_pix_fatura(uuid, text, numeric) from public, anon, authenticated;
grant execute on function public.fatura_para_pix(uuid) to authenticated;
grant execute on function public._salvar_pix_fatura(uuid, text, text, text, timestamptz),
  public._confirmar_pix_fatura(uuid, text, numeric) to service_role;
