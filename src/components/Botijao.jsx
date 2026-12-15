import { useId } from 'react';

// Medidas do desenho: largura, altura do corpo e curva do topo, na proporção de cada tipo
const FORMAS = {
  P5: { l: 52, a: 44, r: 20 },
  P8: { l: 62, a: 58, r: 23 },
  P13: { l: 80, a: 70, r: 28 },
  P45: { l: 56, a: 122, r: 24 },
};

/** Ilustração do botijão de cada tipo, todos apoiados na mesma linha para comparar o tamanho. */
export default function Botijao({ tipo = 'P13', altura = 150 }) {
  const id = useId().replace(/:/g, '');
  const { l, a, r } = FORMAS[tipo] || FORMAS.P13;
  const x = 60 - l / 2;
  const base = 158;
  const topo = base - 6 - a;
  const alca = l * 0.54; // largura da alça
  const meio = topo + a / 2;
  return (
    <svg className="botijao" viewBox="0 0 120 166" height={altura} role="img" aria-label={`Botijão ${tipo}`}>
      <defs>
        <linearGradient id={`${id}c`}>
          <stop offset="0" stopColor="#0b3a78" /><stop offset=".3" stopColor="#2f7be0" /><stop offset=".55" stopColor="#1a63c4" /><stop offset="1" stopColor="#0a3269" />
        </linearGradient>
        <linearGradient id={`${id}m`}>
          <stop offset="0" stopColor="#7d7d7d" /><stop offset=".35" stopColor="#e3e6ea" /><stop offset="1" stopColor="#8a8a8a" />
        </linearGradient>
      </defs>
      <ellipse cx="60" cy="159" rx={l / 2 + 4} ry="4.5" fill="#142033" opacity=".14" />
      {/* base */}
      <path d={`M${x + 9} ${base - 12}h${l - 18}l2 12a3 3 0 0 1-3 2H${x + 10}a3 3 0 0 1-3-2z`} fill="#0a3269" />
      {tipo === 'P45' ? (
        <path d={`M46 ${topo + 5}v-15a14 9 0 0 1 28 0v15z`} fill={`url(#${id}m)`} />
      ) : (
        <>
          {/* válvula e alça */}
          <path d={`M56 ${topo + 4}v-9h-4v-5h16v5h-4v9z`} fill={`url(#${id}m)`} />
          <path fillRule="evenodd" fill={`url(#${id}c)`}
            d={`M${60 - alca / 2} ${topo + 6}v-18a5 5 0 0 1 5-5h${alca - 10}a5 5 0 0 1 5 5v18z M${60 - alca / 2 + 6} ${topo - 10}v10h${alca - 12}v-10z`} />
        </>
      )}
      {/* corpo */}
      <rect x={x} y={topo} width={l} height={a} rx={r} fill={`url(#${id}c)`} />
      <path d={`M${x} ${meio - 13}h${l}M${x} ${meio + 13}h${l}`} stroke="#fff" strokeOpacity=".28" strokeWidth="1.2" />
      <rect x={x + l * 0.17} y={topo + r * 0.6} width={l * 0.07} height={a - r * 1.2} rx={l * 0.035} fill="#fff" opacity=".35" />
      <text x="60" y={meio + 6} textAnchor="middle" fill="#fff" fontSize="17" fontWeight="800" style={{ fontFamily: 'var(--fonte)' }}>{tipo}</text>
    </svg>
  );
}
