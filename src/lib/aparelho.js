// Token do aparelho, guardado no localStorage (com try/catch: Safari privado e afins)
const CHAVE = 'butigas-aparelho';
let memoria = null;

function gerar() {
  if (crypto?.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function idDoAparelho() {
  try {
    let id = localStorage.getItem(CHAVE);
    if (!id) { id = gerar(); localStorage.setItem(CHAVE, id); }
    return id;
  } catch {
    memoria = memoria || gerar();
    return memoria;
  }
}

export function lerLocal(chave, padrao = null) {
  try { const v = localStorage.getItem(chave); return v === null ? padrao : JSON.parse(v); } catch { return padrao; }
}
export function gravarLocal(chave, valor) {
  try { localStorage.setItem(chave, JSON.stringify(valor)); } catch { /* sem armazenamento */ }
}
