// Passa o que está no teste para a produção (butigas.com.br), depois que o usuário aprovou.
//   npm run publicar:producao
// 1) publica o que falta no teste; 2) junta a branch teste na main (sem --force, sem merge torto);
// 3) publica a main (código + site real); 4) volta para a branch teste.
// O banco e as Edge Functions de produção são atualizados à parte (npm run sql:aplicar e deploy com o ref de produção).
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (...a) => {
  const r = spawnSync('git', a, { cwd: raiz, encoding: 'utf8' });
  return { ok: r.status === 0, saida: (r.stdout || '').trim(), erro: (r.stderr || '').trim() };
};
const parar = (msg) => { console.error(`\n✘ ${msg}`); process.exit(1); };
const publicar = (...a) => spawnSync(process.execPath, [path.join(raiz, 'scripts', 'publicar.mjs'), ...a], { cwd: raiz, stdio: 'inherit' }).status === 0;

if (git('branch', '--show-current').saida !== 'teste') parar('Rode a partir da branch teste.');
if (!publicar()) parar('A publicação no teste falhou; a produção não foi mexida.');
if (git('status', '--porcelain').saida) parar('Há arquivos sem publicar no teste; a produção não foi mexida.');

let r = git('checkout', 'main');
if (!r.ok) parar(`Não consegui ir para a main: ${r.erro}`);
r = git('merge', '--ff-only', 'teste');
if (!r.ok) {
  git('checkout', 'teste');
  parar('A main tem mudanças que não estão no teste. Nada foi publicado na produção; é preciso juntar as duas versões.');
}
// --site: na main o código chega pelo merge (sem mudança nova), mas o site real precisa ser montado de novo
const ok = publicar('--site');
git('checkout', 'teste');
if (!ok) parar('A publicação na produção falhou. Você está de volta na branch teste.');
console.log('\n✔ Produção atualizada com o que estava no teste. Você está de volta na branch teste.');
