// Rotas de visita aos depósitos (admin): distância em linha reta e ordem "sempre o mais perto"
export const km = (a, b) => {
  const rad = Math.PI / 180, d1 = (b.lat - a.lat) * rad, d2 = (b.lng - a.lng) * rad;
  const x = Math.sin(d1 / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(d2 / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(x));
};

// De onde estou, sempre para o depósito mais perto do anterior (até 'limite' paradas)
export function montarRota(origem, itens, limite = Infinity) {
  const resto = itens.filter((r) => r.lat != null && r.lng != null);
  const ordem = [];
  let atual = origem;
  while (resto.length && ordem.length < limite) {
    let i = 0, menor = Infinity;
    resto.forEach((r, n) => { const d = km(atual, r); if (d < menor) { menor = d; i = n; } });
    const [prox] = resto.splice(i, 1);
    ordem.push({ id: prox.id, km: menor });
    atual = { lat: prox.lat, lng: prox.lng };
  }
  return ordem;
}

export const ponto = (x) => `${x.lat},${x.lng}`;
export const MAPS_PARADAS = 10; // o Google Maps aceita até 9 paradas no caminho + o destino

// Link do Google Maps com as próximas paradas (origem opcional: sem ela, o Maps usa a posição atual)
export function linkRotaMaps(origem, paradas) {
  const p = paradas.filter((x) => x.lat != null && x.lng != null).slice(0, MAPS_PARADAS);
  if (!p.length) return null;
  return 'https://www.google.com/maps/dir/?api=1&travelmode=driving'
    + (origem ? `&origin=${ponto(origem)}` : '') + `&destination=${ponto(p.at(-1))}`
    + (p.length > 1 ? `&waypoints=${p.slice(0, -1).map(ponto).join('%7C')}` : '');
}
