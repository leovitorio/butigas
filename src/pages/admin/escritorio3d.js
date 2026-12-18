// Escritório 3D do Butigás (tela Empresa do admin). Low-poly, feito só com formas simples,
// nas cores da marca. Carregado sob demanda: só quem abre a tela Empresa baixa o three.js.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const AZUL = 0x104fa2;
const CINZA = 0xa9a9a9;
const BRANCO = 0xffffff;

// Cada agente: mesa, roupa, cabelo, pele e um acessório
export const AGENTES = [
  { id: 'diretor', nome: 'Diretor', x: 0, z: -4.4, camisa: 0x0b2f63, cabelo: 0x2b1d14, pele: 0xe0ac69, extra: 'gravata', mesaGrande: true },
  { id: 'depositos', nome: 'Depósitos', x: -6, z: -3, camisa: AZUL, cabelo: 0x111111, pele: 0x8d5524, extra: 'bone' },
  { id: 'crescimento', nome: 'Crescimento', x: 6, z: -3, camisa: 0xf4f6fa, cabelo: 0xa0522d, pele: 0xffdbac, extra: 'colete' },
  { id: 'atendimento', nome: 'Atendimento', x: -5, z: 1.6, camisa: 0x5b9bd5, cabelo: 0x6b4423, pele: 0xc68642, extra: 'headset' },
  { id: 'financeiro', nome: 'Financeiro', x: 0.6, z: 2, camisa: 0x6b7280, cabelo: 0x3a3a3a, pele: 0xf1c27d, extra: 'oculos' },
  { id: 'produto', nome: 'Produto', x: 6, z: 1.6, camisa: 0x2a2f3a, cabelo: 0xd9b38c, pele: 0xa1665e, extra: 'fone' },
];

const CAMERA_PADRAO = new THREE.Vector3(11, 10.5, 15);
const ALVO_PADRAO = new THREE.Vector3(0, 0.4, -1.2);
const DIRECAO = CAMERA_PADRAO.clone().sub(ALVO_PADRAO).normalize();
// Distância da câmera conforme a tela: em pé (celular) precisa de mais distância para caber a sala
const MEIA_LARGURA = 8.6; // metade da largura da sala que precisa caber na tela
const posPadrao = (aspecto) => ALVO_PADRAO.clone().add(DIRECAO.clone().multiplyScalar(
  Math.min(44, Math.max(16.5, MEIA_LARGURA / (Math.tan(THREE.MathUtils.degToRad(18)) * aspecto)))));

const mat = (cor, extra = {}) => new THREE.MeshStandardMaterial({ color: cor, roughness: 0.75, metalness: 0.02, ...extra });

function caixa(l, a, p, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(l, a, p), material);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  return m;
}
function cilindro(r1, r2, a, material, x = 0, y = 0, z = 0, lados = 20) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, a, lados), material);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  return m;
}
function esfera(r, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), material);
  m.position.set(x, y, z); m.castShadow = true;
  return m;
}
function capsula(r, comp, material) {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, comp, 6, 12), material);
  m.castShadow = true;
  return m;
}

// Placa da parede com a marca, desenhada num canvas
function texturaMarca() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 300;
  const g = c.getContext('2d');
  g.fillStyle = '#104fa2'; g.beginPath(); g.roundRect(0, 0, 1024, 300, 60); g.fill();
  g.fillStyle = '#ffffff'; g.font = '800 150px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('Butigás', 512, 132);
  g.font = '600 52px system-ui, sans-serif'; g.globalAlpha = 0.85; g.fillText('nosso escritório', 512, 238);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function sala(cena) {
  const piso = caixa(22, 0.1, 15, mat(0xe7ebf1), 0, -0.05, -0.3);
  piso.castShadow = false; cena.add(piso);
  // tapete central
  const tapete = new THREE.Mesh(new THREE.CircleGeometry(4.2, 48), mat(0xdbe6f5));
  tapete.rotation.x = -Math.PI / 2; tapete.position.set(0, 0.006, -0.9); tapete.receiveShadow = true; cena.add(tapete);
  const borda = new THREE.Mesh(new THREE.RingGeometry(4.05, 4.2, 64), mat(0xc3d4ec, { roughness: 0.9 }));
  borda.rotation.x = -Math.PI / 2; borda.position.set(0, 0.008, -0.9); cena.add(borda);

  const parede = mat(0xf7f9fc);
  const fundo = caixa(22, 4.2, 0.2, parede, 0, 2.05, -7.8); fundo.castShadow = false; cena.add(fundo);
  const lado = caixa(0.2, 4.2, 15, parede, -11, 2.05, -0.3); lado.castShadow = false; cena.add(lado);
  cena.add(caixa(22, 0.18, 0.05, mat(CINZA), 0, 0.09, -7.68), caixa(0.05, 0.18, 15, mat(CINZA), -10.88, 0.09, -0.3));

  // marca na parede do fundo
  const placa = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.29), new THREE.MeshStandardMaterial({ map: texturaMarca(), roughness: 0.6 }));
  placa.position.set(0, 2.75, -7.68); cena.add(placa);

  // janelas na parede lateral
  const vidro = new THREE.MeshStandardMaterial({ color: 0xbfe0ff, emissive: 0x8cc4ff, emissiveIntensity: 0.35, roughness: 0.2 });
  for (const z of [-4.5, 1.5]) {
    cena.add(caixa(0.06, 2, 3, mat(BRANCO), -10.86, 2.2, z));
    const v = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 1.7), vidro);
    v.rotation.y = Math.PI / 2; v.position.set(-10.82, 2.2, z); cena.add(v);
    cena.add(caixa(0.08, 1.7, 0.06, mat(BRANCO), -10.8, 2.2, z), caixa(0.08, 0.06, 2.7, mat(BRANCO), -10.8, 2.2, z));
  }
}

