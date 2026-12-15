// Revendas de GLP autorizadas pela ANP (dados públicos).
// A ANP não libera CORS, então o pedido passa pelo próprio site: /api/anp é repassado
// para https://revendedoresapi.anp.gov.br/v1/glp (vite.config.js no local, vercel.json em produção).
// Ela também recusa (429) depois de uns 15 pedidos seguidos. Por isso buscamos o estado inteiro
// (5.000 registros por página, MG = 2 páginas) e filtramos os municípios aqui.
import { esperar } from './geo.js';

const VALIDADE_MS = 30 * 60 * 1000;
const guardadas = new Map(); // uf -> { em, lista }

const so = (v) => String(v ?? '').replace(/\D/g, '');
const limpo = (v) => String(v ?? '').replace(/\s+/g, ' ').trim() || null;
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().trim();

async function pagina(uf, numero) {
  for (let tentativa = 0; ; tentativa++) {
    let limite = false;
    try {
      const r = await fetch(`/api/anp?uf=${uf}&numeropagina=${numero}`, {
        headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(60000),
      });
      limite = r.status === 429;
      if (!r.ok) throw new Error(`ANP respondeu ${r.status}`);
      const corpo = await r.json(); // HTML no lugar do JSON (repasse não configurado) também cai no catch
      if (!Array.isArray(corpo?.data)) throw new Error('resposta inesperada da ANP');
      return corpo;
    } catch (e) {
      if (tentativa >= 2) throw e;
      await esperar(limite ? 35000 : 2000); // o limite da ANP leva cerca de 1 minuto para liberar
    }
  }
}

async function listaDoEstado(uf) {
  const g = guardadas.get(uf);
  if (g && Date.now() - g.em < VALIDADE_MS) return g.lista;
  const primeira = await pagina(uf, 1);
  const lista = [...primeira.data];
  const total = Number(primeira.searchPageFilter?.totalPagina) || 1;
  for (let n = 2; n <= total; n++) lista.push(...(await pagina(uf, n)).data);
  guardadas.set(uf, { em: Date.now(), lista });
  return lista;
}

// Revendas dos municípios pedidos. Lança erro se a ANP não responder.
export async function buscarRevendasAnp(municipios, uf = 'MG') {
  const nomes = new Map(municipios.map((m) => [semAcento(m), m]));
  return (await listaDoEstado(uf))
    .filter((x) => nomes.has(semAcento(x.municipio)) && so(x.cnpj).length === 14)
    .map((x) => ({
      cnpj: so(x.cnpj),
      razao_social: limpo(x.razaoSocial),
      endereco: [limpo(x.endereco), limpo(x.complemento)].filter(Boolean).join(' - ') || null,
      bairro: limpo(x.bairro),
      cep: so(x.cep) || null,
      municipio: nomes.get(semAcento(x.municipio)), // com acento, como na configuração das regiões
      registro_anp: limpo(x.autorizacao),
      distribuidora: limpo(x.distribuidora),
    }));
}
