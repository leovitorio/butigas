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
    const url = urlWhatsApp(telefoneInternacional(telefone), texto);
    if (janela) janela.location.replace(url); else window.location.assign(url);
  } catch (e) { janela?.close(); throw e; }
}
