import { useEffect, useRef, useState } from 'react';
import { Check, CircleCheck, Copy, Lock, QrCode, ReceiptText } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio, Aviso } from '../../components/Estados.jsx';
import Modal from '../../components/Modal.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { useCarregando } from '../../lib/carregando.js';
import { dataCurta, dataHora, moeda } from '../../lib/formatar.js';
import { mensagemErro } from '../../lib/erros.js';
import { contar } from '../../lib/botijoes.js';

const SELO = { aberta: ['A pagar', 'selo-alerta'], vencida: ['Vencida', 'selo-erro'], paga: ['Paga', 'selo-ok'] };
const proximaSegunda = (ini) => { const d = new Date(`${ini}T12:00:00`); d.setDate(d.getDate() + 7); return d.toISOString().slice(0, 10); };

export default function Financeiro() {
  const { sb } = useOutletContext();
  const [d, setD] = useState(null);
  const [erro, setErro] = useState(null);
  const [pagando, setPagando] = useState(null); // fatura com o Pix aberto
  const carregar = () => rpc(sb, 'financeiro_revenda').then((r) => { setD(r); setErro(null); }).catch(setErro);
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['faturas', 'lancamentos', 'revendas', 'config'], carregar);

  if (erro && !d) return <Erro erro={erro} onTentar={carregar} />;
  if (!d) return <Carregando />;
  const devedor = Number(d.nao_faturado) + Number(d.em_aberto);
  const uso = Math.min(100, (100 * devedor) / Math.max(1, Number(d.limite_credito)));
  const faturaAtual = pagando && d.faturas.find((f) => f.id === pagando);

  return (
    <div className="pilha">
      <h1>Financeiro</h1>
      {d.bloqueada_financeiro && <Aviso tipo="erro">Seu depósito está bloqueado: não recebe pedidos novos até o pagamento ser confirmado.</Aviso>}
      <div className="comparacao">
        <div className="metrica"><div className="n">{moeda(d.semana_valor)}</div><div className="r">Esta semana · {contar(d.semana_botijoes)}</div></div>
        <div className="metrica"><div className="n">{moeda(d.nao_faturado)}</div><div className="r">Fatura em aberto</div></div>
        <div className="metrica"><div className="n">{moeda(d.em_aberto)}</div><div className="r">Faturas a pagar</div></div>
        <div className="metrica">
          <div className="n">{moeda(d.limite_credito)}</div><div className="r">Limite de crédito · usado {moeda(devedor)}</div>
          <div className={`barra mt ${uso >= 90 ? 'barra-alerta' : ''}`}><div style={{ width: `${uso}%` }} /></div>
        </div>
      </div>
      <div className="colunas">
        <div className="cartao">
          <h2>Como pagar</h2>
          {d.comissao_percentual != null && (
            <p>Comissão do Butigás: <strong>{String(Number(d.comissao_percentual)).replace('.', ',')}%</strong> do valor de cada entrega.</p>
          )}
          <p>A fatura fecha toda segunda-feira e vence em 3 dias. Quando ela fechar, o botão <strong>Gerar Pix</strong> fica liberado aqui embaixo: pague pelo app do seu banco com o QR Code ou o Pix copia e cola.</p>
          <p className="suave">A confirmação é na hora, pelo Mercado Pago: não precisa enviar comprovante. Depois de {d.carencia_dias} dias de atraso, os pedidos novos são pausados.</p>
        </div>
        <div className="cartao">
          <h2>Faturas</h2>
          <ul className="faturas-lista">
            {Number(d.nao_faturado) > 0 && (
              <li className="fatura-item em-aberto">
                <div className="fatura-dados">
                  <strong>Semana atual · {moeda(d.nao_faturado)}</strong>
                  <small className="suave">Em aberto, ainda somando as entregas · fecha em {dataCurta(proximaSegunda(d.semana_inicio))}</small>
                </div>
                <span className="selo selo-info">Em aberto</span>
                <button type="button" className="btn btn-peq" disabled title="Disponível quando a fatura fechar"><Lock size={16} />Gerar Pix</button>
              </li>
            )}
            {d.faturas.map((f) => (
              <li key={f.id} className="fatura-item">
                <div className="fatura-dados">
                  <strong>{moeda(f.valor_total)}</strong>
                  <small className="suave">Semana de {dataCurta(f.periodo_inicio)} a {dataCurta(f.periodo_fim)} · {f.status === 'paga' ? `paga em ${dataCurta(f.paga_em)}` : `vence ${dataCurta(f.vencimento)}`}</small>
                </div>
                <span className={`selo ${SELO[f.status][1]}`}>{SELO[f.status][0]}</span>
                {f.status !== 'paga' && <button type="button" className="btn btn-peq" onClick={() => setPagando(f.id)}><QrCode size={16} />{f.pix_ativo ? 'Ver Pix' : 'Gerar Pix'}</button>}
              </li>
            ))}
          </ul>
          {Number(d.nao_faturado) === 0 && d.faturas.length === 0 && <Vazio icone={ReceiptText} titulo="Nenhuma fatura ainda" />}
        </div>
      </div>
      {pagando && <PagarPix sb={sb} fatura={faturaAtual} onFechar={() => setPagando(null)} />}
    </div>
  );
}

