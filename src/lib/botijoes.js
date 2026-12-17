// Tipos de botijão que o cliente pode pedir. Os mesmos códigos e o limite estão em
// _conferir_itens, no banco (supabase/migrations).
export const TIPOS_BOTIJAO = [
  { id: 'P5', kg: 5, uso: 'Fogareiro e acampamento' },
  { id: 'P8', kg: 8, uso: 'Cozinha pequena' },
  { id: 'P13', kg: 13, uso: 'Cozinha de casa', comum: true },
  { id: 'P45', kg: 45, uso: 'Comércio e condomínio' },
];
export const MAX_BOTIJOES = 20; // somando todos os tipos

export const contar = (n) => `${n} ${n === 1 ? 'botijão' : 'botijões'}`;

/** Pedido { itens, quantidade } em texto: "2 botijões P13 + 1 botijão P45". */
export const botijoes = ({ itens, quantidade }) =>
  (itens?.length ? itens.map((i) => `${contar(i.quantidade)} ${i.tipo}`).join(' + ') : contar(quantidade));

/** Estado para "Pedir de novo": os mesmos botijões e o pedido abre direto no resumo (endereço e nome do aparelho). */
export const pedirDeNovo = ({ itens, quantidade }) => ({
  itens: Object.fromEntries((itens?.length ? itens : [{ tipo: 'P13', quantidade }]).map((i) => [i.tipo, i.quantidade])),
  etapa: 4,
  repetir: true,
});
