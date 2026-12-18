// Markdown simples dos textos dos agentes (## títulos, listas, **negrito**), sem HTML solto
export default function Markdown({ texto }) {
  const blocos = [];
  let lista = null;
  const negrito = (linha, k) => linha.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <strong key={`${k}-${i}`}>{p.slice(2, -2)}</strong> : p));
  String(texto || '').split(/\r?\n/).forEach((l, i) => {
    const t = l.trim();
    if (/^([-*]|\d+[.)]) /.test(t)) {
      if (!lista) { lista = []; blocos.push(<ul key={`u${i}`}>{lista}</ul>); }
      lista.push(<li key={i}>{negrito(t.replace(/^([-*]|\d+[.)]) /, ''), i)}</li>); return;
    }
    lista = null;
    if (!t) return;
    if (t.startsWith('#')) { blocos.push(<h4 key={i}>{negrito(t.replace(/^#+\s*/, ''), i)}</h4>); return; }
    blocos.push(<p key={i}>{negrito(t, i)}</p>);
  });
  return <div className="esc-md">{blocos}</div>;
}

// Uma seção "## Título" do texto (até a próxima seção do mesmo nível)
export function secao(texto, titulo) {
  const linhas = String(texto || '').split(/\r?\n/);
  const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const i = linhas.findIndex((l) => /^#{1,3}\s/.test(l.trim()) && norm(l).includes(norm(titulo)));
  if (i < 0) return null;
  const nivel = linhas[i].trim().match(/^#+/)[0].length;
  const fim = linhas.findIndex((l, n) => n > i && new RegExp(`^#{1,${nivel}}\\s`).test(l.trim()));
  return linhas.slice(i + 1, fim < 0 ? undefined : fim).join('\n').trim() || null;
}
