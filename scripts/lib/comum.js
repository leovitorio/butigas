// Utilitários compartilhados pelos scripts de importação.
import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import yauzl from 'yauzl';
import iconv from 'iconv-lite';
import { parse } from 'csv-parse';
import { createClient } from '@supabase/supabase-js';

// Maiúsculas, sem acento, sem pontuação e sem espaços extras.
export function normalizarNome(s) {
  return String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const soDigitos = (s) => String(s ?? '').replace(/\D/g, '');

export function carregarEnv(dirScript) {
  for (const arq of [path.join(dirScript, '..', '.env'), path.join(dirScript, '.env')]) {
    try { if (fs.existsSync(arq)) process.loadEnvFile(arq); } catch { /* ignora */ }
  }
}

export function clienteSupabase() {
  const url = process.env.SUPABASE_URL;
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !chave) {
    throw new Error('Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY em scripts/.env (ou use --sem-supabase).');
  }
  return createClient(url, chave, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function lerArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) flags[k] = v;
      else if (argv[i + 1] && !argv[i + 1].startsWith('--')) flags[k] = argv[++i];
      else flags[k] = true;
    } else pos.push(a);
  }
  return { pos, flags };
}

// Abre um arquivo (zip ou texto) e devolve, em sequência, um stream por arquivo interno.
// O consumidor deve ler cada stream até o fim antes de pedir o próximo.
function abrirZip(arquivo) {
  return new Promise((resolve, reject) => {
    yauzl.open(arquivo, { lazyEntries: true, autoClose: false }, (err, zip) => (err ? reject(err) : resolve(zip)));
  });
}

function proximaEntrada(zip) {
  return new Promise((resolve, reject) => {
    const limpar = () => { zip.off('entry', onEntry); zip.off('end', onEnd); zip.off('error', onErr); };
    const onEntry = (e) => { limpar(); resolve(e); };
    const onEnd = () => { limpar(); resolve(null); };
    const onErr = (err) => { limpar(); reject(err); };
    zip.on('entry', onEntry); zip.on('end', onEnd); zip.on('error', onErr);
    zip.readEntry();
  });
}

async function* streamsDoArquivo(arquivo) {
  if (!/\.zip$/i.test(arquivo)) {
    yield fs.createReadStream(arquivo);
    return;
  }
  const zip = await abrirZip(arquivo);
  try {
    for (let e = await proximaEntrada(zip); e; e = await proximaEntrada(zip)) {
      if (/\/$/.test(e.fileName)) continue;
      const stream = await new Promise((resolve, reject) =>
        zip.openReadStream(e, (err, st) => (err ? reject(err) : resolve(st))));
      yield stream;
    }
  } finally {
    zip.close();
  }
}

// Transform que quebra em linhas e só deixa passar as que satisfazem o filtro.
// Reduz muito o trabalho do parser de CSV nos arquivos grandes.
function filtroDeLinhas(filtro, contador) {
  let resto = '';
  const decoder = new StringDecoder('utf8');
  return new Transform({
    transform(chunk, _enc, cb) {
      const texto = resto + (typeof chunk === 'string' ? chunk : decoder.write(chunk));
      const linhas = texto.split('\n');
      resto = linhas.pop();
      let saida = '';
      for (const l of linhas) {
        contador.linhas++;
        if (filtro(l)) saida += l + '\n';
      }
      if (saida) this.push(saida);
      cb();
    },
    flush(cb) {
      resto += decoder.end();
      if (resto) { contador.linhas++; if (filtro(resto)) this.push(resto + '\n'); }
      cb();
    },
  });
}

/**
 * Lê CSVs da Receita (sem cabeçalho, ';', aspas duplas, ISO-8859-1) em streaming.
 * @param {string} arquivo  zip ou CSV já extraído
 * @param {{prefiltro?: (linha:string)=>boolean, contador?: {linhas:number}, encoding?: string}} opcoes
 * @returns {AsyncGenerator<string[]>}
 */
export async function* lerCsvReceita(arquivo, { prefiltro, contador = { linhas: 0 }, encoding = 'latin1' } = {}) {
  for await (const bruto of streamsDoArquivo(arquivo)) {
    let fluxo = bruto.pipe(iconv.decodeStream(encoding));
    if (prefiltro) fluxo = fluxo.pipe(filtroDeLinhas(prefiltro, contador));
    const parser = fluxo.pipe(parse({
      delimiter: ';',
      quote: '"',
      relax_quotes: true,
      relax_column_count: true,
      skip_empty_lines: true,
      skip_records_with_error: true,
    }));
    for await (const registro of parser) {
      if (!prefiltro) contador.linhas++;
      yield registro;
    }
  }
}

// Lista arquivos da pasta por tipo: zips da Receita ou CSVs já extraídos.
export function arquivosDoTipo(pasta, tipo) {
  const padroes = {
    municipios: [/^municipios.*\.zip$/i, /MUNICCSV/i],
    estabelecimentos: [/^estabelecimentos.*\.zip$/i, /ESTABELE/i],
    empresas: [/^empresas.*\.zip$/i, /EMPRECSV/i],
  }[tipo];
  return fs.readdirSync(pasta)
    .filter((f) => padroes.some((p) => p.test(f)))
    .sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }))
    .map((f) => path.join(pasta, f));
}

export function csvCelula(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const emLotes = (lista, tamanho) => {
  const lotes = [];
  for (let i = 0; i < lista.length; i += tamanho) lotes.push(lista.slice(i, i + tamanho));
  return lotes;
};
