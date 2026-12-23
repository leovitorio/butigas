import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import '@fontsource-variable/plus-jakarta-sans';
import App from './App.jsx';
import CarregandoGlobal from './components/CarregandoGlobal.jsx';
import './lib/instalar.js'; // guarda o convite de instalação assim que o navegador oferece
import { BASE } from './lib/site.js';
import { recarregarUmaVez } from './lib/carregarTela.js';
import './styles/global.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter basename={BASE}>
      <App />
      <CarregandoGlobal />
      {import.meta.env.VITE_AMBIENTE === 'teste' && <div className="faixa-teste" role="note">Ambiente de teste · os pedidos daqui não são reais</div>}
    </BrowserRouter>
  </StrictMode>,
);

// Arquivo de uma versão antiga que não existe mais: recarrega e abre a versão nova
window.addEventListener('vite:preloadError', (ev) => { if (recarregarUmaVez()) ev.preventDefault(); });

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${BASE}sw.js`, { updateViaCache: 'none' }).then((r) => r.update()).catch(() => { /* sem service worker */ });
  });
}
