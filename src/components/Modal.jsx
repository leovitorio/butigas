import { useEffect } from 'react';
import { X } from 'lucide-react';
import { CarregandoTela } from './LogoAnimado.jsx';

export default function Modal({ aberto, onFechar, titulo, children, largo = false }) {
  useEffect(() => {
    if (!aberto) return undefined;
    const tecla = (e) => { if (e.key === 'Escape') onFechar?.(); };
    document.addEventListener('keydown', tecla);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', tecla); document.body.style.overflow = overflow; };
  }, [aberto, onFechar]);
  if (!aberto) return null;
  return (
    <div className="modal-fundo" onClick={(e) => { if (e.target === e.currentTarget) onFechar?.(); }}>
      <div className={`modal ${largo ? 'modal-largo' : ''}`} style={{ position: 'relative' }} role="dialog" aria-modal="true" aria-label={titulo}>
        {(titulo || onFechar) && (
          <div className="modal-cabeca">
            {titulo ? <h2>{titulo}</h2> : <span />}
            {onFechar && (
              <button type="button" className="btn-icone" aria-label="Fechar" onClick={onFechar}><X size={20} /></button>
            )}
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

// Confirmação simples com dois botões grandes
export function Confirmacao({ aberto, titulo, children, textoSim = 'Confirmar', textoNao = 'Voltar', perigo = false, ocupado = false, bloqueado = false, onSim, onNao }) {
  return (
    <Modal aberto={aberto} onFechar={ocupado ? undefined : onNao} titulo={titulo}>
      {ocupado && <CarregandoTela texto="Aguarde…" />}
      <div className="mb">{children}</div>
      <div className="pilha">
        <button type="button" className={`btn btn-bloco ${perigo ? 'btn-perigo' : ''}`} onClick={onSim} disabled={ocupado || bloqueado}>
          {ocupado ? <><span className="girando-mini" />Aguarde…</> : textoSim}
        </button>
        <button type="button" className="btn btn-sec btn-bloco" onClick={onNao} disabled={ocupado}>{textoNao}</button>
      </div>
    </Modal>
  );
}
