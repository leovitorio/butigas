import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import LogoAnimado from './LogoAnimado.jsx';
import { BASE } from '../lib/site.js';

const FIXA_MS = 7000;    // tempo com a logo parada
const ANIMADA_MS = 2600; // tempo da animação (entrada + chama tremulando)

const reduzirMovimento = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Logo do cabeçalho: leva à apresentação e alterna entre a fixa e a animada enquanto o app está aberto
export default function Marca() {
  const [ciclo, setCiclo] = useState(0); // ímpar = animando
  const animando = ciclo % 2 === 1;

  useEffect(() => {
    if (reduzirMovimento()) return undefined;
    const t = setTimeout(() => setCiclo((c) => c + 1), animando ? ANIMADA_MS : FIXA_MS);
    return () => clearTimeout(t);
  }, [ciclo, animando]);

  return (
    <Link to="/" className="marca" aria-label="Butigás: página de apresentação">
      <span className="marca-icone" aria-hidden="true">
        {animando
          ? <LogoAnimado key={ciclo} tamanho={36} className="marca-animada" />
          : <img src={`${BASE}icons/icon.svg`} alt="" width="36" height="36" />}
      </span>
      Butigás
    </Link>
  );
}
