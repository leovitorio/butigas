import { useCallback, useState } from 'react';
import { SearchX, CircleCheck } from 'lucide-react';
import { useParams } from 'react-router-dom';
import Marca from '../components/Marca.jsx';
import { Carregando, Erro, Vazio, Aviso } from '../components/Estados.jsx';
import LinhaTempo from '../components/LinhaTempo.jsx';
import { supabase, rpc } from '../lib/supabase.js';
import { useIntervalo, useRelogio, useVisivel } from '../lib/hooks.js';
import { hora, mmss, moeda } from '../lib/formatar.js';
import { Compartilhar } from './cliente/PedidoEmAndamento.jsx';
import './cliente/cliente.css';

// /p/:token — acompanhamento público, sem login (consulta a cada 4 s)
export default function Acompanhar() {
  const { token } = useParams();
  const sb = supabase('publico');
  const visivel = useVisivel();
  const [dados, setDados] = useState(undefined);
  const [erro, setErro] = useState(null);
  const agora = useRelogio(dados?.servidor_agora);

  const carregar = useCallback(async () => {
    try { setDados(await rpc(sb, 'acompanhar_pedido', { p_token: token })); setErro(null); } catch (e) { setErro(e); }
  }, [sb, token]);
  const concluido = dados && !['oferta_escolhida', 'em_rota'].includes(dados.status);
  useIntervalo(carregar, visivel && !concluido ? 4000 : null, true);

  let conteudo;
  if (erro && dados === undefined) conteudo = <Erro erro={erro} onTentar={carregar} />;
  else if (dados === undefined) conteudo = <Carregando />;
  else if (dados === null) conteudo = <Vazio icone={SearchX} titulo="Pedido não encontrado">Confira se o link está completo.</Vazio>;
  else if (concluido) conteudo = <div className="cartao"><Vazio icone={CircleCheck} titulo="Pedido concluído" /></div>;
  else {
    const prazo = new Date(new Date(dados.aceito_em).getTime() + dados.tempo_prometido_min * 60000);
    const faltam = (prazo.getTime() - agora) / 1000;
    conteudo = (
      <div className="colunas">
        <div className="pilha">
          <div className="codigo-caixa">
            <strong>Informe ao entregador</strong>
            <div className="codigo-entrega">{dados.codigo_entrega}</div>
            <small>Só diga o código quando o gás estiver na porta.</small>
          </div>
          <div className="cartao centro">
            <h2>{dados.chegou_em ? 'O entregador chegou!' : dados.status === 'em_rota' ? 'O gás saiu para entrega' : 'Pedido confirmado'}</h2>
            <p><strong>{dados.revenda_nome}</strong> · {moeda(dados.valor)}</p>
            {faltam > 0
              ? <p>Chega em até <span className="contagem">{mmss(faltam)}</span><br /><small className="suave">prazo: {hora(prazo.toISOString())}</small></p>
              : <Aviso tipo="alerta">Passou do prazo estimado ({hora(prazo.toISOString())}).</Aviso>}
          </div>
        </div>
        <div className="pilha">
          <div className="cartao"><LinhaTempo status={dados.status} chegou={dados.chegou_em} /></div>
          <Compartilhar token={token} />
          <p className="suave centro">Esta página se atualiza sozinha.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="pagina">
      <header className="cabecalho"><Marca /></header>
      {conteudo}
    </div>
  );
}
