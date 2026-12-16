// Localização do aparelho como Promise
export function minhaLocalizacao({ timeout = 10000, precisa = true } = {}) {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) { reject(new Error('Este aparelho não informa a localização.')); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, precisao: p.coords.accuracy }),
      (e) => reject(new Error(e.code === 1
        ? 'Permita o acesso à localização nas configurações do navegador.'
        : 'Não foi possível obter a localização. Tente de novo ao ar livre.')),
      { enableHighAccuracy: precisa, timeout, maximumAge: 30000 },
    );
  });
}

// Endereço pelo CEP (ViaCEP)
export async function buscarCep(cep) {
  const d = String(cep).replace(/\D/g, '');
  if (d.length !== 8) return null;
  const r = await fetch(`https://viacep.com.br/ws/${d}/json/`);
  if (!r.ok) throw new Error(`ViaCEP respondeu ${r.status}`);
  const j = await r.json();
  if (j.erro) return null;
  return { logradouro: j.logradouro, bairro: j.bairro, municipio: j.localidade, uf: j.uf };
}

// Geocodificação pelo Nominatim (OpenStreetMap). Respeite 1 requisição por segundo.
export async function geocodificar(endereco) {
  const texto = endereco.replace(/,\s*s\/n\b/i, ''); // "S/N" atrapalha a busca no mapa
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=br&accept-language=pt-BR&q=${encodeURIComponent(texto)}`;
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`Nominatim respondeu ${r.status}`);
  const j = await r.json();
  return j[0] ? { lat: Number(j[0].lat), lng: Number(j[0].lon) } : null;
}

// Endereço de um ponto do mapa. A posição serve para achar o CEP (Nominatim); rua, bairro e cidade vêm do
// próprio CEP (ViaCEP, base dos Correios), porque o mapa às vezes erra o bairro. O número não vem: no mapa
// costuma ser o do vizinho. CEP geral da cidade (sem rua) ou CEP não achado: fica o que o mapa trouxe.
export async function enderecoDaPosicao({ lat, lng }) {
  const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=pt-BR&lat=${lat}&lon=${lng}`,
    { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`Nominatim respondeu ${r.status}`);
  const a = (await r.json()).address;
  if (!a) return null;
  const doMapa = {
    cep: /^\d{5}-?\d{3}$/.test(a.postcode || '') ? a.postcode : '',
    logradouro: a.road || a.pedestrian || '',
    bairro: a.suburb || a.neighbourhood || a.quarter || a.city_district || '',
    municipio: a.city || a.town || a.municipality || a.village || '',
  };
  if (!doMapa.cep) return doMapa;
  const doCep = await buscarCep(doMapa.cep).catch(() => null);
  if (!doCep?.logradouro) return doMapa;
  return { cep: doMapa.cep, logradouro: doCep.logradouro, bairro: doCep.bairro || doMapa.bairro, municipio: doCep.municipio || doMapa.municipio };
}

export const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Procura no mapa do mais exato para o mais amplo (o Nominatim pede 1 busca por segundo)
export async function acharNoMapa({ rua, bairro, municipio }) {
  for (const partes of [[rua, bairro, municipio], bairro && [bairro, municipio]].filter(Boolean)) {
    const pos = await geocodificar([...partes, 'MG', 'Brasil'].filter(Boolean).join(', ')).catch(() => null);
    if (pos) return pos;
    await esperar(1100);
  }
  return null;
}
