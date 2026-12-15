import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const chave = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const configurado = Boolean(url && chave);

// Um cliente por área, cada um com a própria sessão guardada no aparelho.
// Assim o celular do dono da revenda pode ser também cliente sem misturar logins.
const clientes = {};
export function supabase(area) {
  if (!configurado) throw new Error('config_ausente');
  if (!clientes[area]) {
    const persistir = area !== 'publico';
    clientes[area] = createClient(url, chave, {
      auth: {
        storageKey: `butigas-${area}`,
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
