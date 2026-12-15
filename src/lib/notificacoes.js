import { useCallback, useEffect, useState } from 'react';

const LIMITE = 40;
const CAMPOS = 'id, tipo, titulo, corpo, link, lida_em, criado_em';

// Notificações do usuário logado nesta área (cliente, empresa ou admin).
// Carrega as últimas, recebe as novas pelo Realtime e recarrega ao voltar para a aba.
export function useNotificacoes(sb, ativo = true) {
  const [uid, setUid] = useState(null);
  const [itens, setItens] = useState([]);
  const [nova, setNova] = useState(null); // a última que chegou ao vivo (para o aviso flutuante)

  useEffect(() => {
    if (!ativo) return undefined;
    let vivo = true;
    sb.auth.getSession().then(({ data: { session } }) => { if (vivo) setUid(session?.user?.id ?? null); });
    const { data } = sb.auth.onAuthStateChange((_e, session) => setUid(session?.user?.id ?? null));
    return () => { vivo = false; data.subscription.unsubscribe(); };
  }, [sb, ativo]);

  const carregar = useCallback(async () => {
    const { data, error } = await sb.from('notificacoes').select(CAMPOS)
      .order('criado_em', { ascending: false }).limit(LIMITE);
    if (!error && data) setItens(data);
  }, [sb]);

  useEffect(() => {
    if (!ativo || !uid) { setItens([]); return undefined; }
    carregar();
    const canal = sb.channel(`notificacoes-${uid}-${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notificacoes', filter: `user_id=eq.${uid}` },
        ({ new: n }) => {
          setItens((l) => (l.some((x) => x.id === n.id) ? l : [n, ...l].slice(0, LIMITE)));
          setNova(n);
        })
      .subscribe();
    // Garantia caso o tempo real caia: recarrega de tempos em tempos e ao voltar para a aba
    const id = setInterval(() => { if (!document.hidden) carregar(); }, 60000);
    const aoVoltar = () => { if (!document.hidden) carregar(); };
    document.addEventListener('visibilitychange', aoVoltar);
    return () => { sb.removeChannel(canal); clearInterval(id); document.removeEventListener('visibilitychange', aoVoltar); };
  }, [sb, ativo, uid, carregar]);

  // ids nulo = todas
  const marcarLidas = useCallback(async (ids = null) => {
    const agora = new Date().toISOString();
    setItens((l) => l.map((x) => (!x.lida_em && (!ids || ids.includes(x.id)) ? { ...x, lida_em: agora } : x)));
    await sb.rpc('marcar_notificacoes_lidas', { p_ids: ids });
  }, [sb]);

  return { itens, naoLidas: itens.filter((x) => !x.lida_em).length, nova, marcarLidas, carregar, pronto: Boolean(uid) };
}
