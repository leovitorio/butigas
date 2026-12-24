import fs from 'fs'; import pg from 'pg';
const env = Object.fromEntries(fs.readFileSync('.env.local','utf8').split(/\r?\n/).filter(l=>l.includes('=')&&!l.startsWith('#')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i).trim(), l.slice(i+1).trim().replace(/^["']|["']$/g,'')];}));
const u = new URL(env.SUPABASE_DB_URL);
const c = new pg.Client({ user: decodeURIComponent(u.username), host: u.hostname, port: Number(u.port||5432), database: u.pathname.slice(1)||'postgres', password: env.SUPABASE_DB_PASSWORD, ssl: { rejectUnauthorized: false } });
await c.connect();
for (const q of fs.readFileSync(process.argv[2],'utf8').split(';;').map(s=>s.trim()).filter(Boolean)) {
  try { const r = await c.query(q); console.log('---', q.slice(0,70).replace(/\s+/g,' ')); console.table(r.rows); } catch (e) { console.log('ERRO', q.slice(0,60), e.message); }
}
await c.end();
