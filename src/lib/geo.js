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

// Etapa 1 da localização: o que o mapa (Nominatim) diz do ponto, principalmente o CEP.
// O número não vem: no mapa costuma ser o do vizinho. Rua e bairro do mapa às vezes erram:
// quem usa deve buscar o endereço pelo CEP (etapa 2, buscarCep).
export async function enderecoDaPosicao({ lat, lng }) {
  const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=pt-BR&lat=${lat}&lon=${lng}`,
    { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`Nominatim respondeu ${r.status}`);
  const a = (await r.json()).address;
  if (!a) return null;
  return {
    cep: /^\d{5}-?\d{3}$/.test(a.postcode || '') ? a.postcode : '',
    logradouro: a.road || a.pedestrian || '',
    bairro: a.suburb || a.neighbourhood || a.quarter || a.city_district || '',
    municipio: a.city || a.town || a.municipality || a.village || '',
  };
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

/**
 * Endereço a partir da localização do aparelho, em duas etapas: o mapa acha o CEP e o
 * endereço (rua, bairro, cidade) vem da busca pelo CEP. Devolve { endereco, aviso }.
 * O número não vem (no mapa costuma ser o do vizinho): a pessoa digita ou marca "Sem número".
 */
export async function enderecoPelaLocalizacao(pos) {
  const mapa = await enderecoDaPosicao(pos).catch(() => null);
  if (mapa?.cep) {
    const doCep = await buscarCep(mapa.cep).catch(() => null);
    if (doCep?.logradouro) return { endereco: { cep: mapa.cep, logradouro: doCep.logradouro, bairro: doCep.bairro || '', municipio: doCep.municipio }, aviso: null };
    if (doCep) return { endereco: { cep: mapa.cep, logradouro: mapa.logradouro, bairro: '', municipio: doCep.municipio || mapa.municipio }, aviso: 'Esse CEP vale para a cidade toda: confira a rua e escreva o bairro.' };
  }
  if (mapa?.logradouro || mapa?.municipio) return { endereco: { cep: '', logradouro: mapa.logradouro, bairro: mapa.bairro || '', municipio: mapa.municipio }, aviso: 'Não achamos o CEP deste lugar: confira a rua e o bairro, ou digite o CEP.' };
  return { endereco: null, aviso: 'Não achamos o endereço deste lugar. Digite o CEP ou a rua.' };
}
