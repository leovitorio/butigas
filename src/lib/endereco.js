import regioes from '../../config/regioes.json';

// Mesma quantidade de letras do original, sem acento e em minúsculas (para achar posições)
export const simples = (s) => [...s].map((c) => c.normalize('NFD')[0].toLowerCase()).join('');

/**
 * Lê um endereço colado do Google, como "R. Exemplo, 123 - Savassi, Belo Horizonte - MG, 30130-000",
 * e separa rua, bairro, cidade, região e CEP. Sem cidade atendida, devolve null.
 */
export function lerEndereco(texto) {
  const t = String(texto || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const alvo = simples(t);
  let achada = null; // a última cidade do texto; no empate, o nome mais longo
  for (const [regiao, r] of Object.entries(regioes.regioes)) {
    for (const m of r.municipios) {
      const nome = simples(m);
      for (let i = alvo.indexOf(nome); i >= 0; i = alvo.indexOf(nome, i + 1)) {
        const fim = i + nome.length;
        if (/[a-z0-9]/.test(alvo[i - 1] || ' ') || /[a-z0-9]/.test(alvo[fim] || ' ')) continue;
        if (!achada || fim > achada.fim || (fim === achada.fim && i < achada.i)) achada = { i, fim, municipio: m, regiao };
      }
    }
  }
  if (!achada) return null;
  const cep = t.match(/\b(\d{5})-?(\d{3})\b/);
  const antes = t.slice(0, achada.i).replace(/[\s,–-]+$/, '');
  const partes = antes.split(/\s+[-–]\s+/);
  const bairro = partes.length > 1 ? partes.pop().trim() : null;
  return {
    endereco: partes.join(' - ').trim() || t, bairro, municipio: achada.municipio, regiao: achada.regiao,
    cep: cep ? cep[1] + cep[2] : null,
  };
}

/** Região atendida de uma cidade, com o nome oficial dela; null se não atendemos. */
export function acharCidade(nome) {
  const alvo = simples(String(nome || '').normalize('NFC').trim());
  for (const [regiao, r] of Object.entries(regioes.regioes)) {
    const municipio = r.municipios.find((m) => simples(m) === alvo);
    if (municipio) return { municipio, regiao };
  }
  return null;
}

export const ENDERECO_VAZIO = { cep: '', logradouro: '', numero: '', complemento: '', bairro: '', municipio: '' };

/** Separa "Rua X, 123 - Loja 2" em rua e número (tudo depois da primeira vírgula). "S/N" fica "S/N". */
export function separarNumero(texto) {
  const t = String(texto || '').trim();
  const i = t.indexOf(',');
  if (i < 0) return { logradouro: t, numero: '' };
  const numero = t.slice(i + 1).trim();
  return { logradouro: t.slice(0, i).trim(), numero: ehSemNumero(numero) ? 'S/N' : numero };
}

export const ehSemNumero = (n) => /^s\/?n\.?$/i.test(String(n || '').trim());
export const numeroOuSN = (numero) => String(numero || '').trim() || 'S/N';
/** Número obrigatório: um número ou "Sem número" marcado. Devolve a mensagem quando falta. */
export const faltaNumero = (e) => (String(e?.numero || '').trim() ? null : 'Informe o número ou toque em "Sem número (S/N)".');

/** "Rua X, 123", ou "Rua X, S/N" quando o número fica em branco. */
export const ruaENumero = (e) => `${e.logradouro.trim()}, ${numeroOuSN(e.numero)}`;
