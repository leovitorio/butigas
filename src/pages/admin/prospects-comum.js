import { soDigitos, urlWhatsApp } from '../../lib/formatar.js';
import { geocodificar, esperar } from '../../lib/geo.js';
import { SITE_ABERTO } from '../../lib/site.js';

export const STATUS = [
  { valor: 'nao_visitado', rotulo: 'Não visitado', cor: '#868e96' },
  { valor: 'agendado', rotulo: 'Agendado', cor: '#1c7ed6' },
  { valor: 'visitado', rotulo: 'Visitado', cor: '#7048e8' },
  { valor: 'interessado', rotulo: 'Interessado', cor: '#f59f00' },
  { valor: 'recusou', rotulo: 'Recusou', cor: '#e03131' },
  { valor: 'cadastrado', rotulo: 'Cadastrado', cor: '#2f9e44' },
  { valor: 'descartado', rotulo: 'Descartado', cor: '#343a40' },
];
export const corStatus = (s) => STATUS.find((x) => x.valor === s)?.cor || '#868e96';
export const rotuloStatus = (s) => STATUS.find((x) => x.valor === s)?.rotulo || s;

export const nomeProspect = (p) => p.nome_fantasia || p.razao_social || p.cnpj || 'Sem nome';

export const CENTRO_REGIAO = {
  BH: { centro: [-19.92, -43.99], zoom: 10 },
  Itabira: { centro: [-19.7, -43.2], zoom: 10 },
};

// Número para WhatsApp/ligação com DDI 55
export function telefoneInternacional(t) {
  const d = soDigitos(t);
  if (!d) return null;
  return d.startsWith('55') && d.length >= 12 ? d : `55${d}`;
}

// Celular brasileiro: DDD + 9 + 8 dígitos
export const eCelular = (t) => {
  const d = soDigitos(t).replace(/^55(?=\d{11}$)/, '');
  return d.length === 11 && d[2] === '9';
};

// Endereço público do app nos convites: o do .env, ou o próprio site quando publicado
const ehLocal = /^(localhost|127\.|192\.168\.|10\.)/.test(window.location.hostname);
export const SITE = (import.meta.env.VITE_SITE_URL || (ehLocal ? 'https://butigas.com.br' : SITE_ABERTO)).replace(/\/$/, '');

export function mensagemConvite(p) {
  const origem = p.cnpj ? 'nos dados públicos do CNPJ' : 'no Google';
  return `Olá! Aqui é do Butigás, um app que leva pedidos de gás de cozinha às revendas de ${p.municipio}. `
    + `Encontramos o contato da ${nomeProspect(p)} ${origem} e queremos convidar vocês a receber pedidos.\n\n`
    + `Para entrar, acesse ${SITE}/empresa/login e informe este número de WhatsApp e o código de validação que vamos enviar por aqui. Ao entrar com o código, a empresa já fica confirmada e começa a receber pedidos.\n\n`
    + 'Se preferir não receber contato, é só responder e não falaremos mais.';
}

// Mensagem com o código de validação (gerado no banco, vale até pedirem outro)
export const mensagemCodigo = (nome, telefone, codigo) => `Código de validação de ${nome} no Butigás: *${codigo}*\n\n`
  + `Acesse ${SITE}/empresa/login?tel=${soDigitos(telefone).replace(/^55(?=\d{10,11}$)/, '')} e digite o código.\n`
  + 'Guarde este código: ele vale para entrar até você pedir outro. Não compartilhe com ninguém.';

// Abre o WhatsApp com uma mensagem que depende do banco. A aba abre já no clique:
// depois da resposta, o navegador a bloquearia como pop-up.
export async function abrirWhatsAppCom(montar) {
  const janela = window.open('', '_blank');
  if (janela) janela.opener = null;
  try {
    const { telefone, texto } = await montar();
    const url = linkWhatsApp(telefone, texto);
    if (janela) janela.location.replace(url); else window.location.assign(url);
  } catch (e) { janela?.close(); throw e; }
}

// Telefone usado no convite e no login da empresa (o mesmo que o banco usa)
export const telefoneConvite = (p) => p.telefone1 || p.telefone2;

export const linkWhatsApp = (tel, texto) => urlWhatsApp(telefoneInternacional(tel), texto);

// Tenta do endereço completo ao bairro. Cada chamada espera 1,1 s antes (política do Nominatim).
export async function geocodificarProspect(p) {
  const tentativas = [
    [p.endereco, p.bairro, p.municipio, 'MG', 'Brasil'],
    [p.bairro, p.municipio, 'MG', 'Brasil'],
    [p.cep, p.municipio, 'MG', 'Brasil'],
  ].map((partes) => partes.filter(Boolean).join(', '));
  for (const t of tentativas) {
    await esperar(1100);
    const r = await geocodificar(t);
    if (r) return r;
  }
  return null;
}
