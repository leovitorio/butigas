import { CalendarClock, Store } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';

export const SEMANA = [1, 2, 3, 4, 5, 6, 0]; // segunda a domingo
export const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

export function resumoHorarios(h) {
  if (!h) return 'Sempre aberto: atende a qualquer hora, todos os dias.';
  const faixa = (d) => (d.inicio === d.fim ? '24 h' : `${d.inicio}–${d.fim}`);
  // Agrupa dias seguidos com o mesmo horário (segunda a domingo): "Seg–Sex 08:00–19:00"
  const grupos = [];
  SEMANA.forEach((i) => {
    const d = h[i];
    const ult = grupos[grupos.length - 1];
    if (d.aberto && ult && ult.faixa === faixa(d) && ult.fim === SEMANA[SEMANA.indexOf(i) - 1]) ult.fim = i;
    else if (d.aberto) grupos.push({ ini: i, fim: i, faixa: faixa(d) });
  });
  if (!grupos.length) return 'Fechado todos os dias.';
  const nome = (i) => DIAS[i].slice(0, 3);
  return grupos.map((g) => `${nome(g.ini)}${g.fim !== g.ini ? '–' + nome(g.fim) : ''} ${g.faixa}`).join(' · ');
}

// Cartão "Atendimento": se a revenda está aberta agora e o resumo dos horários, que decidem isso (/empresa/horarios)
export default function Atendimento({ perfil }) {
  const r = perfil.revenda;
  const { pathname } = useLocation();
  const aberta = r.no_horario;
  return (
    <div className={`cartao atendimento ${aberta ? 'aberta' : 'fechada'}`}>
      <div className="atendimento-linha">
        <span className="atendimento-ic"><Store size={22} /></span>
        <div className="atendimento-texto">
          <strong>{aberta ? 'Atendendo agora' : 'Fechado agora'}</strong>
          <span>{aberta ? 'Você aparece nas opções dos clientes por perto.' : 'Fora do horário de atendimento: pedidos novos não chegam.'}</span>
        </div>
      </div>
      <div className="atendimento-horario">
        <CalendarClock size={18} />
        <span>{resumoHorarios(r.horarios)}</span>
        {perfil.papel === 'dono' && pathname !== '/empresa/horarios' && <Link className="btn btn-sec btn-peq" to="/empresa/horarios">Configurar horários</Link>}
      </div>
    </div>
  );
}