function planta(cena, x, z, escala = 1) {
  const g = new THREE.Group();
  g.add(cilindro(0.28, 0.22, 0.5, mat(0xf1f3f7), 0, 0.25, 0));
  const folha = mat(0x3f9b5a);
  g.add(esfera(0.38, folha, 0, 0.85, 0), esfera(0.28, folha, 0.22, 1.1, 0.08), esfera(0.26, folha, -0.2, 1.05, -0.1), esfera(0.22, folha, 0, 1.3, 0));
  g.position.set(x, 0, z); g.scale.setScalar(escala); cena.add(g);
}

function decoracao(cena) {
  planta(cena, -10, -6.8); planta(cena, 10, -6.8, 1.15); planta(cena, -10, 5.6, 0.9);
  // bebedouro com galão de água (o Butigás também entrega água)
  const beb = new THREE.Group();
  beb.add(caixa(0.6, 1.1, 0.6, mat(BRANCO), 0, 0.55, 0));
  beb.add(cilindro(0.26, 0.26, 0.6, new THREE.MeshStandardMaterial({ color: 0x8cc4ff, transparent: true, opacity: 0.65, roughness: 0.1 }), 0, 1.42, 0));
  beb.add(caixa(0.12, 0.06, 0.06, mat(AZUL), 0.12, 0.85, 0.31), caixa(0.12, 0.06, 0.06, mat(0xd64545), -0.12, 0.85, 0.31));
  beb.position.set(-8.4, 0, -6.9); cena.add(beb);
  // botijão P13 azul, mascote da casa
  const b = new THREE.Group(), azul = mat(AZUL, { roughness: 0.45, metalness: 0.15 });
  b.add(cilindro(0.34, 0.34, 0.62, azul, 0, 0.46, 0), esfera(0.34, azul, 0, 0.77, 0), esfera(0.34, azul, 0, 0.15, 0));
  b.children[1].scale.y = 0.45; b.children[2].scale.y = 0.45;
  b.add(cilindro(0.2, 0.2, 0.18, mat(CINZA, { metalness: 0.4 }), 0, 1.0, 0, 16), cilindro(0.05, 0.05, 0.12, mat(0x555b66), 0, 1.13, 0, 10));
  b.add(cilindro(0.36, 0.36, 0.08, mat(0x0b2f63), 0, 0.04, 0));
  b.position.set(8.6, 0, -6.6); cena.add(b);
  // estante com pastas
  const est = new THREE.Group();
  est.add(caixa(2.2, 2.2, 0.45, mat(0xffffff), 0, 1.1, 0));
  const cores = [AZUL, 0x5b9bd5, CINZA, 0x0b2f63, 0xdbe6f5];
  for (let f = 0; f < 3; f++) for (let i = 0; i < 7; i++) {
    est.add(caixa(0.18, 0.46, 0.32, mat(cores[(i + f * 2) % cores.length]), -0.85 + i * 0.25 + (f % 2) * 0.05, 0.42 + f * 0.68, 0.08));
  }
  est.position.set(-4, 0, -7.45); cena.add(est);
  // sofá e mesinha de café
  const sofa = new THREE.Group(), tecido = mat(0x0b2f63, { roughness: 0.95 });
  sofa.add(caixa(2.4, 0.42, 0.9, tecido, 0, 0.32, 0), caixa(2.4, 0.6, 0.22, tecido, 0, 0.7, -0.36), caixa(0.22, 0.55, 0.9, tecido, -1.2, 0.48, 0), caixa(0.22, 0.55, 0.9, tecido, 1.2, 0.48, 0));
  sofa.position.set(4, 0, -7); cena.add(sofa);
  const mesinha = new THREE.Group();
  mesinha.add(cilindro(0.55, 0.55, 0.06, mat(BRANCO), 0, 0.45, 0), cilindro(0.06, 0.06, 0.42, mat(CINZA), 0, 0.22, 0));
  mesinha.add(cilindro(0.07, 0.06, 0.12, mat(AZUL), 0.15, 0.54, 0.05), cilindro(0.07, 0.06, 0.12, mat(BRANCO), -0.12, 0.54, -0.1));
  mesinha.position.set(4, 0, -5.8); cena.add(mesinha);
}

// Texto quebrado em linhas num canvas (até 'max' linhas, com reticências)
function escrever(g, texto, x, y, largura, altLinha, max) {
  const palavras = String(texto || '').split(/\s+/);
  let linha = '', n = 0;
  for (let i = 0; i < palavras.length; i++) {
    const teste = linha ? `${linha} ${palavras[i]}` : palavras[i];
    if (g.measureText(teste).width > largura && linha) {
      if (n === max - 1) { g.fillText(`${linha}…`, x, y + n * altLinha); return; }
      g.fillText(linha, x, y + n * altLinha); n++; linha = palavras[i];
    } else linha = teste;
  }
  if (linha) g.fillText(linha, x, y + n * altLinha);
}

