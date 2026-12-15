import { Children, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

// Lista de opções a partir de <option> filhos (mesma escrita do <select> nativo)
function lerOpcoes(children) {
  const lista = [];
  Children.toArray(children).forEach((c) => {
    if (!isValidElement(c)) return;
    const rotulo = c.props.children;
    const valor = c.props.value !== undefined ? String(c.props.value) : String(rotulo ?? '');
    lista.push({ valor, rotulo: rotulo ?? valor, desabilitado: !!c.props.disabled });
  });
  return lista;
}

/**
 * Seleção com visual próprio (substitui o <select> do sistema).
 * Aceita <option> como filhos e chama onChange({ target: { value, name } }),
 * então funciona no lugar do <select> sem mudar os handlers.
 */
export default function Selecao({ value, onChange, children, disabled, className = '', style, name, id, 'aria-label': ariaLabel }) {
  const opcoes = lerOpcoes(children);
  const atual = opcoes.find((o) => o.valor === String(value ?? '')) || opcoes[0];
  const [aberta, setAberta] = useState(false);
  const [destaque, setDestaque] = useState(0);
  const [pos, setPos] = useState(null);
  const botao = useRef(null);
  const lista = useRef(null);
  const busca = useRef({ texto: '', ate: 0 });
  const uid = useId();
  const idLista = `${uid}-lista`;

  const posicionar = useCallback(() => {
    const r = botao.current?.getBoundingClientRect();
    if (!r) return;
    const alturaMax = 300;
    const abaixo = window.innerHeight - r.bottom;
    const paraCima = abaixo < Math.min(alturaMax, opcoes.length * 44 + 12) && r.top > abaixo;
    setPos({
      left: Math.max(8, Math.min(r.left, window.innerWidth - Math.max(r.width, 200) - 8)),
      width: Math.max(r.width, 200),
      top: paraCima ? undefined : r.bottom + 6,
      bottom: paraCima ? window.innerHeight - r.top + 6 : undefined,
      maxHeight: Math.min(alturaMax, (paraCima ? r.top : abaixo) - 16),
    });
  }, [opcoes.length]);

  function abrir() {
    if (disabled) return;
    const i = opcoes.findIndex((o) => o.valor === atual?.valor);
    setDestaque(i < 0 ? 0 : i);
    posicionar();
    setAberta(true);
  }
  function fechar(focar = true) {
    setAberta(false);
    if (focar) botao.current?.focus();
  }
  function escolher(o) {
    if (!o || o.desabilitado) return;
    if (o.valor !== atual?.valor) onChange?.({ target: { value: o.valor, name }, currentTarget: { value: o.valor, name } });
    fechar();
  }
  function mover(passo) {
    if (!opcoes.length) return;
    let i = destaque;
    for (let n = 0; n < opcoes.length; n++) {
      i = (i + passo + opcoes.length) % opcoes.length;
      if (!opcoes[i].desabilitado) break;
    }
    setDestaque(i);
  }

  useLayoutEffect(() => { if (aberta) lista.current?.focus(); }, [aberta]);
  useEffect(() => {
    if (!aberta) return undefined;
    lista.current?.querySelector(`[data-i="${destaque}"]`)?.scrollIntoView({ block: 'nearest' });
    return undefined;
  }, [aberta, destaque]);
  useEffect(() => {
    if (!aberta) return undefined;
    const fora = (e) => {
      if (!lista.current?.contains(e.target) && !botao.current?.contains(e.target)) fechar(false);
    };
    // Só fecha se o campo saiu do lugar: o fim de uma rolagem anterior ao toque não conta
    const topo = botao.current?.getBoundingClientRect().top ?? 0;
    const rolar = (e) => {
      if (lista.current?.contains(e.target)) return;
      if (Math.abs((botao.current?.getBoundingClientRect().top ?? 0) - topo) > 4) fechar(false);
    };
    document.addEventListener('pointerdown', fora);
    window.addEventListener('scroll', rolar, true);
    window.addEventListener('resize', posicionar);
    return () => {
      document.removeEventListener('pointerdown', fora);
      window.removeEventListener('scroll', rolar, true);
      window.removeEventListener('resize', posicionar);
    };
  }, [aberta, posicionar]);

  function teclaBotao(e) {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); abrir(); }
  }
  function teclaLista(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); mover(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); mover(-1); }
    else if (e.key === 'Home') { e.preventDefault(); setDestaque(0); }
    else if (e.key === 'End') { e.preventDefault(); setDestaque(opcoes.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); escolher(opcoes[destaque]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(); }
    else if (e.key === 'Tab') { fechar(false); }
    else if (e.key.length === 1) {
      const agora = Date.now();
      const b = busca.current;
      b.texto = (agora < b.ate ? b.texto : '') + e.key.toLowerCase();
      b.ate = agora + 700;
      const i = opcoes.findIndex((o) => !o.desabilitado && String(o.rotulo).toLowerCase().startsWith(b.texto));
      if (i >= 0) setDestaque(i);
    }
  }

  return (
    <>
      <button
        ref={botao} type="button" id={id} className={`selecao ${className}`} style={style}
        disabled={disabled} aria-haspopup="listbox" aria-expanded={aberta} aria-controls={aberta ? idLista : undefined}
        aria-label={ariaLabel}
        onClick={() => (aberta ? fechar() : abrir())} onKeyDown={teclaBotao}
      >
        <span className="selecao-valor">{atual?.rotulo ?? ''}</span>
        <ChevronDown className="selecao-seta" size={18} aria-hidden="true" />
      </button>
      {aberta && pos && createPortal(
        <ul
          ref={lista} id={idLista} role="listbox" tabIndex={-1} className="selecao-lista"
          aria-activedescendant={`${uid}-op-${destaque}`} onKeyDown={teclaLista}
          style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight }}
        >
          {opcoes.map((o, i) => {
            const marcada = o.valor === atual?.valor;
            return (
              <li
                key={`${o.valor}-${i}`} id={`${uid}-op-${i}`} data-i={i} role="option"
                aria-selected={marcada} aria-disabled={o.desabilitado || undefined}
                className={`${i === destaque ? 'destaque' : ''} ${marcada ? 'marcada' : ''}`}
                onPointerMove={() => !o.desabilitado && setDestaque(i)}
                onClick={() => escolher(o)}
              >
                <span>{o.rotulo}</span>
                {marcada && <Check size={16} aria-hidden="true" />}
              </li>
            );
          })}
        </ul>,
        document.body,
      )}
    </>
  );
}
