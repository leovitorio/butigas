import { useState } from 'react';

// Gráficos da gestão à vista, feitos em HTML (sem biblioteca): barras finas com a cor da marca,
// grade discreta, dica ao passar o dedo/mouse (ou foco do teclado) e a tabela com os mesmos números.

// Topo "redondo" do eixo: 1, 2, 2,5, 5 ou 10 vezes uma potência de 10
function topoRedondo(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/**
 * itens: lista; valor(item) → número; rotulo(item) → texto curto do eixo x;
 * dica(item) → [linha principal, ...detalhes]; colunas: [[título, (item) → texto], ...] para a tabela.
 */
export function Barras({ titulo, itens, valor, rotulo, dica, colunas, formatar = (v) => String(v), altura = 170 }) {
  const [ativo, setAtivo] = useState(null);
  const topo = topoRedondo(Math.max(0, ...itens.map(valor)));
  const marcas = [0, Math.round(itens.length / 2) - 1, itens.length - 1].filter((v, i, a) => v >= 0 && a.indexOf(v) === i);
  return (
    <figure className="graf" aria-label={titulo}>
      <div className="graf-area" style={{ '--graf-alt': `${altura}px` }}>
        <div className="graf-eixo" aria-hidden="true"><span>{formatar(topo)}</span><span>{formatar(topo / 2)}</span><span>0</span></div>
        <div className="graf-plot" onMouseLeave={() => setAtivo(null)}>
          <i className="graf-linha" style={{ bottom: '100%' }} /><i className="graf-linha" style={{ bottom: '50%' }} /><i className="graf-linha base" style={{ bottom: 0 }} />
          {itens.map((it, i) => {
            const v = valor(it);
            return (
              <button key={i} type="button" className={`graf-col${ativo === i ? ' ativo' : ''}`} aria-label={dica(it).join(', ')}
                onMouseEnter={() => setAtivo(i)} onFocus={() => setAtivo(i)} onBlur={() => setAtivo(null)} onClick={() => setAtivo(i)}>
                <span className="graf-barra" style={{ height: v > 0 ? `max(3px, ${(v / topo) * 100}%)` : 0 }} />
              </button>
            );
          })}
          {ativo !== null && itens[ativo] && (
            <div className={`graf-dica${ativo > itens.length * 0.66 ? ' esq' : ativo < itens.length * 0.33 ? ' dir' : ''}`}
              style={{ left: `${((ativo + 0.5) / itens.length) * 100}%` }} role="status">
              {dica(itens[ativo]).map((l, n) => (n === 0 ? <b key={n}>{l}</b> : <span key={n}>{l}</span>))}
            </div>
          )}
        </div>
      </div>
      <div className="graf-x" aria-hidden="true">
        {marcas.map((i) => <span key={i} style={{ left: `${((i + 0.5) / itens.length) * 100}%` }}>{rotulo(itens[i])}</span>)}
      </div>
      {colunas && (
        <details className="graf-tabela">
          <summary>Ver os números em tabela</summary>
          <div className="graf-tabela-rolar">
            <table>
              <thead><tr>{colunas.map(([t]) => <th key={t} scope="col">{t}</th>)}</tr></thead>
              <tbody>{itens.map((it, i) => <tr key={i}>{colunas.map(([t, f]) => <td key={t}>{f(it)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </details>
      )}
    </figure>
  );
}

// Barra dividida em partes (ex.: depósitos por situação). partes: [{ id, nome, n, classe, Icone }]
export function BarraPartes({ partes, total }) {
  const soma = total ?? partes.reduce((s, p) => s + p.n, 0);
  return (
    <div className="graf-partes">
      <div className="graf-partes-barra" role="img" aria-label={partes.map((p) => `${p.nome}: ${p.n}`).join(', ')}>
        {partes.filter((p) => p.n > 0).map((p) => (
          <span key={p.id} className={`parte ${p.classe}`} style={{ flexGrow: p.n }} title={`${p.nome}: ${p.n}`} />
        ))}
        {soma === 0 && <span className="parte vazia" style={{ flexGrow: 1 }} />}
      </div>
      <ul className="graf-legenda">
        {partes.map((p) => (
          <li key={p.id}><i className={`chip-cor ${p.classe}`} />{p.Icone && <p.Icone size={15} />}<span>{p.nome}</span><b>{p.n}</b>
            <small>{soma ? `${Math.round((p.n / soma) * 100)}%` : '—'}</small></li>
        ))}
      </ul>
    </div>
  );
}

// Medidor simples de progresso (uma cor), com o texto ao lado
export function Medidor({ valor, total, rotulo }) {
  const pct = total > 0 ? Math.min(100, (valor / total) * 100) : 0;
  return (
    <div className="graf-medidor">
      <div className="graf-medidor-trilho" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={valor} aria-label={rotulo}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <small>{rotulo}</small>
    </div>
  );
}
