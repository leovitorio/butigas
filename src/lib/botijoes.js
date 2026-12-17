// Tipos de botijão que o cliente pode pedir. Os mesmos códigos e o limite estão em
// _conferir_itens, no banco (supabase/migrations).
export const TIPOS_BOTIJAO = [
  { id: 'P5', kg: 5, nome: 'P5', medida: '5 kg', uso: 'Fogareiro e acampamento' },
  { id: 'P8', kg: 8, nome: 'P8', medida: '8 kg', uso: 'Cozinha pequena' },
  { id: 'P13', kg: 13, nome: 'P13', medida: '13 kg', uso: 'Cozinha de casa', comum: true },
  { id: 'P45', kg: 45, nome: 'P45', medida: '45 kg', uso: 'Comércio e condomínio' },
  // Os depósitos costumam vender água: o galão entra como mais um item do pedido
  { id: 'AGUA20', nome: 'Água', medida: '20 L', uso: 'Galão de água mineral', agua: true },
];
export const MAX_BOTIJOES = 20; // somando todos os itens
export const ehAgua = (tipo) => tipo === 'AGUA20';
export const tipoDe = (id) => TIPOS_BOTIJAO.find((t) => t.id === id);
/** "P13 · 13 kg" ou "Água · 20 L" */
export const rotuloTipo = (t) => `${t.nome} · ${t.medida}`;

/** "1 botijão", "2 botijões" ou, para a água, "1 galão", "2 galões" */
export const contar = (n, tipo) => (ehAgua(tipo)
  ? `${n} ${n === 1 ? 'galão' : 'galões'}`
  : `${n} ${n === 1 ? 'botijão' : 'botijões'}`);
/** Palavra da unidade, sem o número */
export const unidade = (n, tipo) => contar(n, tipo).replace(/^\d+ /, '');
/** Total de um pedido com vários tipos: botijões, galões ou "itens" quando mistura */
export const contarTotal = (tipos, total) => {
  const agua = tipos.filter(ehAgua).length;
  if (!agua) return contar(total);
  if (agua === tipos.length) return contar(total, 'AGUA20');
  return `${total} ${total === 1 ? 'item' : 'itens'}`;
};
const itemTexto = (i) => (ehAgua(i.tipo) ? `${contar(i.quantidade, i.tipo)} de água 20 L` : `${contar(i.quantidade)} ${i.tipo}`);

/** Pedido { itens, quantidade } em texto: "2 botijões P13 + 1 galão de água 20 L". */
export const botijoes = ({ itens, quantidade }) =>
  (itens?.length ? itens.map(itemTexto).join(' + ') : contar(quantidade));

/** Estado para "Pedir de novo": os mesmos botijões e o pedido abre direto no resumo (endereço e nome do aparelho). */
export const pedirDeNovo = ({ itens, quantidade }) => ({
  itens: Object.fromEntries((itens?.length ? itens : [{ tipo: 'P13', quantidade }]).map((i) => [i.tipo, i.quantidade])),
  etapa: 3, // resumo (etapas: itens, nome, endereço, resumo)
  repetir: true,
});
