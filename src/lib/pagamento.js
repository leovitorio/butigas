import { Banknote, CreditCard, QrCode, WalletCards } from 'lucide-react';
import { moeda } from './formatar.js';

// Formas de pagamento na entrega
export const PAGAMENTOS = [
  ['dinheiro', 'Dinheiro', Banknote],
  ['pix', 'Pix', QrCode],
  ['debito', 'Cartão de débito', CreditCard],
  ['credito', 'Cartão de crédito', WalletCards],
];
export const iconePagamento = (p) => (PAGAMENTOS.find(([k]) => k === p) || [])[2] || Banknote;

// "Dinheiro · troco para R$ 200,00", "Pix"... (vazio quando o pedido não tem a forma escolhida)
export function textoPagamento(p) {
  const nome = (PAGAMENTOS.find(([k]) => k === p?.pagamento) || [])[1];
  if (!nome) return '';
  return p.pagamento === 'dinheiro' && Number(p.troco_para) > 0 ? `${nome} · troco para ${moeda(p.troco_para)}` : nome;
}
