import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import Modal from './Modal.jsx';
import { aoMudarInstalacao, ehIphone, instalarApp, jaInstalado, podeInstalar } from '../lib/instalar.js';

// Botão do menu lateral para instalar o app (some quando já está aberto como app)
export default function InstalarMenu({ rotulo, nomeApp, manifesto = 'normal' }) {
  const [, atualizar] = useState(0);
  const [ajuda, setAjuda] = useState(false);
  useEffect(() => aoMudarInstalacao(() => atualizar((n) => n + 1)), []);
  // Depois de recarregar para instalar: abre o passo a passo se o navegador não oferecer a janela de instalação
  useEffect(() => {
    if (sessionStorage.getItem('butigas-instalar') !== manifesto) return undefined;
    sessionStorage.removeItem('butigas-instalar');
    const t = setTimeout(() => { if (podeInstalar()) instalarApp(); else setAjuda(true); }, 1500);
    return () => clearTimeout(t);
  }, [manifesto]);
  if (jaInstalado()) return null;

  async function instalar() {
    // A página abriu com o app normal (veio de outra tela sem recarregar): recarrega para o navegador
    // reconhecer o app certo, e o botão volta a funcionar em seguida
    if (window.manifestoInicial && window.manifestoInicial !== manifesto) {
      sessionStorage.setItem('butigas-instalar', manifesto);
      window.location.reload();
      return;
    }
    if (podeInstalar()) { await instalarApp(); return; }
    setAjuda(true); // o navegador não ofereceu a instalação direta: mostra o passo a passo
  }

  return (
    <>
      <button type="button" className="menu-instalar" onClick={instalar}><Download size={20} /><span>{rotulo}</span></button>
      <Modal aberto={ajuda} onFechar={() => setAjuda(false)} titulo={`Instalar ${nomeApp}`}>
        {ehIphone() ? (
          <ol className="passos-instalar">
            <li>No Safari, toque em <strong>Compartilhar</strong> (o quadrado com a seta para cima).</li>
            <li>Toque em <strong>Adicionar à Tela de Início</strong>.</li>
            <li>Confirme em <strong>Adicionar</strong>. O ícone <strong>{nomeApp}</strong> aparece na tela inicial.</li>
          </ol>
        ) : (
          <ol className="passos-instalar">
            <li>No Chrome, toque no menu <strong>⋮</strong> (no canto de cima).</li>
            <li>Toque em <strong>Instalar app</strong> ou <strong>Adicionar à tela inicial</strong>.</li>
            <li>Confirme. O ícone <strong>{nomeApp}</strong> aparece na tela inicial, e abre direto aqui.</li>
          </ol>
        )}
        <button type="button" className="btn btn-bloco mt" onClick={() => setAjuda(false)}>Entendi</button>
      </Modal>
    </>
  );
}
