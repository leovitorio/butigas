import { useEffect, useRef, useState } from 'react';

// Avisos de mudança pelos canais privados do Realtime (migration 23). O banco diz só QUAL assunto
// mudou; cada tela busca os próprios dados de novo. A permissão é conferida uma vez, ao entrar no canal.
//   u:<usuário>  o que é de quem está conectado (cliente, membro do depósito)
//   admin        tudo, no painel do admin
//   rede         pedidos e ofertas abertos; o depósito só recarrega se o pedido for perto dele
const centrais = new Map();
const redes = new Map(); // posição e raio do depósito conectado, para filtrar os avisos da rede
const areaDe = (sb) => String(sb.auth?.storageKey || '').replace(/^butigas-/, '');

function km(lat1, lng1, lat2, lng2) {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lng2 - lng1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

/** O painel do depósito informa onde ele está e o raio: avisos de pedidos longe dele são ignorados. */
export function definirRede(sb, { lat, lng, raio }) {
  if (lat != null && lng != null) redes.set(sb, { lat: Number(lat), lng: Number(lng), raio: Number(raio) || 20 });
}

function central(sb) {
  if (centrais.has(sb)) return centrais.get(sb);
  const ouvintes = new Set();
  let canais = [], uid = null, geracao = 0;
  const avisar = (assunto, atraso = 0, daRede = false) => ouvintes.forEach((f) => f(assunto, atraso, daRede));

  async function ajustar() {
    const minha = ++geracao;
    canais.forEach((c) => sb.removeChannel(c)); canais = [];
    if (!uid || !ouvintes.size) return;
    try { await sb.realtime.setAuth(); } catch { /* segue com o token que houver */ }
    if (minha !== geracao) return;
    const topicos = ['u:' + uid];
    if (areaDe(sb) === 'admin') topicos.push('admin');
    if (areaDe(sb) === 'empresa') topicos.push('rede');
    for (const topico of topicos) {
      let jaLigou = false;
      const canal = sb.channel(topico, { config: { private: true } })
        .on('broadcast', { event: 'sinal' }, ({ payload }) => {
          if (topico !== 'rede') { avisar(payload?.assunto); return; }
          const r = redes.get(sb);
          if (r && payload?.lat != null && km(r.lat, r.lng, Number(payload.lat), Number(payload.lng)) > Math.min(r.raio, Number(payload.raio) || r.raio) + 1.5) return;
          // Muitos depósitos recebem o mesmo aviso: espalha as buscas em até 1,5 s para não chegarem todas juntas
          avisar(payload?.assunto, Math.random() * 1500, true);
        })
        .subscribe((estado) => {
          if (estado !== 'SUBSCRIBED' || minha !== geracao) return;
          if (jaLigou) avisar(null); // reconectou: busca o que mudou enquanto estava fora
          jaLigou = true;
        });
      canais.push(canal);
    }
  }
  // O banco só entrega avisos a quem tem sessão: os canais acompanham o login
  sb.auth.onAuthStateChange((_e, sessao) => {
    const novo = sessao?.user?.id ?? null;
    if (novo !== uid) { uid = novo; setTimeout(ajustar, 0); }
  });
  const c = {
    ouvir(f) {
      ouvintes.add(f);
      if (!canais.length) ajustar();
      return () => {
        ouvintes.delete(f);
        // Ao trocar de tela, a próxima aproveita os mesmos canais
        setTimeout(() => { if (!ouvintes.size && canais.length) ajustar(); }, 2000);
      };
    },
  };
  centrais.set(sb, c);
  return c;
}

// Chama recarregar() quando um dos assuntos muda no banco, sem atualizar a página.
// Por garantia também recarrega ao voltar para a aba e a cada `reserva` ms.
// Não faz a primeira carga: isso continua com a tela.
// rede: false ignora os avisos de pedidos de outros depósitos (só interessam os deste depósito ou deste usuário).
export function useAoVivo(sb, assuntos, recarregar, { ativo = true, reserva = 30000, rede = true, minimo = 0 } = {}) {
  const fn = useRef(recarregar);
  fn.current = recarregar;
  const chave = assuntos.join(',');
  useEffect(() => {
    if (!ativo) return undefined;
    const meus = chave.split(',');
    let espera = null, rodando = false, denovo = false, vivo = true, ultimo = 0;
    async function rodar() {
      if (!vivo) return;
      if (rodando) { denovo = true; return; }
      rodando = true; ultimo = Date.now();
      try { await fn.current(); } catch { /* a própria tela mostra o erro */ }
      rodando = false;
      if (denovo) { denovo = false; agendar(); }
    }
    // Vários sinais juntos viram uma busca só; telas pesadas (minimo) buscam no máximo uma vez a cada 'minimo' ms
    const agendar = (atraso = 0) => {
      clearTimeout(espera);
      espera = setTimeout(rodar, Math.max(250 + atraso, ultimo + minimo - Date.now()));
    };
    const parar = central(sb).ouvir((assunto, atraso, daRede) => {
      if (daRede && !rede) return;
      if (assunto === null || meus.includes(assunto)) agendar(atraso);
    });
    const id = setInterval(() => { if (!document.hidden) rodar(); }, reserva);
    const aoVoltar = () => { if (!document.hidden) agendar(); };
    document.addEventListener('visibilitychange', aoVoltar);
    return () => { vivo = false; parar(); clearTimeout(espera); clearInterval(id); document.removeEventListener('visibilitychange', aoVoltar); };
  }, [sb, chave, ativo, reserva, rede, minimo]);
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
