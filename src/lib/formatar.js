export const moeda = (v) =>
  v === null || v === undefined || v === '' ? '—'
    : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const soDigitos = (s) => String(s ?? '').replace(/\D/g, '');

// "(31) 99999-9999" -> "+5531999999999"
export function telefoneE164(s) {
  let d = soDigitos(s);
  if (d.length === 10 || d.length === 11) d = '55' + d;
  return /^55\d{10,11}$/.test(d) ? '+' + d : null;
}

// "5531999999999" -> "(31) 99999-9999"
export function telefoneBonito(s) {
  let d = soDigitos(s);
  if (d.startsWith('55') && d.length >= 12) d = d.slice(2);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return s || '';
}

// Máscara enquanto digita
export function mascaraTelefone(s) {
  // Colado com +55 ou com 0 na frente do DDD: fica só DDD + número
  const d = soDigitos(s).replace(/^0+/, '').replace(/^55(?=\d{10,11}$)/, '').slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : '';
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

export function mascaraCep(s) {
  const d = soDigitos(s).slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

export const cnpjBonito = (s) => {
  const d = soDigitos(s);
  return d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : s;
};

// segundos -> "2:05"
export function mmss(seg) {
  const s = Math.max(0, Math.round(seg));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const hora = (iso) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—');
export const dataCurta = (iso) => (iso ? new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('pt-BR') : '—');
export const dataHora = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');

export function haQuanto(iso, agora = Date.now()) {
  const s = Math.max(0, (agora - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'agora';
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  return `há ${Math.floor(s / 86400)} d`;
}

export const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

export function baixarCsv(nome, linhas) {
  const cel = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '﻿' + linhas.map((l) => l.map(cel).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = nome; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Conversa no WhatsApp: no computador abre direto o WhatsApp Web; no celular, onde o
// WhatsApp Web não funciona, abre o aplicativo. Telefone com 55 + DDD + número;
// vazio, a pessoa escolhe o contato no próprio WhatsApp.
export function urlWhatsApp(telefone, texto) {
  const celular = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const t = encodeURIComponent(texto);
  return celular ? `https://wa.me/${telefone}?text=${t}` : `https://web.whatsapp.com/send?${telefone ? `phone=${telefone}&` : ''}text=${t}`;
}