// Quadro branco das oportunidades: os agentes andam até ele e "colam" o que encontraram
const QUADRO_POS = new THREE.Vector3(-2.1, 0, -1.1);
function quadroOportunidades(cena) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 600;
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const g = new THREE.Group();
  const branco = mat(BRANCO, { roughness: 0.35 }), metal = mat(CINZA, { metalness: 0.4, roughness: 0.4 });
  g.add(caixa(2.56, 1.56, 0.06, metal, 0, 1.58, 0));
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2.44, 1.43), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 }));
  face.position.set(0, 1.58, 0.035); g.add(face);
  for (const s of [-1, 1]) { g.add(cilindro(0.035, 0.035, 0.85, metal, s * 1.05, 0.42, 0, 8)); g.add(caixa(0.5, 0.04, 0.08, metal, s * 1.05, 0.02, 0)); }
  g.add(caixa(1.2, 0.04, 0.12, branco, 0, 0.8, 0.08)); // apoio das canetas
  g.add(cilindro(0.02, 0.02, 0.16, mat(AZUL), -0.2, 0.84, 0.1, 8), cilindro(0.02, 0.02, 0.16, mat(0xd64545), 0.05, 0.84, 0.1, 8));
  for (const o of g.children) o.rotation.z = o.geometry?.type === 'CylinderGeometry' && o.position.y > 0.8 ? Math.PI / 2 : o.rotation.z;
  g.position.copy(QUADRO_POS); g.scale.setScalar(1.25);
  g.rotation.y = Math.atan2(CAMERA_PADRAO.x - QUADRO_POS.x, CAMERA_PADRAO.z - QUADRO_POS.z);
  cena.add(g);
  const frente = new THREE.Vector3(Math.sin(g.rotation.y), 0, Math.cos(g.rotation.y));
  let itens = [];
  const cores = ['#fff4c2', '#dcebff', '#e3f6eb', '#ffe3d6'];
  function desenhar() {
    const x = c.getContext('2d');
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, 1024, 600);
    x.fillStyle = '#104fa2'; x.fillRect(0, 0, 1024, 92);
    x.fillStyle = '#ffffff'; x.font = '800 54px system-ui, sans-serif'; x.textBaseline = 'middle'; x.textAlign = 'left';
    x.fillText('Oportunidades', 34, 48);
    x.font = '600 30px system-ui, sans-serif'; x.textAlign = 'right'; x.globalAlpha = 0.85;
    x.fillText(new Date().toLocaleDateString('pt-BR'), 990, 50); x.globalAlpha = 1;
    if (!itens.length) {
      x.fillStyle = '#5b6576'; x.textAlign = 'center'; x.font = '600 38px system-ui, sans-serif';
      x.fillText('Quando um agente achar algo novo,', 512, 300); x.fillText('ele vem colar aqui.', 512, 352); tex.needsUpdate = true; return;
    }
    itens.slice(0, 4).forEach((it, i) => {
      const cx = 30 + (i % 2) * 497, cy = 118 + Math.floor(i / 2) * 236;
      x.save(); x.translate(cx + 233, cy + 108); x.rotate(((i * 37) % 5 - 2) * 0.006); x.translate(-(cx + 233), -(cy + 108));
      x.fillStyle = 'rgba(20,32,51,0.12)'; x.fillRect(cx + 6, cy + 8, 466, 216);
      x.fillStyle = cores[i % cores.length]; x.fillRect(cx, cy, 466, 216);
      x.fillStyle = '#104fa2'; x.font = '800 28px system-ui, sans-serif'; x.textAlign = 'left'; x.textBaseline = 'top';
      x.fillText(it.agente.toUpperCase(), cx + 22, cy + 20);
      x.fillStyle = '#142033'; x.font = '700 33px system-ui, sans-serif';
      escrever(x, it.titulo, cx + 22, cy + 64, 422, 40, 4);
      x.restore();
    });
    tex.needsUpdate = true;
  }
  desenhar();
  g.traverse((o) => { o.userData.quadro = 'oportunidades'; });
  return {
    grupo: g, frente: QUADRO_POS.clone().add(frente.clone().multiplyScalar(1.0)), centro: QUADRO_POS.clone(),
    definir(lista) { itens = lista.slice(0, 4); desenhar(); },
    colar(item) { itens = [item, ...itens.filter((x) => x.titulo !== item.titulo)].slice(0, 4); desenhar(); },
  };
}

// TV na parede com os números da gestão à vista
function telaGestao(cena) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 576;
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const g = new THREE.Group();
  g.add(caixa(3.3, 1.9, 0.08, mat(0x1d2433, { roughness: 0.3 }), 0, 0, 0));
  const tela = new THREE.Mesh(new THREE.PlaneGeometry(3.14, 1.76), new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.55, roughness: 0.4 }));
  tela.position.z = 0.045; g.add(tela);
  g.position.set(7.4, 2.55, -7.64); cena.add(g);
  function desenhar(d) {
    const x = c.getContext('2d');
    x.fillStyle = '#0b2f63'; x.fillRect(0, 0, 1024, 576);
    x.fillStyle = '#ffffff'; x.textBaseline = 'top'; x.textAlign = 'left'; x.font = '800 44px system-ui, sans-serif';
    x.fillText('Gestão à vista', 40, 30);
    if (!d) { x.font = '600 32px system-ui, sans-serif'; x.globalAlpha = 0.8; x.fillText('Carregando os números…', 40, 120); x.globalAlpha = 1; tex.needsUpdate = true; return; }
    const ult4 = d.semanas.slice(-4).reduce((s, w) => s + Number(w.comissao), 0);
    const ped30 = d.dias.reduce((s, w) => s + w.pedidos, 0);
    const blocos = [
      ['Comissão 4 sem.', ult4.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })],
      ['Pedidos 30 dias', String(ped30)],
      ['Depósitos ativos', `${d.depositos.recebendo} / ${d.depositos.total}`],
      ['Visitados', `${d.visitas.visitados} / ${d.visitas.visitados + d.visitas.nao_visitados}`],
    ];
    blocos.forEach(([r, v], i) => {
      const bx = 40 + i * 240;
      x.fillStyle = 'rgba(255,255,255,0.1)'; x.fillRect(bx, 104, 222, 150);
      x.fillStyle = '#9ec3f5'; x.font = '600 24px system-ui, sans-serif'; x.fillText(r, bx + 16, 120);
      x.fillStyle = '#ffffff'; x.font = '800 40px system-ui, sans-serif'; escrever(x, v, bx + 16, 168, 200, 44, 2);
    });
    // comissão por semana (12 barras)
    x.fillStyle = '#9ec3f5'; x.font = '600 24px system-ui, sans-serif'; x.fillText('Comissão por semana', 40, 282);
    const vals = d.semanas.map((w) => Number(w.comissao)), max = Math.max(1, ...vals);
    vals.forEach((v, i) => {
      const h = Math.max(v > 0 ? 6 : 2, (v / max) * 220), bw = 66, bx = 40 + i * 79;
      x.fillStyle = v > 0 ? '#ffffff' : 'rgba(255,255,255,0.25)'; x.fillRect(bx, 548 - h, bw, h);
    });
    tex.needsUpdate = true;
  }
  desenhar(null);
  g.traverse((o) => { o.userData.quadro = 'gestao'; });
  return { desenhar, grupo: g };
}

