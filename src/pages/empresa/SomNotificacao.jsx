import { useState } from 'react';
import { ChevronDown, Download, Music, X } from 'lucide-react';

const CHAVE = 'butigas-som-notificacao-ok';
const ehAndroid = () => /android/i.test(navigator.userAgent);

// Android: o depósito pode pôr o som do Butigás como toque das notificações (o navegador não deixa o site trocar)
export default function SomNotificacao() {
  const [fechado, setFechado] = useState(() => localStorage.getItem(CHAVE) === '1');
  const [aberto, setAberto] = useState(false);
  if (fechado || !ehAndroid()) return null;

  const fechar = () => { localStorage.setItem(CHAVE, '1'); setFechado(true); };

  return (
    <div className="cartao som-notif">
      <div className="som-notif-cabeca">
        <Music size={24} className="aviso-notif-ic" />
        <div>
          <strong>Ouça o som do Butigás também com o celular bloqueado</strong>
          <p className="suave">Com o painel aberto, o som já toca sozinho. Para a notificação usar o mesmo som, baixe o arquivo e escolha nas configurações do celular.</p>
        </div>
        <button type="button" className="btn btn-texto btn-icone" aria-label="Fechar" onClick={fechar}><X size={18} /></button>
      </div>
      <div className="som-notif-acoes">
        <a className="btn btn-peq" href="/sons/pedido-novo.mp3" download="som-pedido-butigas.mp3"><Download size={16} />Baixar o som</a>
        <button type="button" className="btn btn-sec btn-peq" aria-expanded={aberto} onClick={() => setAberto((a) => !a)}>
          Como configurar<ChevronDown size={16} className={aberto ? 'gira' : ''} />
        </button>
      </div>
      {aberto && (
        <ol className="som-notif-passos">
          <li>Toque em <strong>Baixar o som</strong>. O arquivo vai para a pasta Downloads do celular.</li>
          <li>Abra as <strong>Configurações</strong> do celular e vá em <strong>Apps</strong> e depois em <strong>Chrome</strong> (ou <strong>Butigás</strong>, se instalou o app).</li>
          <li>Toque em <strong>Notificações</strong> e escolha as notificações do <strong>butigas.com.br</strong>.</li>
          <li>Em <strong>Som</strong>, toque em <strong>Adicionar</strong> (ou no sinal de mais) e escolha <strong>som-pedido-butigas</strong>.</li>
          <li className="suave">Os nomes mudam um pouco de um celular para outro. No iPhone não é possível trocar esse som.</li>
        </ol>
      )}
      <button type="button" className="btn btn-texto btn-peq som-notif-feito" onClick={fechar}>Já configurei</button>
    </div>
  );
}
