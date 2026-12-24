import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const chave = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const configurado = Boolean(url && chave);

// Um cliente por área, cada um com a própria sessão guardada no aparelho.
// Assim o celular do dono da revenda pode ser também cliente sem misturar logins.
const clientes = {};
// No ambiente de teste (butigas.com.br/teste/) as sessões têm outro nome: o site real fica no mesmo endereço
export const PREFIXO = import.meta.env.VITE_AMBIENTE === 'teste' ? 'butigas-teste-' : 'butigas-';
// Admin dentro do painel de um depósito, com o acesso de suporte liberado pelo dono (só nesta aba)
export const CHAVE_SUPORTE = `${PREFIXO}suporte`;
export const emSuporte = () => { try { return sessionStorage.getItem(CHAVE_SUPORTE) === '1'; } catch { return false; } };

export function supabase(area) {
  if (!configurado) throw new Error('config_ausente');
  if (!clientes[area]) {
    const persistir = area !== 'publico';
    clientes[area] = createClient(url, chave, {
      auth: {
        storageKey: `${PREFIXO}${area}`,
        persistSession: persistir,
        autoRefreshToken: persistir,
        detectSessionInUrl: false,
      },
    });
  }
  return clientes[area];
}

export class ErroApp extends Error {
  constructor(codigo, extra) {
    super(codigo);
    this.codigo = codigo;
    this.extra = extra;
  }
}

// Chama uma RPC e lança ErroApp com o código vindo do banco
export async function rpc(cliente, nome, args = {}) {
  const { data, error } = await cliente.rpc(nome, args);
  if (error) throw new ErroApp(error.message || 'erro', error);
  return data;
}

// Ações de visitante protegidas contra robôs (cadastro de depósito, pedido de código):
// passam pela função "protegido", que confere a verificação anti-robô antes de chamar o banco
export async function rpcProtegido(cliente, acao, params = {}) {
  const { tokenCaptcha } = await import('./turnstile.js');
  const token = await tokenCaptcha();
  const { data, error } = await cliente.functions.invoke('protegido', { body: { acao, params, token } });
  if (error) throw new ErroApp('erro_conexao', error);
  if (!data?.ok) throw new ErroApp(data?.erro || 'erro');
  return data.dados;
}
