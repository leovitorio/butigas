import { lazy } from 'react';

// Cada tela é baixada quando é aberta. Depois de uma publicação nova, os arquivos da versão antiga
// deixam de existir: quem estava com o app aberto recebe um erro ao mudar de tela. Nesse caso o app
// recarrega sozinho (uma vez) e já abre a versão nova, em vez de ficar com a tela branca.
const CHAVE = 'butigas-recarregou-em';

export const ehErroDeVersao = (e) =>
  /dynamically imported module|Importing a module script failed|error loading dynamically|ChunkLoadError|Unable to preload CSS|Failed to load module script/i
    .test(String(e?.message || e || ''));

export function recarregarUmaVez() {
  try {
    const ultima = Number(sessionStorage.getItem(CHAVE) || 0);
    if (Date.now() - ultima < 15000) return false; // já tentou agora: não entra em ciclo
    sessionStorage.setItem(CHAVE, String(Date.now()));
  } catch { /* navegador sem sessionStorage: recarrega mesmo assim */ }
  window.location.reload();
  return true;
}

// lazy() que recarrega a página quando o arquivo da tela não existe mais
export const tela = (importar) => lazy(() => importar().catch((e) => {
  if (ehErroDeVersao(e) && recarregarUmaVez()) return new Promise(() => {}); // segura até recarregar
  throw e;
}));
