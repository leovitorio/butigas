// Localização do aparelho como Promise. Com "precisa", espera alguns segundos pelo GPS melhorar:
// a primeira posição costuma vir da antena ou da internet e cair em outra rua.
const BOA_M = 40, ESPERA_MELHORAR_MS = 5000;
export function minhaLocalizacao({ timeout = 10000, precisa = true } = {}) {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) { reject(new Error('Este aparelho não informa a localização.')); return; }
    let melhor = null, id = null, espera = null;
    const acabar = (erro) => {
      clearTimeout(espera); clearTimeout(limite);
      if (id !== null) navigator.geolocation.clearWatch(id);
      if (melhor) resolve(melhor);
      else reject(new Error(erro?.code === 1
        ? 'Permita o acesso à localização nas configurações do navegador.'
        : 'Não foi possível obter a localização. Tente de novo ao ar livre.'));
    };
    // O tempo só conta depois da permissão; este limite é a garantia de que a tela não fica presa
    const limite = setTimeout(acabar, timeout + 30000);
    const achou = (p) => {
      if (!melhor || p.coords.accuracy < melhor.precisao) melhor = { lat: p.coords.latitude, lng: p.coords.longitude, precisao: p.coords.accuracy };
      if (!precisa || melhor.precisao <= BOA_M) acabar();
      else if (!espera) espera = setTimeout(acabar, Math.min(ESPERA_MELHORAR_MS, timeout));
    };
    if (precisa) id = navigator.geolocation.watchPosition(achou, acabar, { enableHighAccuracy: true, timeout, maximumAge: 5000 });
    else navigator.geolocation.getCurrentPosition(achou, acabar, { enableHighAccuracy: false, timeout, maximumAge: 30000 });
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

