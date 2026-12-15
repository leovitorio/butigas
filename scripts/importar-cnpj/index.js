#!/usr/bin/env node
// =====================================================================
// Butigás · Importação de prospects a partir dos dados abertos do CNPJ
// (Receita Federal). Rodar manualmente, uma vez por mês.
//
//   node importar-cnpj/index.js <pasta-com-os-zips> [opções]
//
// Opções:
//   --sem-supabase      só gera saida/prospects.csv (não grava no banco)
//   --sem-prefiltro     parseia todas as linhas (mais lento; para auditoria)
//   --saida <pasta>     pasta de saída (padrão: scripts/importar-cnpj/saida)
//   --config <arquivo>  regiões/CNAEs (padrão: config/regioes.json na raiz)
//
// A pasta deve conter Municipios*.zip, Estabelecimentos*.zip e Empresas*.zip
// (ou os CSVs já extraídos: *MUNICCSV*, *ESTABELE*, *EMPRECSV*).
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  normalizarNome, soDigitos, carregarEnv, clienteSupabase, lerArgs,
  lerCsvReceita, arquivosDoTipo, csvCelula, emLotes,
} from '../lib/comum.js';

const aqui = path.dirname(fileURLToPath(import.meta.url));
carregarEnv(aqui);

// Colunas (0-based) dos arquivos da Receita
const EST = {
  cnpj_basico: 0, cnpj_ordem: 1, cnpj_dv: 2, matriz_filial: 3, nome_fantasia: 4, situacao: 5,
  data_inicio: 10, cnae_principal: 11, cnae_secundaria: 12, tipo_logradouro: 13, logradouro: 14,
  numero: 15, complemento: 16, bairro: 17, cep: 18, uf: 19, municipio: 20,
  ddd1: 21, tel1: 22, ddd2: 23, tel2: 24, email: 27,
};
const EMP = { cnpj_basico: 0, razao_social: 1 };

const log = (...a) => console.error(...a);
const fmt = (n) => n.toLocaleString('pt-BR');

function carregarConfig(arquivo) {
  const cfg = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  const cidades = new Map(); // nome normalizado -> { regiao, nome }
  for (const [regiao, def] of Object.entries(cfg.regioes)) {
    for (const nome of def.municipios) cidades.set(normalizarNome(nome), { regiao, nome });
  }
  return {
    uf: (cfg.uf || 'MG').toUpperCase(),
    situacao: parseInt(cfg.situacao_ativa || '02', 10),
    cnaes: (cfg.cnaes || ['4784900']).map(soDigitos),
    regioes: cfg.regioes,
    cidades,
  };
}

function telefone(ddd, numero) {
  const d = soDigitos(ddd), n = soDigitos(numero);
  if (!n) return null;
  return (d + n) || null;
}

