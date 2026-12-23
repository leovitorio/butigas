// Gera o instalar.sql e aplica no banco do Supabase, sem copiar e colar.
// Uso: npm run sql:aplicar (precisa de SUPABASE_DB_URL e SUPABASE_DB_PASSWORD no .env.local)
//      npm run sql:aplicar:teste (o mesmo, no projeto de teste, com o .env.teste.local)
// Tudo numa transação só: se algo falhar, nada muda. Nunca roda o limparsql.sql.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const parar = (msg) => { console.error(`\n✘ ${msg}`); process.exit(1); };

const teste = process.argv.includes('--teste');
const arquivoEnv = teste ? '.env.teste.local' : '.env.local';
const env = path.join(aqui, '..', arquivoEnv);
if (teste && !fs.existsSync(env)) parar('Falta o .env.teste.local (configuração do projeto de teste).');
if (fs.existsSync(env)) process.loadEnvFile(env);
const { SUPABASE_DB_URL: endereco, SUPABASE_DB_PASSWORD: senha, VITE_SUPABASE_URL: site } = process.env;
if (!endereco || !senha) parar(`Faltam SUPABASE_DB_URL e SUPABASE_DB_PASSWORD no ${arquivoEnv}. Veja o passo a passo no README (1.1 Banco).`);

// O endereço vem do painel com [YOUR-PASSWORD] no lugar da senha, que fica na outra linha
const m = endereco.trim().match(/^postgres(?:ql)?:\/\/([^:@/]+)(?::.*)?@([^:@/]+)(?::(\d+))?\/([^?]+)/);
if (!m) parar('SUPABASE_DB_URL inválida. Copie de novo em Connect > Session pooler.');
const [, user, host, porta, database] = m;

// Não deixa aplicar no projeto errado
const projeto = site?.match(/^https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
const local = ['localhost', '127.0.0.1'].includes(host);
if (!local && (!projeto || !`${user}.${host}.`.includes(`.${projeto}.`))) {
  parar('SUPABASE_DB_URL não é do mesmo projeto de VITE_SUPABASE_URL. Nada foi alterado.');
}

await import('./gerar-instalar.mjs');
const sql = fs.readFileSync(path.join(aqui, 'instalar.sql'), 'utf8');

const banco = new pg.Client({
  host, port: Number(porta || 5432), user: decodeURIComponent(user), password: senha, database,
  ssl: local ? false : { rejectUnauthorized: false }, // conexão criptografada; o Supabase usa certificado próprio
  connectionTimeoutMillis: 15000,
});
banco.on('error', () => {});
try {
  await banco.connect();
} catch (e) {
  if (e.code === '28P01') parar(`Senha do banco incorreta. Confira SUPABASE_DB_PASSWORD no ${arquivoEnv}.`);
  parar(`Não consegui conectar ao banco: ${e.message}${/ENOTFOUND|ETIMEDOUT|ENETUNREACH|timeout/i.test(`${e.code} ${e.message}`) ? '\n  Use o endereço "Session pooler": a conexão direta não funciona em toda internet.' : ''}`);
}
console.log(teste ? 'Aplicando no Supabase de TESTE…' : 'Aplicando no Supabase…');
let erro;
try {
  await banco.query('begin');
  await banco.query(`set local statement_timeout = '5min'`);
  await banco.query(sql);
  await banco.query(`notify pgrst, 'reload schema'`); // a API enxerga as funções novas na hora
  await banco.query('commit');
} catch (e) {
  erro = e;
  await banco.query('rollback').catch(() => {});
}
await banco.end().catch(() => {});
if (erro) parar(`O banco recusou a atualização, e nada foi alterado: ${erro.message}`);
console.log('✔ Banco atualizado.');
