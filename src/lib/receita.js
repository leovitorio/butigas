// Consulta pública de CNPJ na Receita Federal pela BrasilAPI (gratuita, com CORS).
// https://brasilapi.com.br/docs#tag/CNPJ
import { esperar } from './geo.js';

export const CNAE_GLP = 4784900; // 4784-9/00 Comércio varejista de gás liquefeito de petróleo (GLP)

const so = (v) => String(v ?? '').replace(/\D/g, '');
const limpo = (v) => String(v ?? '').replace(/\s+/g, ' ').trim() || null;

// Retorna os dados do CNPJ, null se não existir; lança erro em falha de rede.
// Em limite de uso (429) espera e tenta de novo.
export async function consultarCnpj(cnpj, { sinal } = {}) {
  for (let tentativa = 0; tentativa < 4; tentativa++) {
    let r;
    try {
      r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${so(cnpj)}`, { signal: sinal });
    } catch (e) {
      // Recusa momentânea da BrasilAPI chega sem CORS, como se fosse erro de rede: espera e repete
      if (sinal?.aborted) throw e;
      await esperar(2000 * (tentativa + 1)); continue;
    }
    if (r.status === 404) return null;
    if (r.status === 429 || r.status >= 500) { await esperar(4000 * (tentativa + 1)); continue; }
    if (!r.ok) throw new Error(`BrasilAPI respondeu ${r.status}`);
    return r.json();
  }
  throw new Error('BrasilAPI indisponível no momento');
}

// Onde o CNAE de GLP aparece: 'principal', 'secundario' ou null
export function origemCnaeGlp(d) {
  if (Number(d?.cnae_fiscal) === CNAE_GLP) return 'principal';
  if ((d?.cnaes_secundarios || []).some((c) => Number(c.codigo) === CNAE_GLP)) return 'secundario';
  return null;
}

export const ativaNaReceita = (d) => Number(d?.situacao_cadastral) === 2 || String(d?.descricao_situacao_cadastral).toUpperCase() === 'ATIVA';

// Campos do prospect a partir da resposta da BrasilAPI
export function camposDaReceita(d) {
  const logradouro = [limpo(d.descricao_tipo_de_logradouro), limpo(d.logradouro)].filter(Boolean).join(' ');
  const numero = limpo(d.numero);
  const complemento = limpo(d.complemento);
  const tel = (t) => (so(t).length >= 10 ? so(t) : null);
  return {
    razao_social: limpo(d.razao_social),
    nome_fantasia: limpo(d.nome_fantasia),
    endereco: logradouro ? [logradouro, numero].filter(Boolean).join(', ') + (complemento ? ` - ${complemento}` : '') : null,
    bairro: limpo(d.bairro),
    cep: so(d.cep).length === 8 ? so(d.cep) : null,
    telefone1: tel(d.ddd_telefone_1),
    telefone2: tel(d.ddd_telefone_2),
    email: limpo(d.email)?.toLowerCase() ?? null,
    data_inicio_atividade: /^\d{4}-\d{2}-\d{2}$/.test(d.data_inicio_atividade || '') ? d.data_inicio_atividade : null,
  };
}
