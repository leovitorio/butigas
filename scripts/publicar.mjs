// Publica o projeto no GitHub: confere segredos, faz o build, o commit e o push.
//   branch main      código-fonte
//   branch gh-pages  site pronto, que o GitHub Pages mostra
//   branch teste     código em teste: o site vai para butigas.com.br/teste/, ligado ao banco de teste
//                    (.env.teste.local). A produção recebe só quando o usuário aprova (npm run publicar:producao).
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
// Domínio próprio (o DNS já aponta para o GitHub Pages). O arquivo CNAME vai sempre junto:
// sem ele, o GitHub tira o domínio e o site sai do ar.
const DOMINIO = 'butigas.com.br';
const comDominio = true;
const SITE = `https://${DOMINIO}`;
const auto = args.includes('--auto');
const branch = (spawnSync('git', ['branch', '--show-current'], { cwd: raiz, encoding: 'utf8' }).stdout || '').trim();
const ehTeste = branch === 'teste';
// No teste, o site fica na pasta teste/ do mesmo GitHub Pages
const PASTA_TESTE = 'teste';
const pastaSite = path.join(raiz, ehTeste ? 'dist-teste' : 'dist-site');
// --site: refaz e publica só o site, mesmo sem mudança no código (ex.: mudou uma chave pública no .env.local)
const soSite = args.includes('--site');
const mensagem = args.filter((a) => !['--auto', '--site'].includes(a)).join(' ').trim();

function terminar(texto, ok = true) {
  if (auto) {
    // O hook mostra a mensagem e nunca atrapalha a conversa.
    if (texto) console.log(JSON.stringify({ systemMessage: texto }));
    process.exit(0);
  }
  (ok ? console.log : console.error)(texto || 'Nada novo para publicar.');
  process.exit(ok ? 0 : 1);
}

