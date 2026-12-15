import { useEffect, useRef, useState } from 'react';

// Executa fn a cada ms (e uma vez ao montar, se imediato)
export function useIntervalo(fn, ms, imediato = false) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (ms == null) return undefined;
    if (imediato) ref.current();
    const id = setInterval(() => ref.current(), ms);
    return () => clearInterval(id);
  }, [ms, imediato]);
}

// Relógio que anda de segundo em segundo, corrigido pela hora do servidor
export function useRelogio(servidorAgora) {
  const [, setTique] = useState(0);
  const offset = useRef(0);
  useEffect(() => {
    if (servidorAgora) offset.current = new Date(servidorAgora).getTime() - Date.now();
  }, [servidorAgora]);
  useEffect(() => {
    const id = setInterval(() => setTique((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);
  return Date.now() + offset.current;
}

// Pausa recarregamentos quando a aba fica oculta
export function useVisivel() {
  const [visivel, setVisivel] = useState(typeof document === 'undefined' ? true : !document.hidden);
  useEffect(() => {
    const f = () => setVisivel(!document.hidden);
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);
  return visivel;
}
