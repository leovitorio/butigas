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
// e termina com o link da pesquisa de parceria (próprio do depósito, aceita uma resposta só). Sem emojis.
export const mensagemConvite = (nome, telefone, tokenPesquisa) => [
  '*Butigás · Seu depósito no app de gás*',
  '',
  `Olá, *${nome}*! Tudo bem?`,
  'Meu nome é Leonardo, sou representante do Butigás e gostaria de apresentar o nosso app para você!',
  '',
  'O *Butigás* conecta quem precisa de gás de cozinha aos depósitos mais próximos. O cliente pede pelo celular, e os depósitos da região podem ofertar para esse cliente.',
  '',
  'Escolhemos o seu depósito porque ele tem tudo para vender muito por aqui. Ele *já está pré-cadastrado* e pode começar a receber pedidos assim que você ativar.',
  '',
  '*Aqui estão alguns pontos que podem fortalecer essa parceria:*',
  '• Seremos mais um canal de vendas, sem mudar nada do que você já faz: basicamente, mais um vendedor para a sua empresa',
  '• Os pedidos dos moradores da sua região vão aparecer na sua tela, dentro do raio que você escolher, com aviso na hora no celular. E, se os depósitos mais próximos do cliente não atenderem, o pedido também pode chegar até você',
  '• Você define os preços, os horários de funcionamento durante a semana, os tipos de botijão que fornece e até onde pode entregar',
  '• Sem mensalidade! Só uma pequena comissão sobre o que você vender pelo Butigás',
  '• Nosso painel é bem simples: com um link de acesso para cada pessoa da sua equipe de atendimento e entrega, você gerencia tudo!',
  '',
  '*Para ativar é rapidinho:*',
  '1. Toque no link abaixo (seu número já vem preenchido)',
  '2. Toque em *Receber código* e aguarde o código por SMS',
  '3. Digite o código e toque em *Entrar*',
  '4. Confira seus dados e ajuste botijões, valores e horários. Pronto!',
  '',
  'Quer conferir antes? No site, fale com o *Jãozin*, nosso assistente: informe o WhatsApp do depósito e veja se os seus dados estão certos. Depois de entrar, você corrige o que quiser.',
  '',
  'Qualquer dúvida, é só responder esta mensagem. Vai ser um prazer ajudar a trazer mais clientes e vendas para o seu negócio.',
  '',
  `${SITE}/empresa/login/?tel=${soDigitos(telefone).replace(/^55(?=\d{10,11}$)/, '')}`,
  ...(tokenPesquisa ? [
    '',
    '*Pesquisa rápida (3 perguntas):*',
    'Queremos ouvir você: se gostaria de ser parceiro, se concorda com uma comissão de 2% a 3% do pedido e se prefere a fatura semanal ou mensal. O link é só do seu depósito.',
    '',
    `${SITE}/pesquisa/${tokenPesquisa}`,
  ] : []),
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