// Estação de trabalho: cadeira, mesa, notebook e a pessoa (de frente para a câmera)
function estacao(a) {
  const g = new THREE.Group();
  const pele = mat(a.pele, { roughness: 0.6 }), camisa = mat(a.camisa), calca = mat(0x2a3140), cabelo = mat(a.cabelo, { roughness: 0.9 });
  const escuro = mat(0x2a2f3a), cinza = mat(CINZA, { metalness: 0.3, roughness: 0.4 }), branco = mat(BRANCO, { roughness: 0.5 });

  // cadeira
  g.add(caixa(0.6, 0.08, 0.58, escuro, 0, 0.5, -0.02), caixa(0.58, 0.7, 0.08, escuro, 0, 0.92, -0.32), cilindro(0.04, 0.04, 0.42, cinza, 0, 0.27, -0.02, 8), cilindro(0.3, 0.3, 0.04, cinza, 0, 0.05, -0.02, 10));

  // mesa
  const larg = a.mesaGrande ? 2.4 : 1.7;
  g.add(caixa(larg, 0.06, 0.85, branco, 0, 0.75, 0.78));
  for (const lx of [-larg / 2 + 0.08, larg / 2 - 0.08]) for (const lz of [0.42, 1.14]) g.add(cilindro(0.035, 0.035, 0.72, cinza, lx, 0.37, lz, 8));
  if (a.mesaGrande) g.add(caixa(larg, 0.5, 0.04, mat(AZUL), 0, 0.5, 1.2)); // painel frontal azul da mesa do Diretor

  // notebook: tela virada para a pessoa; o brilho muda com o estado
  g.add(caixa(0.56, 0.025, 0.38, cinza, 0, 0.79, 0.62));
  const tampa = new THREE.Group();
  tampa.add(caixa(0.56, 0.36, 0.02, cinza, 0, 0.18, 0));
  const telaMat = new THREE.MeshStandardMaterial({ color: 0x1d2433, emissive: 0x000000, roughness: 0.3 });
  const tela = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.3), telaMat);
  tela.rotation.y = Math.PI; tela.position.set(0, 0.18, -0.012); tampa.add(tela);
  tampa.add(esfera(0.03, mat(BRANCO, { emissive: 0xffffff, emissiveIntensity: 0.4 }), 0, 0.2, 0.014)); // logo na tampa
  tampa.position.set(0, 0.8, 0.82); tampa.rotation.x = 0.22; g.add(tampa);
  const luzTela = new THREE.PointLight(0x6aa8ff, 0, 1.8, 2); luzTela.position.set(0, 1.05, 0.62); g.add(luzTela);

  // caneca e papéis
  g.add(cilindro(0.06, 0.05, 0.12, mat(a.camisa === AZUL ? BRANCO : AZUL), larg / 2 - 0.25, 0.84, 0.55, 12));
  g.add(caixa(0.3, 0.01, 0.4, mat(0xfafafa), -larg / 2 + 0.3, 0.785, 0.75));

  // pessoa sentada
  const p = new THREE.Group();
  const pernas = [];
  for (const s of [-1, 1]) {
    const quadril = new THREE.Group(); quadril.position.set(s * 0.12, 0.6, -0.05); p.add(quadril);
    quadril.add(caixa(0.17, 0.4, 0.17, calca, 0, -0.19, 0));          // coxa
    const joelho = new THREE.Group(); joelho.position.y = -0.38; quadril.add(joelho);
    joelho.add(caixa(0.15, 0.5, 0.15, calca, 0, -0.25, 0));           // canela
    joelho.add(caixa(0.16, 0.08, 0.26, escuro, 0, -0.52, 0.06));      // sapato
    quadril.rotation.x = -Math.PI / 2; joelho.rotation.x = Math.PI / 2; // sentado
    pernas.push({ quadril, joelho, lado: s });
  }
  const tronco = new THREE.Group(); tronco.position.set(0, 0.62, -0.05); p.add(tronco);
  const corpo = capsula(0.21, 0.36, camisa); corpo.position.y = 0.36; corpo.scale.z = 0.72; tronco.add(corpo);
  if (a.extra === 'gravata') { tronco.add(caixa(0.07, 0.32, 0.02, mat(0xd64545), 0, 0.42, 0.155)); tronco.add(caixa(0.2, 0.06, 0.02, mat(BRANCO), 0, 0.64, 0.14)); }
  if (a.extra === 'colete') { const col = capsula(0.215, 0.3, mat(AZUL)); col.position.y = 0.34; col.scale.set(1.02, 0.95, 0.74); tronco.add(col); }

  const cabeca = new THREE.Group(); cabeca.position.y = 0.86; tronco.add(cabeca);
  cabeca.add(caixa(0.1, 0.08, 0.1, pele, 0, -0.06, 0)); // pescoço
  cabeca.add(esfera(0.175, pele, 0, 0.12, 0));
  const topo = new THREE.Mesh(new THREE.SphereGeometry(0.185, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), cabelo);
  topo.position.set(0, 0.13, -0.015); topo.rotation.x = -0.25; topo.castShadow = true; cabeca.add(topo);
  const olho = mat(0x1b1f27);
  cabeca.add(esfera(0.022, olho, -0.06, 0.13, 0.158), esfera(0.022, olho, 0.06, 0.13, 0.158));
  const sorriso = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.01, 6, 12, Math.PI), olho);
  sorriso.rotation.z = Math.PI; sorriso.position.set(0, 0.06, 0.162); cabeca.add(sorriso);
  if (a.extra === 'bone') {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.19, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), mat(AZUL)); b.position.y = 0.15; cabeca.add(b);
    cabeca.add(caixa(0.2, 0.02, 0.16, mat(AZUL), 0, 0.17, 0.2));
  }
  if (a.extra === 'oculos') {
    for (const s of [-1, 1]) { const l = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.008, 6, 16), olho); l.position.set(s * 0.06, 0.13, 0.17); cabeca.add(l); }
    cabeca.add(caixa(0.04, 0.008, 0.008, olho, 0, 0.13, 0.172));
  }
  if (a.extra === 'fone' || a.extra === 'headset') {
    const arco = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.018, 6, 20, Math.PI), escuro); arco.position.y = 0.13; cabeca.add(arco);
    for (const s of [-1, 1]) { const c = cilindro(0.06, 0.06, 0.05, mat(a.extra === 'fone' ? AZUL : escuro.color), s * 0.19, 0.12, 0, 14); c.rotation.z = Math.PI / 2; cabeca.add(c); }
    if (a.extra === 'headset') { const mic = caixa(0.015, 0.015, 0.16, escuro, -0.17, 0.05, 0.09); mic.rotation.y = 0.5; cabeca.add(mic); }
  }

  // braços: giram no ombro (digitar)
  const bracos = [];
  for (const s of [-1, 1]) {
    const ombro = new THREE.Group(); ombro.position.set(s * 0.25, 0.66, 0); tronco.add(ombro);
    const braco = capsula(0.065, 0.42, camisa); braco.position.y = -0.27; ombro.add(braco);
    const mao = esfera(0.065, pele, 0, -0.53, 0); ombro.add(mao);
    ombro.rotation.x = -0.95; ombro.rotation.z = s * 0.12;
    bracos.push(ombro);
  }
  g.add(p);

  // anel no chão: aparece ao passar o mouse e na seleção
  const anel = new THREE.Mesh(new THREE.RingGeometry(1.05, 1.22, 48), new THREE.MeshBasicMaterial({ color: AZUL, transparent: true, opacity: 0 }));
  anel.rotation.x = -Math.PI / 2; anel.position.set(0, 0.015, 0.4); g.add(anel);

  g.position.set(a.x, 0, a.z);
  // virados um pouco para a câmera, como numa maquete
  g.rotation.y = Math.atan2(CAMERA_PADRAO.x - a.x, CAMERA_PADRAO.z - a.z) * 0.55;
  g.traverse((o) => { o.userData.agente = a.id; });
  return { grupo: g, pessoa: p, pernas, tronco, cabeca, bracos, telaMat, luzTela, anel, fase: Math.random() * 10 };
}

