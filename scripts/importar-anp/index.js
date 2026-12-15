#!/usr/bin/env node
// =====================================================================
// Butigás · Cruzamento opcional com a lista de revendas autorizadas da ANP
//
//   node importar-anp/index.js <arquivo.csv> [opções]
//
// Lê um CSV exportado da ANP (com cabeçalho), encontra os prospects pelo CNPJ
// e preenche registro_anp e anp_verificado = true.
//
// Opções:
//   --coluna-cnpj <nome>      nome da coluna do CNPJ (padrão: detecta "CNPJ")
//   --coluna-registro <nome>  nome da coluna do número de autorização/registro
//                             (padrão: detecta "AUTORIZA", "REGISTRO" ou "NUMERO")
//   --encoding <latin1|utf8>  codificação do arquivo (padrão: detecta)
//   --sem-supabase            só mostra o que seria atualizado
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import iconv from 'iconv-lite';
import { parse } from 'csv-parse';
import { normalizarNome, soDigitos, carregarEnv, clienteSupabase, lerArgs } from '../lib/comum.js';

const aqui = path.dirname(fileURLToPath(import.meta.url));
carregarEnv(aqui);

function detectarEncoding(buf) {
  const amostra = buf.subarray(0, 64 * 1024);
  if (amostra[0] === 0xef && amostra[1] === 0xbb && amostra[2] === 0xbf) return 'utf8';
  // Se decodificar como UTF-8 gera caractere inválido, é latin1
  return amostra.toString('utf8').includes('�') ? 'latin1' : 'utf8';
}

function acharColuna(cabecalho, pedida, candidatos) {
  if (pedida) {
    const alvo = normalizarNome(pedida);
    const c = cabecalho.find((h) => normalizarNome(h) === alvo);
    if (!c) throw new Error(`Coluna "${pedida}" não encontrada. Colunas: ${cabecalho.join(' | ')}`);
    return c;
  }
  for (const cand of candidatos) {
    const c = cabecalho.find((h) => normalizarNome(h).includes(cand));
    if (c) return c;
  }
  return null;
}

async function main() {
  const { pos, flags } = lerArgs(process.argv.slice(2));
  const arquivo = pos[0];
  if (!arquivo || !fs.existsSync(arquivo)) {
    console.error('Uso: node importar-anp/index.js <arquivo-anp.csv> [--coluna-cnpj X] [--coluna-registro Y] [--sem-supabase]');
    process.exit(1);
  }
  const buf = fs.readFileSync(arquivo);
  const encoding = flags.encoding || detectarEncoding(buf);
  const texto = iconv.decode(buf, encoding).replace(/^﻿/, '');
  const primeira = texto.split(/\r?\n/, 1)[0];
  const delimitador = (primeira.match(/;/g) || []).length >= (primeira.match(/,/g) || []).length ? ';' : ',';

  const linhas = await new Promise((resolve, reject) => parse(texto, {
    delimiter: delimitador, columns: true, relax_quotes: true, relax_column_count: true, skip_empty_lines: true, trim: true,
  }, (err, out) => (err ? reject(err) : resolve(out))));
  if (!linhas.length) throw new Error('Arquivo vazio.');

  const cabecalho = Object.keys(linhas[0]);
  const colCnpj = acharColuna(cabecalho, flags['coluna-cnpj'], ['CNPJ']);
  const colReg = acharColuna(cabecalho, flags['coluna-registro'], ['AUTORIZACAO', 'AUTORIZA', 'REGISTRO', 'NUMERO']);
  if (!colCnpj || !colReg) {
    throw new Error(`Não identifiquei as colunas. Use --coluna-cnpj e --coluna-registro. Colunas: ${cabecalho.join(' | ')}`);
  }
  console.log(`Arquivo: ${linhas.length} linhas · encoding ${encoding} · separador "${delimitador}"`);
  console.log(`Colunas usadas: CNPJ = "${colCnpj}", registro = "${colReg}"`);

  const anp = new Map();
  for (const l of linhas) {
    const cnpj = soDigitos(l[colCnpj]).padStart(14, '0');
    const reg = String(l[colReg] ?? '').trim();
    if (cnpj.length === 14 && cnpj !== '00000000000000' && reg) anp.set(cnpj, reg);
  }
  console.log(`CNPJs válidos na lista da ANP: ${anp.size}`);

  if (flags['sem-supabase']) {
    console.log('Modo --sem-supabase: nada foi gravado. Exemplos:', [...anp.entries()].slice(0, 5));
    return;
  }

  const sb = clienteSupabase();
  const prospects = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await sb.from('prospects').select('id, cnpj, registro_anp, anp_verificado').range(de, de + 999);
    if (error) throw new Error(error.message);
    prospects.push(...data);
    if (data.length < 1000) break;
  }

  const atualizar = prospects.filter((p) => anp.has(p.cnpj) && (p.registro_anp !== anp.get(p.cnpj) || !p.anp_verificado));
  let feitos = 0;
  for (let i = 0; i < atualizar.length; i += 10) {
    await Promise.all(atualizar.slice(i, i + 10).map(async (p) => {
      const { error } = await sb.from('prospects')
        .update({ registro_anp: anp.get(p.cnpj), anp_verificado: true }).eq('id', p.id);
      if (error) throw new Error(`${p.cnpj}: ${error.message}`);
      feitos++;
    }));
  }
  const naLista = prospects.filter((p) => anp.has(p.cnpj)).length;
  console.log(`Prospects: ${prospects.length} · encontrados na ANP: ${naLista} · atualizados agora: ${feitos} · sem registro ANP: ${prospects.length - naLista}`);
}

main().catch((e) => { console.error(`ERRO: ${e.message}`); process.exit(1); });