function git(...a) { return gitCom({}, ...a); }
function gitCom(extra, ...a) {
  const env = { ...process.env, ...extra };
  if (auto) Object.assign(env, { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' });
  const r = spawnSync('git', ['-c', 'core.safecrlf=false', ...a], {
    cwd: raiz, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 90_000,
  });
  return { ok: r.status === 0, saida: (r.stdout || '').trimEnd(), erro: (r.stderr || r.error?.message || '').trim() };
}

function segredosLocais() {
  const valores = [];
  for (const arq of ['.env', '.env.local', '.env.teste.local', 'scripts/.env']) {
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
  const r = git('push', '-u', 'origin', branch);
  if (r.ok) return;
  if (/rejected|fetch first|non-fast-forward/i.test(r.erro)) {
    terminar('Publicação: o GitHub tem alterações que não estão neste computador. O commit ficou salvo aqui; é preciso juntar as duas versões.', false);
  }
  terminar(`Publicação: o commit ficou salvo aqui, mas o envio falhou. Rode "npm run publicar".\n${r.erro.split('\n').slice(-3).join('\n')}`, false);
}

// No site só podem ir os valores VITE_ (a chave anon é pública por natureza, protegida pelo RLS)
function segredosNoSite() {
  const locais = segredosLocais().filter((s) => !s.nome.startsWith('VITE_'));
  const achados = [];
  for (const arq of fs.readdirSync(pastaSite, { recursive: true })) {
    const caminho = path.join(pastaSite, arq);
    if (!fs.statSync(caminho).isFile()) continue;
    const texto = fs.readFileSync(caminho, 'utf8');
    for (const { nome, valor } of locais) if (texto.includes(valor)) achados.push(`${arq} (${nome})`);
    for (const [n, re] of PADROES.slice(1)) if (re.test(texto)) achados.push(`${arq} (${n})`);
    for (const [, corpo] of texto.matchAll(/eyJ[\w-]{15,}\.([\w-]{15,})\.[\w-]{10,}/g)) {
      if (Buffer.from(corpo, 'base64url').toString().includes('service_role')) achados.push(`${arq} (service_role)`);
    }
  }
  return achados;
}

// Envia o site pronto para a branch gh-pages sem mexer na pasta nem na branch main
function publicarSite(titulo) {
  const falhou = (r) => terminar(`O código foi publicado, mas o site não.\n${r.erro.split('\n').slice(-3).join('\n')}`, false);
  // O GitHub Pages abre o 404.html nos endereços internos (/pedir, /t/CODIGO): é o próprio app.
  // No teste, quem abre esses endereços é o site real, que manda para o teste (src/main.jsx).
  if (ehTeste) {
    // O teste não aparece no Google
    const idx = path.join(pastaSite, 'index.html');
    fs.writeFileSync(idx, fs.readFileSync(idx, 'utf8').replace('<head>', '<head>\n    <meta name="robots" content="noindex, nofollow" />'));
  } else {
    fs.copyFileSync(path.join(pastaSite, 'index.html'), path.join(pastaSite, '404.html'));
  }
  // As páginas que vão em links (mensagens do WhatsApp, convites) ganham uma cópia própria:
  // respondem 200, e o WhatsApp monta a prévia com a logo
  for (const rota of ['empresa', 'empresa/login', 'empresa/cadastro', 'admin', 'admin/login', 'admin/empresa', 'pedir', 'meus-pedidos', 'privacidade', 'termos', 'termos-revendas']) {
    fs.mkdirSync(path.join(pastaSite, rota), { recursive: true });
    fs.copyFileSync(path.join(pastaSite, 'index.html'), path.join(pastaSite, rota, 'index.html'));
  }
  fs.rmSync(path.join(pastaSite, '_redirects'), { force: true });
  if (!ehTeste) {
    fs.writeFileSync(path.join(pastaSite, '.nojekyll'), '');
    // O GitHub Pages lê o domínio próprio deste arquivo
    if (comDominio) fs.writeFileSync(path.join(pastaSite, 'CNAME'), `${DOMINIO}\n`);
  }

  const indice = path.join(raiz, '.git', 'indice-site');
  fs.rmSync(indice, { force: true });
  const env = { GIT_INDEX_FILE: indice, GIT_WORK_TREE: pastaSite, GIT_DIR: path.join(raiz, '.git') };
  let r = gitCom(env, '-C', pastaSite, '-c', 'core.autocrlf=false', 'add', '-A', '-f', '.');
  if (!r.ok) falhou(r);
  const arvore = gitCom(env, 'write-tree');
  if (!arvore.ok) falhou(arvore);

  git('fetch', 'origin', '+refs/heads/gh-pages:refs/remotes/origin/gh-pages');
  const pai = git('rev-parse', '--verify', '-q', 'refs/remotes/origin/gh-pages');
  const arvorePai = pai.ok ? git('rev-parse', `${pai.saida}^{tree}`).saida : null;
  // Junta as duas partes do GitHub Pages: o site real na raiz e o teste na pasta teste/
  const entradas = (t) => (t ? git('ls-tree', t).saida.split('\n').filter(Boolean) : []);
  const ehPastaTeste = (l) => l.split('\t')[1] === PASTA_TESTE;
  const linhas = ehTeste
    ? [...entradas(arvorePai).filter((l) => !ehPastaTeste(l)), `040000 tree ${arvore.saida}\t${PASTA_TESTE}`]
    : [...entradas(arvore.saida).filter((l) => !ehPastaTeste(l)), ...entradas(arvorePai).filter(ehPastaTeste)];
  const mk = spawnSync('git', ['mktree'], { cwd: raiz, input: linhas.join('\n') + '\n', encoding: 'utf8' });
  if (mk.status !== 0) falhou({ erro: mk.stderr || 'mktree' });
  const arvoreFinal = mk.stdout.trim();
  if (arvorePai === arvoreFinal) return;
  const commit = git('commit-tree', arvoreFinal, ...(pai.ok ? ['-p', pai.saida] : []), '-m', `Site: ${titulo}`);
  if (!commit.ok) falhou(commit);
  r = git('push', 'origin', `${commit.saida}:refs/heads/gh-pages`);
  if (!r.ok) falhou(r);
}

if (!['main', 'teste'].includes(branch)) terminar(`Publicação: a pasta está na branch "${branch}", nada foi enviado (só main ou teste).`, false);

const add = git('add', '-A');
if (!add.ok) terminar(`Publicação: não consegui preparar os arquivos.\n${add.erro}`, false);

const lista = (...f) => git('diff', '--cached', '--name-only', '-z', ...f).saida.split('\0').filter(Boolean);
const mudados = lista();

if (!mudados.length && !soSite) {
  // Sem mudança nova, mas pode haver commit que não subiu da última vez.
  const pendente = git('rev-list', '--count', `origin/${branch}..${branch}`);
  if (pendente.ok && pendente.saida === '0') terminar('');
  enviar();
  terminar('Publicado no GitHub (havia um envio pendente).');
}

const achados = procurarSegredos(lista('--diff-filter=d'));
if (achados.length) {
  git('reset');
  terminar(`Publicação BLOQUEADA: há senha ou chave nestes arquivos, nada foi enviado:\n- ${achados.join('\n- ')}`, false);
}

const siteBuild = ehTeste ? `${SITE}/${PASTA_TESTE}` : SITE;
const build = spawnSync(process.execPath, [path.join(raiz, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'error', '--outDir', pastaSite, '--emptyOutDir',
  ...(ehTeste ? ['--mode', 'teste'] : [])], {
  cwd: raiz, env: { ...process.env, BASE_SITE: `${new URL(siteBuild).pathname.replace(/\/$/, '')}/`, VITE_SITE_URL: siteBuild }, encoding: 'utf8', timeout: 120_000,
});
if (build.status !== 0) {
  git('reset');
  terminar(`Publicação: o build falhou, nada foi enviado.\n${(build.stderr || build.stdout || '').trim().slice(0, 600)}`, false);
}

const noSite = segredosNoSite();
if (noSite.length) {
  git('reset');
  terminar(`Publicação BLOQUEADA: segredo dentro do site pronto, nada foi enviado:\n- ${noSite.join('\n- ')}`, false);
}

if (!mudados.length) { // --site sem mudança no código
  // Commits que ainda não subiram (ex.: o merge do teste na main) vão junto
  const pendente = git('rev-list', '--count', `origin/${branch}..${branch}`);
  if (!pendente.ok || pendente.saida !== '0') enviar();
  publicarSite(mensagem || 'Configuração do site');
  terminar('Site publicado de novo (sem mudança no código).');
}

const nomes = [...new Set(mudados.map((a) => path.basename(a)))];
const titulo = mensagem || `Atualiza ${nomes.slice(0, 3).join(', ')}${nomes.length > 3 ? ` e mais ${nomes.length - 3}` : ''}`;
const commit = git('commit', '-m', titulo, ...(auto ? ['-m', 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>'] : []));
if (!commit.ok) terminar(`Publicação: o commit falhou.\n${commit.erro || commit.saida}`, false);

enviar();
publicarSite(titulo);
terminar(ehTeste ? `Publicado no TESTE (butigas.com.br/teste/): ${titulo}` : `Publicado no GitHub: ${titulo}`);