/**
 * Monta o escritório dentro de 'caixa'. aoEscolher(id | null) quando tocam num agente.
 * Devolve: atualizar(estados), selecionar(id | null), destruir().
 */
export function criarEscritorio(caixaEl, { aoEscolher, aoAbrirQuadro }) {
  const leve = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4 || matchMedia('(max-width: 640px)').matches;
  const renderer = new THREE.WebGLRenderer({ antialias: !leve, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, leve ? 1.25 : 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = leve ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;
  caixaEl.appendChild(renderer.domElement);
  renderer.domElement.className = 'esc-canvas';

  const cena = new THREE.Scene();
  cena.background = new THREE.Color(0xeef3fb);
  cena.fog = new THREE.Fog(0xeef3fb, 30, 55);
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
  camera.position.copy(CAMERA_PADRAO);

  cena.add(new THREE.HemisphereLight(0xffffff, 0xc9d6ea, 1.1));
  const sol = new THREE.DirectionalLight(0xffffff, 1.7);
  sol.position.set(7, 14, 8); sol.castShadow = true;
  sol.shadow.mapSize.set(leve ? 1024 : 2048, leve ? 1024 : 2048);
  Object.assign(sol.shadow.camera, { left: -13, right: 13, top: 10, bottom: -10, near: 1, far: 40 });
  sol.shadow.bias = -0.0004; sol.shadow.normalBias = 0.02;
  cena.add(sol);

  sala(cena); decoracao(cena);
  const quadro = quadroOportunidades(cena);
  const tv = telaGestao(cena);
  const est = {};
  for (const a of AGENTES) { est[a.id] = { ...estacao(a), dados: a, status: 'parado', fila: [], vistoEm: null, passeio: null }; cena.add(est[a.id].grupo); }

  const controles = new OrbitControls(camera, renderer.domElement);
  controles.target.copy(ALVO_PADRAO);
  Object.assign(controles, { enableDamping: true, dampingFactor: 0.08, enablePan: false, minDistance: 5, maxDistance: 46,
    minPolarAngle: 0.35, maxPolarAngle: 1.22, rotateSpeed: 0.7, zoomSpeed: 0.8 });
  controles.update();

  // Rótulos em HTML (nome e balão do que está fazendo), presos à cabeça de cada um
  const camada = document.createElement('div'); camada.className = 'esc-rotulos'; caixaEl.appendChild(camada);
  const rotulos = {};
  for (const a of AGENTES) {
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'esc-rotulo parado';
    el.innerHTML = '<span class="esc-balao"></span><span class="esc-placa"><i class="esc-ponto"></i><b></b></span>';
    el.querySelector('b').textContent = a.nome;
    el.setAttribute('aria-label', `${a.nome}: abrir`);
    el.addEventListener('click', () => aoEscolher(a.id));
    camada.appendChild(el); rotulos[a.id] = el;
  }

  // Toque/clique: escolhe o agente (arrastar só gira a câmera)
  const ray = new THREE.Raycaster(), ponteiro = new THREE.Vector2();
  let inicio = null, sobre = null, selecionado = null;
  const acharAgente = (ev) => {
    const r = renderer.domElement.getBoundingClientRect();
    ponteiro.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ponteiro, camera);
    const hit = ray.intersectObjects([...AGENTES.map((a) => est[a.id].grupo), quadro.grupo, tv.grupo], true)[0];
    if (hit?.object.userData.quadro) return { quadro: hit.object.userData.quadro };
    return hit?.object.userData.agente || null;
  };
  const aoDescer = (ev) => { inicio = { x: ev.clientX, y: ev.clientY }; };
  const aoSubir = (ev) => {
    if (!inicio || Math.hypot(ev.clientX - inicio.x, ev.clientY - inicio.y) > 6) { inicio = null; return; }
    inicio = null;
    const alvo = acharAgente(ev);
    if (alvo?.quadro) aoAbrirQuadro?.(alvo.quadro); else aoEscolher(alvo);
  };
  const aoMover = (ev) => {
    if (ev.pointerType !== 'mouse') return;
    const alvo = acharAgente(ev);
    sobre = typeof alvo === 'string' ? alvo : null; renderer.domElement.style.cursor = alvo ? 'pointer' : 'grab';
  };
  renderer.domElement.addEventListener('pointerdown', aoDescer);
  renderer.domElement.addEventListener('pointerup', aoSubir);
  renderer.domElement.addEventListener('pointermove', aoMover);

  // Câmera vai até o agente escolhido e volta ao todo quando fecha
  const alvoCam = { alvo: ALVO_PADRAO.clone(), pos: null };
  function selecionar(id) {
    selecionado = id;
    if (id) {
      const g = est[id].grupo;
      const centro = new THREE.Vector3(g.position.x, 0.9, g.position.z);
      const dir = camera.position.clone().sub(controles.target).normalize();
      alvoCam.alvo = centro; alvoCam.pos = centro.clone().add(dir.multiplyScalar(8.5));
    } else { alvoCam.alvo = ALVO_PADRAO.clone(); alvoCam.pos = posPadrao(camera.aspect); }
    for (const a of AGENTES) rotulos[a.id].classList.toggle('escolhido', a.id === id);
  }
  let mexeu = false;
  controles.addEventListener('start', () => { alvoCam.pos = null; mexeu = true; }); // a pessoa mexeu: para a viagem

  const TELAS = { parado: [0x000000, 0], na_fila: [0x2d4b7a, 0.25], trabalhando: [0x4f8ff0, 1.1], pronto: [0x3fbf7f, 0.8], erro: [0xd64545, 0.7] };
  // Novidade: relatório pronto → o agente leva o relatório até a mesa do Diretor (pilha para você avaliar)
  // e cola a principal oportunidade no quadro; sugestão executada → cola no quadro. Depois volta e senta.
  let comecou = false, relatoriosPendentes = 0;
  function novidades(estados) {
    const lista = [];
    for (const a of AGENTES) {
      const n = estados?.[a.id]?.novidade;
      if (!n?.em) continue;
      if (n.titulo) lista.push({ agente: a.nome, titulo: n.titulo, em: n.em });
      const e = est[a.id];
      if (comecou && (!e.vistoEm || n.em > e.vistoEm)) e.fila.push({ agente: a.nome, titulo: n.titulo, relatorio: n.tipo !== 'execucao' && a.id !== 'diretor' });
      e.vistoEm = n.em > (e.vistoEm || '') ? n.em : e.vistoEm;
    }
    if (!comecou) { quadro.definir(lista.sort((x, y) => (x.em < y.em ? 1 : -1))); comecou = true; }
    // Relatórios com sugestões esperando sua decisão = papéis na mesa do Diretor
    relatoriosPendentes = AGENTES.filter((a) => a.id !== 'diretor' && (estados?.[a.id]?.sugestoes || []).some((x) => x.status === 'pendente')).length;
  }
  function atualizar(estados) {
    if (estados) novidades(estados);
    for (const a of AGENTES) {
      const s = estados?.[a.id] || {}; const status = s.status || 'parado';
      est[a.id].status = status;
      const [cor, forca] = TELAS[status] || TELAS.parado;
      est[a.id].telaMat.emissive.setHex(cor); est[a.id].telaMat.emissiveIntensity = forca;
      est[a.id].luzTela.color.setHex(cor || 0x6aa8ff); est[a.id].luzTela.intensity = status === 'trabalhando' ? 2.2 : forca > 0 ? 1 : 0;
      const el = rotulos[a.id];
      el.className = `esc-rotulo ${status}${a.id === selecionado ? ' escolhido' : ''}`;
      el.querySelector('.esc-balao').textContent = status === 'trabalhando' ? (s.etapa || 'Trabalhando…')
        : status === 'na_fila' ? 'Na fila, já vou começar' : status === 'pronto' ? 'Relatório pronto!' : status === 'erro' ? 'Algo deu errado' : '';
    }
  }

  function redimensionar() {
    const { clientWidth: l, clientHeight: a } = caixaEl;
    if (!l || !a) return;
    renderer.setSize(l, a, false); camera.aspect = l / a;
    camera.fov = 36; camera.updateProjectionMatrix();
    if (!mexeu && !selecionado) { camera.position.copy(posPadrao(camera.aspect)); controles.update(); }
  }
  const obs = new ResizeObserver(redimensionar); obs.observe(caixaEl); redimensionar();

  const relogio = new THREE.Clock(); const v = new THREE.Vector3();
  let ultimoT = null;

  // Pilha de relatórios na mesa do Diretor
  const pilha = new THREE.Group(); pilha.position.set(0.62, 0.79, 0.86); est.diretor.grupo.add(pilha);
  const folhaMat = mat(BRANCO, { roughness: 0.6 }), capaMat = mat(AZUL);
  let naPilha = -1;
  function mostrarPilha(n) {
    n = Math.min(10, Math.max(0, n));
    if (n === naPilha) return; naPilha = n;
    while (pilha.children.length) { const c = pilha.children.pop(); c.geometry.dispose(); }
    for (let i = 0; i < n; i++) {
      const f = caixa(0.3, 0.014, 0.4, i % 2 ? folhaMat : capaMat, Math.sin(i * 2.1) * 0.02, i * 0.018, Math.cos(i * 1.7) * 0.02);
      f.rotation.y = Math.sin(i * 1.3) * 0.18; f.userData.agente = 'diretor'; pilha.add(f);
    }
  }
  for (const a of AGENTES) {
    const papel = caixa(0.26, 0.015, 0.34, folhaMat, 0, -0.6, 0.1); papel.visible = false;
    papel.userData.agente = a.id; est[a.id].bracos[1].add(papel); est[a.id].papel = papel;
  }

  // Caminho (em coordenadas do mundo) de um ponto a outro, dando a volta no quadro se precisar atravessá-lo
  const viradoW = quadro.frente.clone().sub(quadro.centro).setY(0).normalize();
  const planoW = new THREE.Vector3(viradoW.z, 0, -viradoW.x);
  function trecho(de, para) {
    const C = quadro.centro, s0 = de.clone().sub(C).dot(viradoW), s1 = para.clone().sub(C).dot(viradoW);
    const pts = [];
    if ((s0 < 0.25) !== (s1 < 0.25)) {
      const t = Math.min(1, Math.max(0, (s0 - 0.25) / ((s0 - s1) || 1e-6)));
      const off = de.clone().lerp(para, t).sub(C).dot(planoW);
      if (Math.abs(off) < 2.3) pts.push(C.clone().add(planoW.clone().multiplyScalar(off >= 0 ? 2.3 : -2.3)).add(viradoW.clone().multiplyScalar(0.35)));
    }
    pts.push(para.clone());
    return pts;
  }
  function iniciarPasseio(e, item) {
    e.grupo.position.y = 0; e.grupo.updateMatrixWorld(true); est.diretor.grupo.updateMatrixWorld(true);
    const local = (w) => e.grupo.worldToLocal(w.clone());
    const paradas = [];
    if (item.relatorio) {
      const d = est.diretor.grupo;
      paradas.push({ pos: d.localToWorld(new THREE.Vector3(0.3, 0, 1.85)), olhar: d.localToWorld(new THREE.Vector3(0.62, 0, 0.86)), acao: 'entregar' });
    }
    if (item.titulo) paradas.push({ pos: quadro.frente.clone(), olhar: quadro.centro.clone(), acao: 'colar' });
    if (!paradas.length) return null;
    const lado = local(paradas[0].pos).x >= 0 ? 1 : -1;
    const saidaL = new THREE.Vector3(lado * 1.3, 0, -0.15), saidaW = e.grupo.localToWorld(saidaL.clone());
    const etapas = [{ tipo: 'levantar' }];
    let pts = [new THREE.Vector3(0, 0, 0), saidaL], atual = saidaW;
    for (const pa of paradas) {
      pts.push(...trecho(atual, pa.pos).map(local));
      etapas.push({ tipo: 'andar', pts });
      const q = local(pa.pos), o = local(pa.olhar);
      etapas.push({ tipo: pa.acao, olhar: Math.atan2(o.x - q.x, o.z - q.z) });
      pts = [q]; atual = pa.pos;
    }
    pts.push(...trecho(atual, saidaW).map(local), new THREE.Vector3(0, 0, 0));
    etapas.push({ tipo: 'andar', pts }, { tipo: 'sentar' });
    return { item, etapas, i: 0, tempo: 0, trecho: 0, entregou: !item.relatorio };
  }
  const SUAVE = (k) => k * k * (3 - 2 * k);
  function pose(e, k, andando, f) { // k: 0 sentado → 1 em pé
    e.pessoa.position.y = 0.34 * k;
    for (const pe of e.pernas) {
      const passo = andando ? Math.sin(f * 9) * 0.55 * pe.lado : 0;
      pe.quadril.rotation.x = -Math.PI / 2 * (1 - k) + passo * k;
      pe.joelho.rotation.x = Math.PI / 2 * (1 - k) + (andando ? Math.max(0, Math.sin(f * 9 + pe.lado * 1.6)) * 0.6 * k : 0);
    }
    e.bracos.forEach((b, i) => {
      b.rotation.x = -0.95 * (1 - k) + (andando ? Math.sin(f * 9) * 0.45 * (i ? 1 : -1) : -0.05) * k;
      b.rotation.z = (i ? 1 : -1) * (0.12 * (1 - k) + 0.07 * k);
    });
    e.tronco.rotation.x = -0.04 * (1 - k); e.cabeca.rotation.set(0, 0, 0);
  }
  function andar(e, pontos, dt) {
    const p = e.pessoa.position, alvo = pontos[e.passeio.trecho + 1];
    if (!alvo) return true;
    const dx = alvo.x - p.x, dz = alvo.z - p.z, dist = Math.hypot(dx, dz), passo = 1.7 * dt;
    if (dist > 0.001) {
      let dif = Math.atan2(dx, dz) - e.pessoa.rotation.y; dif = Math.atan2(Math.sin(dif), Math.cos(dif));
      e.pessoa.rotation.y += dif * Math.min(1, dt * 10);
    }
    if (dist <= passo) { p.x = alvo.x; p.z = alvo.z; e.passeio.trecho += 1; return e.passeio.trecho >= pontos.length - 1; }
    p.x += (dx / dist) * passo; p.z += (dz / dist) * passo;
    return false;
  }
  const virar = (e, ang, dt, vel = 8) => { let d = ang - e.pessoa.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d)); e.pessoa.rotation.y += d * Math.min(1, dt * vel); };
  function passear(e, dt, t) {
    const ps = e.passeio, et = ps.etapas[ps.i];
    ps.tempo += dt;
    const seguir = () => { ps.i += 1; ps.tempo = 0; ps.trecho = 0; };
    const carregando = !ps.entregou;
    if (et.tipo === 'levantar') {
      pose(e, SUAVE(Math.min(1, ps.tempo / 0.6)), false, t); e.papel.visible = carregando;
      if (ps.tempo >= 0.6) seguir(); return;
    }
    if (et.tipo === 'andar') {
      pose(e, 1, true, t);
      if (carregando) { e.bracos[1].rotation.x = -0.75; e.bracos[1].rotation.z = 0.15; } // leva o relatório na mão
      if (andar(e, et.pts, dt)) seguir(); return;
    }
    if (et.tipo === 'entregar') {
      pose(e, 1, false, t); virar(e, et.olhar, dt);
      const k = Math.min(1, ps.tempo / 0.7);
      e.bracos[1].rotation.x = -0.75 - 0.6 * k; e.tronco.rotation.x = 0.25 * k; e.cabeca.rotation.x = 0.3 * k;
      if (!ps.entregou && ps.tempo > 0.8) { ps.entregou = true; e.papel.visible = false; }
      if (ps.tempo > 1.5) seguir(); return;
    }
    if (et.tipo === 'colar') {
      pose(e, 1, false, t); virar(e, et.olhar, dt);
      const b = e.bracos[1]; b.rotation.x = -2.5 + Math.sin(t * 7) * 0.18; b.rotation.z = 0.25 + Math.sin(t * 5) * 0.12; // escrevendo
      e.cabeca.rotation.x = -0.15;
      if (!et.feito && ps.tempo > 1.2) { quadro.colar({ agente: ps.item.agente, titulo: ps.item.titulo }); et.feito = true; }
      if (ps.tempo > 2.6) seguir(); return;
    }
    // sentar: vira para a mesa e senta
    virar(e, 0, dt, 10);
    pose(e, 1 - SUAVE(Math.min(1, ps.tempo / 0.6)), false, t);
    if (ps.tempo >= 0.6) { e.pessoa.rotation.y = 0; e.pessoa.position.set(0, 0, 0); pose(e, 0, false, t); e.papel.visible = false; e.passeio = null; }
  }
  let visivel = true;
  const io = new IntersectionObserver(([e]) => { visivel = e.isIntersecting; }); io.observe(caixaEl);
  renderer.setAnimationLoop(() => {
    if (document.hidden || !visivel) return;
    const t = relogio.getElapsedTime();
    if (alvoCam.pos) {
      controles.target.lerp(alvoCam.alvo, 0.07); camera.position.lerp(alvoCam.pos, 0.07);
      if (camera.position.distanceTo(alvoCam.pos) < 0.05) alvoCam.pos = null;
    }
    controles.update();
    const dt = Math.min(0.05, t - (ultimoT ?? t)); ultimoT = t;
    let aCaminho = 0;
    for (const a of AGENTES) {
      const e = est[a.id], f = t + e.fase;
      if (!e.passeio && e.fila.length) e.passeio = iniciarPasseio(e, e.fila.shift());
      if (e.passeio || e.fila.some((x) => x.relatorio)) aCaminho += e.fila.filter((x) => x.relatorio).length + (e.passeio && !e.passeio.entregou ? 1 : 0);
      if (e.passeio) { passear(e, dt, t); } else {
      const trab = e.status === 'trabalhando';
      e.tronco.scale.y = 1 + Math.sin(f * 2) * 0.012;                                    // respiração
      e.tronco.rotation.x = trab ? 0.1 + Math.sin(f * 1.3) * 0.02 : -0.04;               // inclina para o notebook
      e.cabeca.rotation.y = trab ? Math.sin(f * 0.8) * 0.12 : Math.sin(f * 0.35) * 0.35; // olha a tela / olha em volta
      e.cabeca.rotation.x = trab ? 0.18 + Math.sin(f * 6) * 0.03 : 0;
      e.bracos.forEach((b, i) => { b.rotation.x = trab ? -1.05 + Math.sin(f * 14 + i * Math.PI) * 0.12 : -0.95; });
      if (e.status === 'pronto') e.grupo.position.y = Math.max(0, Math.sin(f * 3)) * 0.04;  // pulinho de alegria
      else e.grupo.position.y = 0;
      }
      const alvo = a.id === selecionado ? 0.95 : a.id === sobre ? 0.5 : 0;
      e.anel.material.opacity += (alvo - e.anel.material.opacity) * 0.15;
      // rótulo sobre a cabeça
      v.set(0, 2.05, 0.1); e.pessoa.localToWorld(v); v.project(camera);
      const el = rotulos[a.id];
      if (v.z > 1) { el.style.display = 'none'; continue; }
      el.style.display = '';
      el.style.transform = `translate(-50%, -100%) translate(${((v.x + 1) / 2) * caixaEl.clientWidth}px, ${((1 - v.y) / 2) * caixaEl.clientHeight}px)`;
      el.style.zIndex = String(1000 - Math.round(v.z * 1000));
    }
    mostrarPilha(relatoriosPendentes - aCaminho);
    renderer.render(cena, camera);
  });

  function destruir() {
    renderer.setAnimationLoop(null); obs.disconnect(); io.disconnect(); controles.dispose();
    renderer.domElement.removeEventListener('pointerdown', aoDescer);
    renderer.domElement.removeEventListener('pointerup', aoSubir);
    renderer.domElement.removeEventListener('pointermove', aoMover);
    cena.traverse((o) => {
      o.geometry?.dispose();
      for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.dispose(); }
    });
    renderer.dispose(); renderer.domElement.remove(); camada.remove();
  }

  return { atualizar, selecionar, destruir, quadros: (g) => tv.desenhar(g) };
}