// Gera o Pix no Mercado Pago (Edge Function) e mostra QR Code e copia e cola. Fica "paga" sozinha quando cair.
function PagarPix({ sb, fatura, onFechar }) {
  const [pix, setPix] = useState(null);
  const [erro, setErro] = useState(null);
  const [copiado, setCopiado] = useState(false);
  const paga = fatura?.status === 'paga';
  useCarregando(!pix && !erro && !paga, 'Gerando o seu Pix…');

  const gerando = useRef(false); // nunca pede dois Pix ao mesmo tempo
  async function gerar() {
    if (gerando.current) return;
    gerando.current = true;
    setErro(null); setPix(null);
    try {
      const { data, error } = await sb.functions.invoke('gerar-pix-fatura', { body: { fatura_id: fatura.id } });
      // Função não publicada ou fora do ar: o Pix ainda não está ligado
      if (error) throw new Error(error.name === 'FunctionsHttpError' && error.context?.status !== 404 ? 'pix_falhou' : 'pix_nao_configurado');
      if (!data?.ok) throw new Error(data?.erro || 'pix_falhou');
      setPix(data);
    } catch (e) { setErro(e); } finally { gerando.current = false; }
  }
  useEffect(() => { if (fatura && !paga) gerar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function copiar() {
    try { await navigator.clipboard.writeText(pix.copia_cola); setCopiado(true); setTimeout(() => setCopiado(false), 2500); } catch { /* */ }
  }

  return (
    <Modal aberto onFechar={onFechar} titulo={paga ? 'Pagamento confirmado' : 'Pagar com Pix'}>
      {paga ? (
        <div className="pix-pago">
          <CircleCheck size={56} />
          <p><strong>Recebemos {moeda(fatura.valor_total)}.</strong> Obrigado! A fatura já aparece como paga.</p>
          <button type="button" className="btn btn-bloco" onClick={onFechar}>Fechar</button>
        </div>
      ) : erro ? (
        <>
          <Aviso tipo="erro">{mensagemErro(erro)}</Aviso>
          <button type="button" className="btn btn-bloco" onClick={gerar}>Tentar de novo</button>
        </>
      ) : pix && (
        <div className="pix-caixa">
          <p className="pix-valor">{moeda(pix.valor)}</p>
          {pix.qr && <img className="pix-qr" src={`data:image/png;base64,${pix.qr}`} alt="QR Code do Pix" width="220" height="220" />}
          <p className="suave">Abra o app do seu banco, escolha Pix e leia o QR Code, ou copie o código abaixo.</p>
          <div className="pix-codigo">{pix.copia_cola}</div>
          <button type="button" className="btn btn-bloco" onClick={copiar}>{copiado ? <><Check />Copiado</> : <><Copy />Copiar Pix copia e cola</>}</button>
          <p className="suave pix-rodape">Vale até {dataHora(pix.expira_em)}. Assim que o pagamento cair, esta tela avisa sozinha.</p>
        </div>
      )}
    </Modal>
  );
}
