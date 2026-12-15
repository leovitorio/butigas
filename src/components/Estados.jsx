import { CircleAlert, CircleCheck, Inbox, Info, RotateCw, TriangleAlert } from 'lucide-react';
import { mensagemErro } from '../lib/erros.js';
import { useCarregando, useCarregandoNoLugar } from '../lib/carregando.js';

// Avisa o carregamento único do app (CarregandoGlobal) enquanto estiver na tela.
// Dentro do Jãozinho, mostra os pontinhos na própria conversa.
export function Carregando({ texto = 'Carregando…' }) {
  const noLugar = useCarregandoNoLugar();
  useCarregando(!noLugar, texto);
  if (noLugar) return <p className="fala pensando" aria-label={texto}><i /><i /><i /></p>;
  return <div className="carregando-lugar" aria-hidden="true" />;
}

export function Vazio({ icone: Icone = Inbox, titulo, children }) {
  return (
    <div className="estado">
      <span className="estado-icone" aria-hidden="true"><Icone size={30} strokeWidth={1.75} /></span>
      {titulo && <strong className="estado-titulo">{titulo}</strong>}
      {children && <div>{children}</div>}
    </div>
  );
}

export function Erro({ erro, onTentar }) {
  if (!erro) return null;
  return (
    <div className="aviso aviso-erro" role="alert">
      <CircleAlert className="aviso-icone" size={20} aria-hidden="true" />
      <div className="aviso-texto">
        {typeof erro === 'string' ? erro : mensagemErro(erro)}
        {onTentar && (
          <div className="mt">
            <button type="button" className="btn btn-sec btn-peq" onClick={onTentar}><RotateCw size={16} />Tentar de novo</button>
          </div>
        )}
      </div>
    </div>
  );
}

const ICONES_AVISO = { info: Info, ok: CircleCheck, alerta: TriangleAlert, erro: CircleAlert };

export function Aviso({ tipo = 'info', children }) {
  if (!children) return null;
  const Icone = ICONES_AVISO[tipo] || Info;
  return (
    <div className={`aviso aviso-${tipo}`} role={tipo === 'erro' ? 'alert' : 'status'}>
      <Icone className="aviso-icone" size={20} aria-hidden="true" />
      <div className="aviso-texto">{children}</div>
    </div>
  );
}
