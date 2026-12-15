import { createContext, useContext, useLayoutEffect, useSyncExternalStore } from 'react';

/**
 * Um único carregamento para o app todo. Cada tela registra o que ainda falta (código da tela
 * ou dados) e a tela de carregamento só sai quando nada mais estiver pendente por um instante.
 * Assim a página não aparece pela metade nem o loading pisca entre uma etapa e outra.
 */
const pendentes = new Map(); // id -> texto
const ouvintes = new Set();
let versao = 0;
let proximo = 0;
const avisar = () => { versao += 1; ouvintes.forEach((f) => f()); };

export function registrar(texto) {
  const id = ++proximo;
  pendentes.set(id, texto);
  avisar();
  return () => { pendentes.delete(id); avisar(); };
}

export function usePendentes() {
  useSyncExternalStore((f) => { ouvintes.add(f); return () => ouvintes.delete(f); }, () => versao);
  const textos = [...pendentes.values()];
  return { n: textos.length, texto: textos.at(-1) };
}

// Dentro do Jãozinho o carregamento aparece só na janela dele, sem cobrir a página.
// O valor é a função que registra o carregamento na janela; fora dele, null.
export const CarregandoNoLugar = createContext(null);
export const useCarregandoNoLugar = () => useContext(CarregandoNoLugar);

/** Enquanto o componente estiver na tela, o app (ou a janela do Jãozinho) conta como carregando. */
export function useCarregando(ativo = true, texto = 'Carregando…') {
  const local = useContext(CarregandoNoLugar);
  useLayoutEffect(() => (ativo ? (local || registrar)(texto) : undefined), [ativo, texto, local]);
}

/** Buscas que só mostram carregamento dentro do Jãozinho (no site normal, o botão já avisa). */
export function useCarregandoNoAssistente(ativo, texto) {
  const local = useContext(CarregandoNoLugar);
  useLayoutEffect(() => (ativo && local ? local(texto) : undefined), [ativo, texto, local]);
}
