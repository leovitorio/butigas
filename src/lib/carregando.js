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

/** Enquanto o componente estiver na tela, o app conta como carregando. */
export function useCarregando(ativo = true, texto = 'Carregando…') {
  useLayoutEffect(() => (ativo ? registrar(texto) : undefined), [ativo, texto]);
}

// Dentro do Jãozinho o carregamento fica na própria conversa, sem cobrir a página
export const CarregandoNoLugar = createContext(false);
export const useCarregandoNoLugar = () => useContext(CarregandoNoLugar);