// O que o mapa (Nominatim) diz do ponto. A rua costuma estar certa; o CEP não: é o de algum lugar
// por perto, muitas vezes de outra rua. Por isso o CEP é procurado pela rua (cepDaRua).
export async function enderecoDaPosicao({ lat, lng }) {
  const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=pt-BR&lat=${lat}&lon=${lng}`,
    { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`Nominatim respondeu ${r.status}`);
  const a = (await r.json()).address;
  if (!a) return null;
  return {
    cep: /^\d{5}-?\d{3}$/.test(a.postcode || '') ? a.postcode : '',
    logradouro: a.road || a.pedestrian || '',
    // "Regional Eldorado" é a divisão da prefeitura, não o bairro
    bairros: [a.neighbourhood, a.suburb, a.quarter, a.city_district].filter((b) => b && !/^(regional|região)\b/i.test(b)),
    municipio: a.city || a.town || a.municipality || a.village || '',
    uf: String(a['ISO3166-2-lvl4'] || '').replace(/^BR-/, '') || 'MG',
    numero: parseInt(a.house_number, 10) || null, // o do vizinho: só ajuda a escolher o trecho da rua
  };
}

const ABREVIADAS = { r: 'rua', av: 'avenida', trav: 'travessa', tv: 'travessa', pca: 'praca', al: 'alameda', rod: 'rodovia', dr: 'doutor', dra: 'doutora', prof: 'professor', profa: 'professora', cel: 'coronel', cap: 'capitao', ten: 'tenente', gov: 'governador', pres: 'presidente', eng: 'engenheiro', pe: 'padre', sto: 'santo', sta: 'santa', s: 'sao' };
const mesmaEscrita = (rua) => simplesGeo(rua).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').map((p) => ABREVIADAS[p] || p).join(' ');
export const mesmaRua = (a, b) => mesmaEscrita(a || '') === mesmaEscrita(b || '');

// Trecho da rua nos Correios: "até 306/307", "de 308/309 a 557/558", "de 2839 ao fim - lado ímpar"
function noTrecho(trecho, numero) {
  const t = simplesGeo(trecho || '');
  const lado = numero % 2 ? 'par' : 'impar';
  if (new RegExp(`lado ${lado}\\b`).test(t)) return false;
  const de = Number(t.match(/\bde (\d+)/)?.[1] || 0);
  const ate = t.match(/(?:\bate|\ba) (\d+)(?:\/(\d+))?/);
  return numero >= de && (!ate || numero <= Number(ate[2] || ate[1]));
}

const distanciaKm = (a, b) => {
  const r = Math.PI / 180;
  const x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
};

// CEP da rua que o mapa achou (ViaCEP, busca pela rua). Rua com mais de um CEP: escolhe pelo bairro,
// pelo trecho e, por fim, pelo ponto mais perto. Devolve { cep, logradouro, bairro, municipio, unico } ou null.
async function cepDaRua(mapa, pos) {
  if (!mapa.logradouro || !mapa.municipio) return null;
  const buscar = async (rua) => {
    if (rua.length < 3) return [];
    const r = await fetch(`https://viacep.com.br/ws/${mapa.uf}/${encodeURIComponent(mapa.municipio)}/${encodeURIComponent(rua)}/json/`);
    if (!r.ok) return [];
    const l = await r.json();
    return (Array.isArray(l) ? l : []).filter((x) => simplesGeo(x.localidade) === simplesGeo(mapa.municipio) && mesmaRua(x.logradouro, mapa.logradouro)
      && !/-9\d\d$/.test(x.cep)); // final 900 a 999: CEP de um prédio ou agência, não da rua
  };
  let lista = await buscar(mapa.logradouro);
  // "Rua Dr. Fulano" no mapa e "Rua Doutor Fulano" nos Correios: procura pela última palavra do nome
  if (!lista.length) lista = await buscar(mapa.logradouro.split(/\s+/).pop());
  const filtrar = (f) => { const l = lista.filter(f); if (l.length) lista = l; };
  // O CEP do mapa é mesmo desta rua? Então é o trecho certo
  if (mapa.cep) filtrar((x) => x.cep.replace("-", "") === mapa.cep.replace("-", ""));
  if (lista.length > 1) filtrar((x) => mapa.bairros.some((b) => simplesGeo(b) === simplesGeo(x.bairro)));
  if (lista.length > 1 && mapa.numero) filtrar((x) => noTrecho(x.complemento, mapa.numero));
  if (!lista.length) return null;
  const unico = lista.length === 1;
  if (!unico) {
    const pontos = await Promise.all(lista.slice(0, 8).map((x) => posicaoDoCep(x.cep, mapa.municipio).catch(() => null)));
    const km = (x) => { const p = pontos[lista.indexOf(x)]; return p ? distanciaKm(pos, p) : Infinity; };
    lista = [...lista].map((x) => [km(x), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  }
  const x = lista[0];
  return { cep: x.cep, logradouro: x.logradouro, bairro: x.bairro || '', municipio: x.localidade, unico };
}

export const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Posição do CEP (AwesomeAPI): o ponto da rua, mesmo quando ela ainda não está no OpenStreetMap.
// Só o CEP é enviado. Confere se é da mesma cidade do endereço.
export async function posicaoDoCep(cep, municipio) {
  const d = String(cep || '').replace(/\D/g, '');
  if (d.length !== 8) return null;
  const r = await fetch(`https://cep.awesomeapi.com.br/json/${d}`, { headers: { Accept: 'application/json' } });
  if (!r.ok) return null;
  const j = await r.json();
  const lat = Number(j.lat), lng = Number(j.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (!lat && !lng)) return null;
  if (!String(j.address || '').trim()) return null; // CEP da cidade inteira: o ponto seria o centro, não a casa
  if (municipio && j.city && simplesGeo(j.city) !== simplesGeo(municipio)) return null;
  return { lat, lng };
}
const simplesGeo = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// Busca estruturada no Nominatim: só rua (com número, se houver) e cidade, sem o bairro,
// que muitas vezes tem no mapa um nome diferente do dos Correios
async function geocodificarRua(rua, municipio) {
  const [nome, numero] = String(rua).split(/,\s*/);
  const ruaComNumero = numero && !/^s\/?n$/i.test(numero) ? `${numero} ${nome}` : nome;
  const p = new URLSearchParams({ format: 'jsonv2', limit: '1', countrycodes: 'br', 'accept-language': 'pt-BR', street: ruaComNumero, city: municipio, state: 'Minas Gerais', country: 'Brasil' });
  const r = await fetch(`https://nominatim.openstreetmap.org/search?${p}`, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`Nominatim respondeu ${r.status}`);
  const j = await r.json();
  return j[0] ? { lat: Number(j[0].lat), lng: Number(j[0].lon) } : null;
}

// Procura no mapa do mais exato para o mais amplo (o Nominatim pede 1 busca por segundo):
// 1) rua, número, bairro e cidade; 2) o ponto do CEP; 3) só rua e cidade; 4) o bairro.
export async function acharNoMapa({ rua, bairro, municipio, cep }) {
  const tentativas = [
    rua && (() => geocodificar([rua, bairro, municipio, 'MG', 'Brasil'].filter(Boolean).join(', '))),
    cep && (() => posicaoDoCep(cep, municipio)),
    rua && municipio && (() => geocodificarRua(rua, municipio)),
    bairro && (() => geocodificar([bairro, municipio, 'MG', 'Brasil'].filter(Boolean).join(', '))),
  ].filter(Boolean);
  for (let i = 0; i < tentativas.length; i++) {
    const pos = await tentativas[i]().catch(() => null);
    if (pos) return pos;
    if (i < tentativas.length - 1) await esperar(1100);
  }
  return null;
}

/**
 * Endereço a partir de um ponto: o mapa acha a rua, e os Correios (ViaCEP) dizem o CEP e o bairro dela.
 * O CEP do mapa só vale se for mesmo dessa rua. Devolve { endereco, aviso }.
 * O número não vem (no mapa costuma ser o do vizinho): a pessoa digita ou marca "Sem número".
 */
export async function enderecoPelaLocalizacao(pos) {
  const mapa = await enderecoDaPosicao(pos).catch(() => null);
  if (!mapa || (!mapa.logradouro && !mapa.municipio)) return { endereco: null, aviso: 'Não achamos o endereço deste lugar. Digite o CEP ou a rua.' };
  if (!mapa.logradouro) return { endereco: { cep: '', logradouro: '', bairro: mapa.bairros[0] || '', municipio: mapa.municipio }, aviso: 'Não achamos o nome da rua deste lugar. Digite o CEP ou a rua.' };
  const achado = await cepDaRua(mapa, pos).catch(() => null);
  if (achado) {
    const { unico, ...endereco } = achado;
    return { endereco, aviso: unico ? null : 'Esta rua tem mais de um CEP. Confira o CEP e o bairro.' };
  }
  const doCep = mapa.cep ? await buscarCep(mapa.cep).catch(() => null) : null;
  if (doCep?.logradouro && mesmaRua(doCep.logradouro, mapa.logradouro)) return { endereco: { cep: mapa.cep, logradouro: doCep.logradouro, bairro: doCep.bairro || '', municipio: doCep.municipio }, aviso: null };
  // Cidade com um CEP só: ele vale para qualquer rua
  if (doCep && !doCep.logradouro) return { endereco: { cep: mapa.cep, logradouro: mapa.logradouro, bairro: mapa.bairros[0] || '', municipio: doCep.municipio || mapa.municipio }, aviso: 'Esse CEP vale para a cidade toda: confira a rua e o bairro.' };
  return { endereco: { cep: '', logradouro: mapa.logradouro, bairro: mapa.bairros[0] || '', municipio: mapa.municipio }, aviso: 'Não achamos o CEP desta rua: confira a rua e o bairro, ou digite o CEP.' };
}

const PRECISAO_MAXIMA_M = 300; // acima disso (computador, Wi-Fi) serve para sugerir a rua, não como ponto no mapa
const PRECISAO_INUTIL_M = 2000; // pode ser outro bairro ou outra cidade: não sugere nada
const erroBonito = (m) => (m >= 1000 ? `${String(Math.round(m / 100) / 10).replace('.', ',')} km` : `${Math.round(m)} metros`);

/**
 * Botão "usar minha localização" de todas as telas. Devolve { local, endereco, aviso }:
 * local é o ponto do aparelho para usar no mapa (null se veio impreciso).
 */
export async function usarMinhaLocalizacao({ aoAchar } = {}) {
  const pos = await minhaLocalizacao();
  if (pos.precisao > PRECISAO_INUTIL_M) {
    return { local: null, endereco: null, aviso: `Este aparelho só informou uma localização aproximada, com erro de até ${erroBonito(pos.precisao)}. Digite o CEP ou use um celular com o GPS ligado.` };
  }
  aoAchar?.();
  const { endereco, aviso } = await enderecoPelaLocalizacao(pos);
  if (pos.precisao > PRECISAO_MAXIMA_M) {
    return { local: null, endereco, aviso: `A localização veio aproximada, com erro de até ${erroBonito(pos.precisao)}. Confira a rua e o bairro: vamos usar o endereço escrito.` };
  }
  return { local: { ...pos, cep: endereco?.cep || '', logradouro: endereco?.logradouro || '', municipio: endereco?.municipio || '' }, endereco, aviso };
}

/** O endereço escrito ainda é o que a localização achou? Aí vale o ponto do aparelho. */
export const localDoEndereco = (local, { logradouro, municipio }) => Boolean(local?.logradouro)
  && mesmaRua(local.logradouro, logradouro) && simplesGeo(local.municipio) === simplesGeo(municipio);

/**
 * Ponto do endereço no mapa. Com a localização do aparelho, ela vale se o endereço não mudou, ou se
 * mudou só um pouco (a pessoa corrigiu a rua). Se é longe, a pessoa escreveu outro lugar: vale o escrito.
 */
export async function pontoDoEndereco({ local, logradouro, rua, bairro, municipio, cep }) {
  if (localDoEndereco(local, { logradouro, municipio })) return { lat: local.lat, lng: local.lng };
  // A rua mudou e o CEP ficou o da rua de antes: ele levaria de volta para o lugar errado
  const cepVelho = local?.cep && String(cep || '').replace(/\D/g, '') === local.cep.replace(/\D/g, '');
  const pos = await acharNoMapa({ rua, bairro, municipio, cep: cepVelho ? null : cep });
  const perto = local && (pos ? distanciaKm(local, pos) <= 0.3 : !local.municipio || simplesGeo(local.municipio) === simplesGeo(municipio));
  return perto ? { lat: local.lat, lng: local.lng } : pos;
}
