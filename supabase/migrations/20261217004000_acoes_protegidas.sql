-- =====================================================================
-- Butigás · 40 · Ações de visitante protegidas contra robôs
-- Cadastrar depósito e pedir código passam pela função "protegido" (que confere a
-- verificação anti-robô); o banco não aceita mais a chamada direta de visitante.
-- O pedido de cadastro pelo Jãozin (antigo) não é mais usado: também sai do ar para visitante.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
revoke execute on function public.cadastrar_deposito(text, text, text, text, text, double precision, double precision),
  public.pedir_codigo_empresa(text), public.solicitar_cadastro_revenda(text, text, text)
  from public, anon, authenticated;
grant execute on function public.cadastrar_deposito(text, text, text, text, text, double precision, double precision),
  public.pedir_codigo_empresa(text), public.solicitar_cadastro_revenda(text, text, text)
  to service_role;
