// Publica o projeto no GitHub: confere segredos, testa o build, faz o commit e o push.
//   npm run publicar                     mensagem automática
//   npm run publicar -- "minha mensagem"
//   node scripts/publicar.mjs --auto     usado pelo hook do Claude Code (nunca abre janela de login)
// Nunca usa --force: se o GitHub tiver algo que não está aqui, para e avisa.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const auto = args.includes('--auto');
const mensagem = args.filter((a) => a !== '--auto').join(' ').trim();

function terminar(texto, ok = true) {
  if (auto) {
    // O hook mostra a mensagem e nunca atrapalha a conversa.
    if (texto) console.log(JSON.stringify({ systemMessage: texto }));
    process.exit(0);
  }
  (ok ? console.log : console.error)(texto || 'Nada novo para publicar.');
  process.exit(ok ? 0 : 1);
}

function git(...a) {
  const env = { ...process.env };
  if (auto) Object.assign(env, { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' });
  const r = spawnSync('git', ['-c', 'core.safecrlf=false', ...a], {
    cwd: raiz, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 90_000,
  });
  return { ok: r.status === 0, saida: (r.stdout || '').trimEnd(), erro: (r.stderr || r.error?.message || '').trim() };
}

function segredosLocais() {
  const valores = [];
  for (const arq of ['.env', '.env.local', 'scripts/.env']) {
    const caminho = path.join(raiz, arq);
    if (!fs.existsSync(caminho)) continue;
    for (const linha of fs.readFileSync(caminho, 'utf8').split(/\r?\n/)) {
      const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (!m || m[1] === 'VITE_SITE_URL') continue;
      const valor = m[2].replace(/^(['"])(.*)\1$/, '$2');
      if (valor.length >= 6) valores.push({ nome: m[1], valor });
    }
  }
  return valores;
}

const PADROES = [
  ['chave JWT', /eyJ[\w-]{15,}\.[\w-]{15,}\.[\w-]{10,}/],
  ['chave secreta do Supabase', /sb_secret_[\w-]{10,}/],
  ['chave privada', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['token do GitHub', /\b(ghp_|github_pat_)\w{20,}/],
];

function procurarSegredos(arquivos) {
  const locais = segredosLocais();
  const achados = [];
  for (const arq of arquivos) {
    const nome = path.basename(arq);
    if (/^\.env/.test(nome) && nome !== '.env.example') { achados.push(`${arq} (arquivo de senhas)`); continue; }
    const texto = fs.readFileSync(path.join(raiz, arq), 'utf8');
    // Mostra só o nome do segredo, nunca o valor.
    for (const { nome: n, valor } of locais) if (texto.includes(valor)) achados.push(`${arq} (${n})`);
    for (const [n, re] of PADROES) if (re.test(texto)) achados.push(`${arq} (${n})`);
  }
  return achados;
}

function enviar() {
  const r = git('push', '-u', 'origin', 'main');
  if (r.ok) return;
  if (/rejected|fetch first|non-fast-forward/i.test(r.erro)) {
    terminar('Publicação: o GitHub tem alterações que não estão neste computador. O commit ficou salvo aqui; é preciso juntar as duas versões.', false);
  }
  terminar(`Publicação: o commit ficou salvo aqui, mas o envio falhou. Rode "npm run publicar".\n${r.erro.split('\n').slice(-3).join('\n')}`, false);
}

if (git('branch', '--show-current').saida !== 'main') terminar('Publicação: a pasta não está na branch main, nada foi enviado.', false);

const add = git('add', '-A');
if (!add.ok) terminar(`Publicação: não consegui preparar os arquivos.\n${add.erro}`, false);

const lista = (...f) => git('diff', '--cached', '--name-only', '-z', ...f).saida.split('\0').filter(Boolean);
const mudados = lista();

if (!mudados.length) {
  // Sem mudança nova, mas pode haver commit que não subiu da última vez.
  const pendente = git('rev-list', '--count', 'origin/main..main');
  if (pendente.ok && pendente.saida === '0') terminar('');
  enviar();
  terminar('Publicado no GitHub (havia um envio pendente).');
}

const achados = procurarSegredos(lista('--diff-filter=d'));
if (achados.length) {
  git('reset');
  terminar(`Publicação BLOQUEADA: há senha ou chave nestes arquivos, nada foi enviado:\n- ${achados.join('\n- ')}`, false);
}

const build = spawnSync(process.execPath, [path.join(raiz, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'error'], {
  cwd: raiz, encoding: 'utf8', timeout: 120_000,
});
if (build.status !== 0) {
  git('reset');
  terminar(`Publicação: o build falhou, nada foi enviado.\n${(build.stderr || build.stdout || '').trim().slice(0, 600)}`, false);
}

const nomes = [...new Set(mudados.map((a) => path.basename(a)))];
const titulo = mensagem || `Atualiza ${nomes.slice(0, 3).join(', ')}${nomes.length > 3 ? ` e mais ${nomes.length - 3}` : ''}`;
const commit = git('commit', '-m', titulo, ...(auto ? ['-m', 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>'] : []));
if (!commit.ok) terminar(`Publicação: o commit falhou.\n${commit.erro || commit.saida}`, false);

enviar();
terminar(`Publicado no GitHub: ${titulo}`);
