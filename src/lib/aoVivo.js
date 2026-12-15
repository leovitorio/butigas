import { useEffect, useRef, useState } from 'react';

// Um canal por área (cliente, empresa, admin), dividido por todas as telas abertas.
// O banco manda só o assunto que mudou; cada tela busca os próprios dados de novo.
const centrais = new Map();
function central(sb) {
  if (centrais.has(sb)) return centrais.get(sb);
  const ouvintes = new Set();
  let canal = null, uid = null, jaLigou = false;
  const avisar = (assunto) => ouvintes.forEach((f) => f(assunto));
  function ajustar() {
    if (canal) { sb.removeChannel(canal); canal = null; }
    if (!uid || !ouvintes.size) return;
    const meu = sb.channel(`sinais-${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'sinais' }, ({ new: s }) => avisar(s.assunto))
      .subscribe((estado) => {
        if (estado !== 'SUBSCRIBED' || canal !== meu) return;
        if (jaLigou) avisar(null); // reconectou: busca o que mudou enquanto estava fora
        jaLigou = true;
      });
    canal = meu;
  }
  // O banco só entrega sinais a quem tem sessão: o canal acompanha o login
  sb.auth.onAuthStateChange((_e, sessao) => {
    const novo = sessao?.user?.id ?? null;
    if (novo !== uid) { uid = novo; setTimeout(ajustar, 0); }
  });
  const c = {
    ouvir(f) {
      ouvintes.add(f);
      if (!canal) ajustar();
      return () => {
        ouvintes.delete(f);
        // Ao trocar de tela, a próxima aproveita o mesmo canal
        setTimeout(() => { if (!ouvintes.size && canal) { jaLigou = false; ajustar(); } }, 2000);
      };
    },
  };
  centrais.set(sb, c);
  return c;
}

// Chama recarregar() quando um dos assuntos muda no banco, sem atualizar a página.
// Por garantia também recarrega ao voltar para a aba e a cada `reserva` ms.
// Não faz a primeira carga: isso continua com a tela.
export function useAoVivo(sb, assuntos, recarregar, { ativo = true, reserva = 30000 } = {}) {
  const fn = useRef(recarregar);
  fn.current = recarregar;
  const chave = assuntos.join(',');
  useEffect(() => {
    if (!ativo) return undefined;
    const meus = chave.split(',');
    let espera = null, rodando = false, denovo = false, vivo = true;
    async function rodar() {
      if (!vivo) return;
      if (rodando) { denovo = true; return; }
      rodando = true;
      try { await fn.current(); } catch { /* a própria tela mostra o erro */ }
      rodando = false;
      if (denovo) { denovo = false; agendar(); }
    }
    // Vários sinais juntos viram uma busca só
    const agendar = () => { clearTimeout(espera); espera = setTimeout(rodar, 250); };
    const parar = central(sb).ouvir((assunto) => { if (assunto === null || meus.includes(assunto)) agendar(); });
    const id = setInterval(() => { if (!document.hidden) rodar(); }, reserva);
    const aoVoltar = () => { if (!document.hidden) agendar(); };
    document.addEventListener('visibilitychange', aoVoltar);
    return () => { vivo = false; parar(); clearTimeout(espera); clearInterval(id); document.removeEventListener('visibilitychange', aoVoltar); };
  }, [sb, chave, ativo, reserva]);
}

// Campo que acompanha o valor salvo enquanto a pessoa não mexeu nele.
// Se ela já alterou, o que está na tela fica como está.
export function useRascunho(salvo) {
  const [valor, setValor] = useState(salvo);
  const ultimo = useRef(salvo);
  const texto = JSON.stringify(salvo);
  useEffect(() => {
    const antes = JSON.stringify(ultimo.current);
    if (texto === antes) return;
    ultimo.current = salvo;
    setValor((v) => (JSON.stringify(v) === antes ? salvo : v));
  }, [texto]); // eslint-disable-line react-hooks/exhaustive-deps
  return [valor, setValor];
}
