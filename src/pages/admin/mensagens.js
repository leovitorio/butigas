import { soDigitos, urlWhatsApp } from '../../lib/formatar.js';
import { SITE_ABERTO } from '../../lib/site.js';

// Endereço público do app nas mensagens: o do .env, ou o próprio site quando publicado
const ehLocal = /^(localhost|127\.|192\.168\.|10\.)/.test(window.location.hostname);
const SITE = (import.meta.env.VITE_SITE_URL || (ehLocal ? 'https://butigas.com.br' : SITE_ABERTO)).replace(/\/$/, '');

// Número para WhatsApp com DDI 55
function telefoneInternacional(t) {
  const d = soDigitos(t);
  if (!d) return null;
  return d.startsWith('55') && d.length >= 12 ? d : `55${d}`;
}

// Mensagem com o código de acesso do depósito (gerado no banco, vale até pedirem outro).
// Sem emojis (alguns WhatsApp quebram); negrito e itálico funcionam em todos.
// O link fica por último e sozinho na linha: o WhatsApp mostra a prévia com a logo do Butigás.
export const mensagemCodigo = (nome, telefone, codigo) => [
  '*Butigás · Código de acesso*',
  '',
  nome ? `Olá, *${nome}*!` : 'Olá!',
  'Seu código para entrar no painel do depósito é:',
  '',
  `*${codigo}*`,
  '',
  '*Como entrar:*',
  '1. Toque no link abaixo',
  '2. Digite o código e toque em *Entrar*',
  '',
  '_O código vale até você pedir outro. Não compartilhe com ninguém._',
  '',
  `${SITE}/empresa/login/?tel=${soDigitos(telefone).replace(/^55(?=\d{10,11}$)/, '')}`,
].join('\n');

// Convite para o depósito que ainda não entrou: apresenta o app e leva o link de entrada.
// Sem código: no link, o dono toca em "Receber código" e pede o dele.
// e termina com o link (a prévia do WhatsApp mostra a logo do Butigás). Sem emojis.
export const mensagemConvite = (nome, telefone) => [
  '*Butigás · Seu depósito no app de gás*',
  '',
  `Olá, *${nome}*! Tudo bem?`,
  '',
  'O *Butigás* conecta quem precisa de gás de cozinha aos depósitos mais perto. O cliente pede pelo celular, os depósitos da região mandam preço e prazo, e ele escolhe o melhor.',
  '',
  'Seu depósito já está cadastrado e pode começar a receber pedidos.',
  '',
  '*Por que ser parceiro:*',
  '• Mais um canal de vendas, sem mudar o que você já faz',
  '• Pedidos de clientes da sua região, com aviso na hora no celular',
  '• Você define seus preços, horários, botijões e até onde entrega',
  '• Sem mensalidade: só uma pequena comissão sobre o que vender pelo app',
  '• Painel simples para você e sua equipe de atendimento e entrega',
  '',
  '*Para começar:*',
  '1. Toque no link abaixo (seu número já vem preenchido)',
  '2. Toque em *Receber código* e aguarde o código no seu WhatsApp',
  '3. Digite o código e toque em *Entrar*',
  '4. Ajuste botijões, valores e horários, e pronto',
  '',
  'Qualquer dúvida, é só responder esta mensagem.',
  '',
  `${SITE}/empresa/login/?tel=${soDigitos(telefone).replace(/^55(?=\d{10,11}$)/, '')}`,
].join('\n');

// Abre o WhatsApp com uma mensagem que depende do banco. A aba abre já no clique:
// depois da resposta, o navegador a bloquearia como pop-up.
export async function abrirWhatsAppCom(montar) {
  const janela = window.open('', '_blank');
  if (janela) janela.opener = null;
  try {
    const { telefone, texto } = await montar();
    const url = urlWhatsApp(telefoneInternacional(telefone), texto);
    if (janela) janela.location.replace(url); else window.location.assign(url);
  } catch (e) { janela?.close(); throw e; }
}
