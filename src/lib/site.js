// Endereço base do app: "/" no próprio domínio, "/butigas/" no GitHub Pages
export const BASE = import.meta.env.BASE_URL;
// Endereço completo do site aberto agora, sem barra no fim (para montar links de compartilhar)
export const SITE_ABERTO = (window.location.origin + BASE).replace(/\/$/, '');
