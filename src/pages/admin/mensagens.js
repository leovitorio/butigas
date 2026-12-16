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
