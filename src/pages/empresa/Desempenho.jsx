import { useEffect, useState } from 'react';
import { ChartColumn } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { telefoneBonito } from '../../lib/formatar.js';

// Compara o bloco atual (últimas 50) com o anterior (51 a 100)
function Metrica({ rotulo, atual, anterior, sufixo = '', menorMelhor = false }) {
  const tem = atual !== null && atual !== undefined;
  const diff = tem && anterior !== null && anterior !== undefined ? Number(atual) - Number(anterior) : null;
  const bom = diff !== null && (menorMelhor ? diff < 0 : diff > 0);
  return (
    <div className="metrica">
      <div className="n">{tem ? `${atual}${sufixo}` : '—'}</div>
      <div className="r">{rotulo}</div>
      {diff !== null && diff !== 0 && (
        <div className={`delta ${bom ? 'bom' : 'ruim'}`}>{diff > 0 ? '▲' : '▼'} {Math.abs(diff)}{sufixo} vs. 50 anteriores</div>
      )}
    </div>
  );
}

export default function Desempenho() {
  const { sb } = useOutletContext();
  const [d, setD] = useState(null);
  const [erro, setErro] = useState(null);
  const carregar = () => rpc(sb, 'desempenho_revenda').then((r) => { setD(r); setErro(null); }).catch(setErro);
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['pedidos', 'revenda_membros'], carregar, { rede: false }); // só as entregas deste depósito

  if (erro && !d) return <Erro erro={erro} onTentar={carregar} />;
  if (!d) return <Carregando />;
  if (!d.total_entregas) return <Vazio icone={ChartColumn} titulo="Ainda sem entregas">Os números aparecem depois das primeiras entregas confirmadas.</Vazio>;
  const a = d.atual || {}, b = d.anterior || {};

  return (
    <div className="pilha">
      <h1>Desempenho</h1>
      <p className="suave">
        Estes são os números que os clientes veem nas suas ofertas, calculados nas últimas 50 entregas.
        {d.total_entregas < 10 && ' Com menos de 10 entregas, o cliente vê o selo “Nova no app”.'}
      </p>
      <div className="comparacao">
        <Metrica rotulo="Mediana do tempo real de entrega" atual={a.mediana_min} anterior={b.mediana_min} sufixo=" min" menorMelhor />
        <Metrica rotulo="Pontualidade (dentro do prazo estimado)" atual={a.pontualidade_pct} anterior={b.pontualidade_pct} sufixo="%" />
        <Metrica rotulo="Atraso médio quando atrasa" atual={a.atraso_medio_min} anterior={b.atraso_medio_min} sufixo=" min" menorMelhor />
        <Metrica rotulo="Tempo estimado médio" atual={a.prometido_medio_min} anterior={b.prometido_medio_min} sufixo=" min" menorMelhor />
        <div className="metrica"><div className="n">{d.total_entregas}</div><div className="r">Entregas no total</div></div>
        <div className="metrica"><div className="n">{d.cancelados_cliente_30d}</div><div className="r">Cancelados pelo cliente (30 dias)</div></div>
        <div className="metrica"><div className="n">{d.trotes_30d}</div><div className="r">Trotes informados (30 dias)</div></div>
        <div className="metrica"><div className="n">{d.pendentes}</div><div className="r">Entregas pendentes agora</div></div>
      </div>
      <div className="cartao">
        <h2>Por entregador (últimas 50)</h2>
        <div className="tabela-rolagem">
          <table className="tabela">
            <thead><tr><th>Entregador</th><th>Entregas</th><th>Mediana</th><th>No prazo</th></tr></thead>
            <tbody>
              {d.por_entregador.map((e) => (
                <tr key={`${e.entregador}-${e.telefone}`}>
                  <td>{e.entregador}{e.telefone && <><br /><small className="suave">{telefoneBonito(e.telefone)}</small></>}</td>
                  <td>{e.entregas}</td><td>{e.mediana_min} min</td><td>{e.pontualidade_pct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
