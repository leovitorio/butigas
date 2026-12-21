import { useEffect, useState } from 'react';
import { Handshake } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { dataHora } from '../../lib/formatar.js';

const pct = (n) => (n == null ? '—' : `${String(Number(n)).replace('.', ',')}%`);

// Respostas da pesquisa de parceria (o link vai no convite de cada depósito)
export default function Pesquisa() {
  const { sb } = useOutletContext();
  const [d, setD] = useState(null);
  const [erro, setErro] = useState(null);
  const carregar = () => rpc(sb, 'admin_pesquisas').then((r) => { setD(r); setErro(null); }).catch(setErro);
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['notificacoes'], carregar, { rede: false }); // cada resposta avisa o admin

  if (erro && !d) return <Erro erro={erro} onTentar={carregar} />;
  if (!d) return <Carregando />;

  return (
    <div className="pilha">
      <h1 className="ic-texto"><Handshake size={26} />Pesquisa de parceria</h1>
      <p className="suave">O link vai no final do convite de cada depósito e aceita uma resposta só, por isso dá para saber quem respondeu.</p>
      {!d.enviadas ? (
        <Vazio icone={Handshake} titulo="Nenhuma pesquisa enviada ainda">Envie o convite a um depósito em Depósitos: o link da pesquisa vai junto.</Vazio>
      ) : (
        <>
          <div className="comparacao">
            <div className="metrica"><div className="n">{d.respondidas}/{d.enviadas}</div><div className="r">Responderam</div></div>
            <div className="metrica"><div className="n">{d.sim}</div><div className="r">Querem ser parceiros</div></div>
            <div className="metrica"><div className="n">{d.nao}</div><div className="r">Não querem agora</div></div>
            <div className="metrica"><div className="n">{pct(d.comissao_mediana)}</div><div className="r">Comissão justa (mediana) · média {pct(d.comissao_media)}</div></div>
            <div className="metrica"><div className="n">{d.semanal} · {d.mensal}</div><div className="r">Fatura semanal · mensal</div></div>
          </div>
          <div className="cartao">
            <div className="tabela-rolagem">
              <table className="tabela">
                <thead><tr><th>Depósito</th><th>Parceiro?</th><th>Comissão justa</th><th>Fatura</th><th>Resposta</th></tr></thead>
                <tbody>
                  {d.itens.map((x) => (
                    <tr key={x.revenda_id}>
                      <td>{x.deposito}{x.municipio && <><br /><small className="suave">{x.municipio}</small></>}</td>
                      <td>{x.quer_parceria == null ? '—' : x.quer_parceria ? <span className="selo selo-ok">Sim</span> : <span className="selo selo-erro">Não</span>}</td>
                      <td>{pct(x.comissao_pct)}</td>
                      <td>{x.fatura_periodo === 'semanal' ? 'Semanal' : x.fatura_periodo === 'mensal' ? 'Mensal' : '—'}</td>
                      <td>{x.respondida_em ? dataHora(x.respondida_em) : <small className="suave">Aguardando · enviada {dataHora(x.enviada_em)}</small>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
