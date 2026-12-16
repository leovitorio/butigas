const ETAPAS = [
  { status: 'aguardando_ofertas', texto: 'Pedido feito' },
  { status: 'oferta_escolhida', texto: 'Depósito escolhido' },
  { status: 'em_rota', texto: 'Saiu para entrega' },
  { status: 'chegou', texto: 'Chegou no local' },
  { status: 'entregue', texto: 'Entregue' },
];

export default function LinhaTempo({ status: doPedido, chegou }) {
  const status = doPedido === 'em_rota' && chegou ? 'chegou' : doPedido;
  const atual = ETAPAS.findIndex((e) => e.status === status);
  return (
    <ol className="linha-tempo">
      {ETAPAS.map((e, i) => (
        <li key={e.status} className={i < atual || status === 'entregue' ? 'feito' : i === atual ? 'atual' : ''}>{e.texto}</li>
      ))}
    </ol>
  );
}
