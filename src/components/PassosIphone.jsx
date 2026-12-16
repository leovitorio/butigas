// Passo a passo para pôr o Butigás na tela de início do iPhone/iPad (o iOS não tem o botão "Instalar").
// comLogin: avisa que o app instalado não usa o login do navegador (depósito e admin entram de novo uma vez).
export default function PassosIphone({ comLogin = false, className = 'passos-instalar' }) {
  return (
    <ol className={className}>
      <li>Toque em <strong>Compartilhar</strong> (o quadrado com a seta para cima). No Safari ele fica na barra de baixo; no Chrome, ao lado do endereço.</li>
      <li>Role as opções e toque em <strong>Adicionar à Tela de Início</strong>.</li>
      <li>Se aparecer <strong>Abrir como App Web</strong>, deixe ligado. Toque em <strong>Adicionar</strong>.</li>
      <li>Abra o Butigás pelo ícone novo na tela de início.{comLogin && <> No iPhone, o app instalado não usa o login do navegador: <strong>entre de novo uma vez</strong> dentro dele.</>}</li>
      <li>{comLogin
        ? <>Para receber avisos no iPhone, ligue as <strong>Notificações</strong> no menu, dentro do app instalado.</>
        : <>Para receber os avisos do seu pedido no iPhone, peça pelo app instalado e toque em <strong>Ativar avisos</strong> quando aparecer.</>}</li>
    </ol>
  );
}