function data(aaaammdd) {
  const s = soDigitos(aaaammdd);
  if (s.length !== 8 || s === '00000000') return null;
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

function limpar(s) {
  const v = String(s ?? '').replace(/\s+/g, ' ').trim();
  return v || null;
}

async function main() {
  const { pos, flags } = lerArgs(process.argv.slice(2));
  const pasta = pos[0];
  if (!pasta || !fs.existsSync(pasta)) {
    log('Uso: node importar-cnpj/index.js <pasta-com-os-zips-da-receita> [--sem-supabase] [--sem-prefiltro]');
    process.exit(1);
  }
  const cfg = carregarConfig(flags.config || path.resolve(aqui, '..', '..', 'config', 'regioes.json'));
  const pastaSaida = flags.saida || path.join(aqui, 'saida');
  const usarSupabase = !flags['sem-supabase'];
  const sb = usarSupabase ? clienteSupabase() : null;
  const inicio = Date.now();

  // 1) Municípios: código da Receita -> cidade configurada
  const arqMun = arquivosDoTipo(pasta, 'municipios');
  if (!arqMun.length) throw new Error('Municipios*.zip não encontrado na pasta.');
  const codigos = new Map(); // código (sem zeros à esquerda) -> { regiao, nome }
  const encontradas = new Set();
  for (const arq of arqMun) {
    for await (const [codigo, nome] of lerCsvReceita(arq)) {
      const cidade = cfg.cidades.get(normalizarNome(nome));
      if (cidade) {
        codigos.set(String(parseInt(codigo, 10)), cidade);
        encontradas.add(normalizarNome(nome));
      }
    }
  }
  const faltando = [...cfg.cidades.keys()].filter((n) => !encontradas.has(n));
  log(`Municípios: ${codigos.size} códigos para ${cfg.cidades.size} cidades configuradas.`);
  if (faltando.length) log(`ATENÇÃO: não encontrados no arquivo de municípios: ${faltando.join(', ')}`);

  // 2) Estabelecimentos (streaming) com filtros de CNAE, situação, UF e município
  const prefiltro = flags['sem-prefiltro'] ? undefined : (linha) => cfg.cnaes.some((c) => linha.includes(c));
  const prospects = new Map(); // cnpj -> registro
  const basicos = new Set();
  const descartes = { situacao: 0, uf: 0, municipio: 0 };
  for (const arq of arquivosDoTipo(pasta, 'estabelecimentos')) {
    const contador = { linhas: 0 };
    const t0 = Date.now();
    for await (const r of lerCsvReceita(arq, { prefiltro, contador })) {
      const principal = soDigitos(r[EST.cnae_principal]);
      const secundarios = String(r[EST.cnae_secundaria] ?? '').split(',').map(soDigitos).filter(Boolean);
      let origem = null;
      if (cfg.cnaes.includes(principal)) origem = 'principal';
      else if (secundarios.some((c) => cfg.cnaes.includes(c))) origem = 'secundario';
      if (!origem) continue;

      if (parseInt(r[EST.situacao], 10) !== cfg.situacao) { descartes.situacao++; continue; }
      if (String(r[EST.uf]).trim().toUpperCase() !== cfg.uf) { descartes.uf++; continue; }
      const cidade = codigos.get(String(parseInt(r[EST.municipio], 10)));
      if (!cidade) { descartes.municipio++; continue; }

      const basico = soDigitos(r[EST.cnpj_basico]).padStart(8, '0');
      const cnpj = basico + soDigitos(r[EST.cnpj_ordem]).padStart(4, '0') + soDigitos(r[EST.cnpj_dv]).padStart(2, '0');
      const logradouro = [limpar(r[EST.tipo_logradouro]), limpar(r[EST.logradouro])].filter(Boolean).join(' ');
      const numero = limpar(r[EST.numero]);
      const complemento = limpar(r[EST.complemento]);
      const cep = soDigitos(r[EST.cep]);

      basicos.add(basico);
      prospects.set(cnpj, {
        cnpj,
        razao_social: null,
        nome_fantasia: limpar(r[EST.nome_fantasia]),
        cnae_origem: origem,
        regiao: cidade.regiao,
        municipio: cidade.nome,
        bairro: limpar(r[EST.bairro]),
        endereco: [logradouro, numero].filter(Boolean).join(', ') + (complemento ? ` - ${complemento}` : '') || null,
        cep: cep.length === 8 ? cep : null,
        telefone1: telefone(r[EST.ddd1], r[EST.tel1]),
        telefone2: telefone(r[EST.ddd2], r[EST.tel2]),
        email: limpar(r[EST.email])?.toLowerCase() ?? null,
        data_inicio_atividade: data(r[EST.data_inicio]),
        ativo_receita: true,
      });
    }
    log(`${path.basename(arq)}: ${fmt(contador.linhas)} linhas lidas em ${((Date.now() - t0) / 1000).toFixed(0)} s · ${fmt(prospects.size)} prospects até agora`);
  }

  // 3) Empresas: razão social dos cnpj_basico filtrados
  if (basicos.size) {
    const razoes = new Map();
    const preEmp = (linha) => basicos.has(linha.charCodeAt(0) === 34 ? linha.slice(1, 9) : linha.slice(0, 8));
    for (const arq of arquivosDoTipo(pasta, 'empresas')) {
      const contador = { linhas: 0 };
      for await (const r of lerCsvReceita(arq, { prefiltro: preEmp, contador })) {
        const b = soDigitos(r[EMP.cnpj_basico]).padStart(8, '0');
        if (basicos.has(b)) razoes.set(b, limpar(r[EMP.razao_social]));
      }
      log(`${path.basename(arq)}: ${fmt(contador.linhas)} linhas lidas`);
    }
    for (const p of prospects.values()) p.razao_social = razoes.get(p.cnpj.slice(0, 8)) ?? null;
  }

  const lista = [...prospects.values()].sort((a, b) =>
    a.regiao.localeCompare(b.regiao) || a.municipio.localeCompare(b.municipio, 'pt-BR') ||
    String(a.bairro).localeCompare(String(b.bairro), 'pt-BR'));

  // 4) CSV para conferência (UTF-8 com BOM, separador ';' para abrir no Excel)
  fs.mkdirSync(pastaSaida, { recursive: true });
  const colunas = ['cnpj', 'razao_social', 'nome_fantasia', 'cnae_origem', 'regiao', 'municipio', 'bairro', 'endereco',
    'cep', 'telefone1', 'telefone2', 'email', 'data_inicio_atividade'];
  const csv = '﻿' + [colunas.join(';'), ...lista.map((p) => colunas.map((c) => csvCelula(p[c])).join(';'))].join('\r\n') + '\r\n';
  const arqCsv = path.join(pastaSaida, 'prospects.csv');
  fs.writeFileSync(arqCsv, csv, 'utf8');
  log(`CSV gerado: ${arqCsv}`);

  // 5) Upsert no Supabase + marcação dos que saíram da base ativa
  let desativados = 0;
  if (sb) {
    const agora = new Date().toISOString();
    let enviados = 0;
    for (const lote of emLotes(lista, 500)) {
      const { error } = await sb.from('prospects')
        .upsert(lote.map((p) => ({ ...p, importado_em: agora })), { onConflict: 'cnpj' });
      if (error) throw new Error(`Erro no upsert: ${error.message}`);
      enviados += lote.length;
      log(`Upsert: ${fmt(enviados)}/${fmt(lista.length)}`);
    }

    // Só considera as cidades configuradas, para não desativar quem foi importado com outra configuração
    const nomesCidades = [...new Set([...cfg.cidades.values()].map((c) => c.nome))];
    const existentes = [];
    for (let de = 0; ; de += 1000) {
      const { data: pagina, error } = await sb.from('prospects').select('cnpj')
        .eq('ativo_receita', true).in('municipio', nomesCidades).range(de, de + 999);
      if (error) throw new Error(`Erro ao ler prospects: ${error.message}`);
      existentes.push(...pagina.map((p) => p.cnpj));
      if (pagina.length < 1000) break;
    }
    const sairam = existentes.filter((c) => !prospects.has(c));
    for (const lote of emLotes(sairam, 200)) {
      const { error } = await sb.from('prospects').update({ ativo_receita: false }).in('cnpj', lote);
      if (error) throw new Error(`Erro ao desativar: ${error.message}`);
    }
    desativados = sairam.length;
  }

  // 6) Resumo por região e município
  const resumo = new Map();
  for (const p of lista) {
    const k = `${p.regiao}|${p.municipio}`;
    const r = resumo.get(k) ?? { regiao: p.regiao, municipio: p.municipio, total: 0, principal: 0, secundario: 0, com_telefone: 0, sem_telefone: 0 };
    r.total++;
    r[p.cnae_origem]++;
    if (p.telefone1 || p.telefone2) r.com_telefone++; else r.sem_telefone++;
    resumo.set(k, r);
  }
  console.log('\nResumo por região e município');
  for (const regiao of Object.keys(cfg.regioes)) {
    const linhas = [...resumo.values()].filter((r) => r.regiao === regiao);
    const tot = linhas.reduce((a, r) => ({
      total: a.total + r.total, principal: a.principal + r.principal, secundario: a.secundario + r.secundario,
      com_telefone: a.com_telefone + r.com_telefone, sem_telefone: a.sem_telefone + r.sem_telefone,
    }), { total: 0, principal: 0, secundario: 0, com_telefone: 0, sem_telefone: 0 });
    console.log(`\n${cfg.regioes[regiao].nome}: ${tot.total} (CNAE principal ${tot.principal} · secundário ${tot.secundario} · com telefone ${tot.com_telefone} · sem telefone ${tot.sem_telefone})`);
    if (linhas.length) {
      console.table(linhas.map(({ municipio, total, principal, secundario, com_telefone, sem_telefone }) =>
        ({ municipio, total, principal, secundario, com_telefone, sem_telefone })));
    }
  }
  console.log(`\nDescartados com o CNAE: situação ≠ ativa ${descartes.situacao} · outra UF ${descartes.uf} · fora das cidades ${descartes.municipio}`);
  if (sb) console.log(`Marcados como inativos na Receita: ${desativados}`);
  console.log(`Concluído em ${((Date.now() - inicio) / 1000).toFixed(0)} s.`);
}

main().catch((e) => { log(`\nERRO: ${e.message}`); process.exit(1); });
