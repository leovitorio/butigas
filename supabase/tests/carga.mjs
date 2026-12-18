// Teste de carga do banco do Butigás num Postgres embutido (sem Docker).
// Uso: npm run test:carga
// Enche o banco com volume de operação grande e cronometra as funções que o app mais chama.
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, '..');
const PORTA = 55329 + Math.floor(Math.random() * 500);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'butigas-carga-'));
const N = { revendas: 3000, clientes: 60000, pedidos: 300000, abertos: 300, notificacoes: 1000000 };
const banco = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'postgres', port: PORTA, persistent: false,
  initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });

async function main() {
  await banco.initialise(); await banco.start(); await banco.createDatabase('butigas');
  const su = new pg.Client({ host: 'localhost', port: PORTA, user: 'postgres', password: 'postgres', database: 'butigas' });
  su.on('error', () => {}); await su.connect();
  await su.query(fs.readFileSync(path.join(aqui, 'shim_supabase.sql'), 'utf8'));
  await su.query(fs.readFileSync(path.join(raiz, 'instalar.sql'), 'utf8'));
  await su.query(`update config set valor = 'nao' where chave = 'verificar_celular_cliente'`); // carga mede o pedido, não o SMS
  const t0 = Date.now();
  console.log(`Enchendo o banco: ${N.revendas} depósitos, ${N.clientes} clientes, ${N.pedidos} pedidos, ${N.notificacoes} notificações…`);
  await su.query(`set session_replication_role = replica`); // sem gatilhos durante a carga
  await su.query(`
    -- depósitos espalhados por BH (90%) e Itabira (10%)
    insert into auth.users (id, phone, is_anonymous)
      select md5('rev' || i)::uuid, '5531' || (900000000 + i)::text, false from generate_series(1, ${N.revendas}) i;
    insert into revendas (id, nome, cnpj, registro_anp, telefone_principal, municipio, regiao, lat, lng, raio_km, tipos_botijao)
      select md5('r' || i)::uuid, 'Depósito ' || i, lpad(i::text, 14, '0'), 'ANP' || i, '5531' || (900000000 + i)::text,
             case when i % 10 = 0 then 'Itabira' else 'Belo Horizonte' end, case when i % 10 = 0 then 'Itabira' else 'BH' end,
             case when i % 10 = 0 then -19.62 + random() * 0.08 else -20.05 + random() * 0.27 end,
             case when i % 10 = 0 then -43.25 + random() * 0.08 else -44.10 + random() * 0.25 end,
             10 + floor(random() * 11), array['P13','P45','P8','P5']
        from generate_series(1, ${N.revendas}) i;
    insert into revenda_membros (revenda_id, user_id, telefone, papel, nome)
      select md5('r' || i)::uuid, md5('rev' || i)::uuid, '5531' || (900000000 + i)::text, 'dono', 'Dono ' || i from generate_series(1, ${N.revendas}) i;
    -- clientes (conta anônima + endereço)
    insert into auth.users (id, is_anonymous) select md5('cli' || i)::uuid, true from generate_series(1, ${N.clientes}) i;
    insert into tags (id, codigo, status, user_id, nome_cliente, endereco_completo, logradouro, numero, bairro, municipio, lat, lng, ativada_em, origem)
      select md5('t' || i)::uuid, 'C' || lpad(i::text, 8, '0'), 'ativa', md5('cli' || i)::uuid, 'Cliente ' || i, 'Rua ' || i || ', 10', 'Rua ' || i, '10',
             'Bairro ' || (i % 400), 'Belo Horizonte', -20.05 + random() * 0.27, -44.10 + random() * 0.25, now() - interval '200 days', 'site'
        from generate_series(1, ${N.clientes}) i;
    -- pedidos dos últimos 90 dias, quase todos encerrados
    insert into pedidos (id, tag_id, quantidade, itens, status, revenda_id, valor, tempo_prometido_min, codigo_entrega, criado_em, ofertas_ate,
                         aceito_em, entregue_em, bairro, municipio, lat, lng, raio_km, cancelado_por)
      select md5('p' || i)::uuid, md5('t' || (1 + i % ${N.clientes}))::uuid, 1, '[{"tipo":"P13","quantidade":1}]'::jsonb,
             case when i % 20 = 0 then 'expirado' when i % 25 = 0 then 'cancelado' else 'entregue' end,
             md5('r' || (1 + i % ${N.revendas}))::uuid, 120, 30, null, c, c + interval '3 min',
             c + interval '2 min', c + interval '35 min', 'Bairro ' || (i % 400), 'Belo Horizonte',
             -20.05 + random() * 0.27, -44.10 + random() * 0.25, 10, case when i % 25 = 0 then 'cliente' end
        from generate_series(1, ${N.pedidos}) i, lateral (select now() - (random() * interval '90 days') - interval '1 day' as c) x;
    -- pedidos abertos agora (um por cliente diferente)
    insert into pedidos (id, tag_id, quantidade, itens, status, criado_em, ofertas_ate, bairro, municipio, lat, lng, raio_km)
      select md5('a' || i)::uuid, md5('t' || (${N.clientes} - i))::uuid, 1, '[{"tipo":"P13","quantidade":1}]'::jsonb, 'aguardando_ofertas',
             now() - interval '30 seconds', now() + interval '150 seconds', 'Bairro ' || i, 'Belo Horizonte',
             -20.05 + random() * 0.27, -44.10 + random() * 0.25, 20
        from generate_series(1, ${N.abertos}) i;
    -- 2 ofertas por pedido encerrado
    insert into ofertas (pedido_id, revenda_id, valor, tempo_estimado_min, status, criado_em)
      select md5('p' || i)::uuid, md5('r' || (1 + (i + k) % ${N.revendas}))::uuid, 120, 30, case when k = 0 then 'aceita' else 'recusada' end,
             now() - interval '1 day'
        from generate_series(1, ${N.pedidos}) i, generate_series(0, 1) k;
    -- 3 ofertas esperando a escolha em cada pedido aberto
    insert into ofertas (pedido_id, revenda_id, valor, tempo_estimado_min, status, criado_em)
      select md5('a' || i)::uuid, md5('r' || (1 + (i * 7 + k) % ${N.revendas}))::uuid, 110 + k, 30, 'pendente', now()
        from generate_series(1, 10) i, generate_series(0, 2) k;
    insert into lancamentos (revenda_id, pedido_id, quantidade, valor, criado_em)
      select revenda_id, id, 1, 1.20, entregue_em from pedidos where status = 'entregue';
    insert into notificacoes (user_id, tipo, titulo, corpo, link, criado_em, lida_em)
      select md5('cli' || (1 + i % ${N.clientes}))::uuid, 'entregue', 'Gás entregue', 'Entrega confirmada.', '/t/x',
             now() - (random() * interval '80 days'), case when i % 3 = 0 then null else now() end
        from generate_series(1, ${N.notificacoes}) i;
    insert into auth.users (id, email) values ('99999999-9999-4999-8999-999999999999', 'admin@teste');
    insert into admins (user_id) values ('99999999-9999-4999-8999-999999999999');
  `);
  await su.query(`set session_replication_role = origin`);
  await su.query('vacuum analyze'); // como o autovacuum do Supabase
  if (process.env.PERFIL) { await su.query("alter system set track_functions = 'all'"); await su.query('select pg_reload_conf()'); await new Promise((r) => setTimeout(r, 500)); await su.query('select pg_stat_reset()'); }
  console.log(`Banco cheio em ${Math.round((Date.now() - t0) / 1000)} s.\n`);

  const dono = (await su.query(`select user_id from revenda_membros m join revendas r on r.id = m.revenda_id
                                  where r.regiao = 'BH' order by abs(r.lat + 19.92) + abs(r.lng + 43.94) limit 1`)).rows[0].user_id;
  const cliente = (await su.query(`select user_id from tags where id = md5('t1')::uuid`)).rows[0].user_id;
  const admin = '99999999-9999-4999-8999-999999999999';
  const aberto = (await su.query(`select id from pedidos p where status = 'aguardando_ofertas' and not exists (select 1 from ofertas o where o.pedido_id = p.id) limit 1`)).rows[0].id;

  async function medir(nome, uid, sql, params = [], vezes = 5, role = 'authenticated') {
    const tempos = [];
    for (let i = 0; i < vezes; i++) {
      await su.query('begin');
      if (uid) await su.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: uid, role })]);
      if (role !== 'postgres') await su.query(`set local role ${role}`);
      const t = performance.now();
      try { await su.query(sql, params); } catch (e) { await su.query('rollback'); console.log(`  ✘ ${nome}: ${e.message}`); return; }
      tempos.push(performance.now() - t);
      await su.query('rollback'); // nada fica gravado: cada medida parte do mesmo banco
    }
    tempos.sort((a, b) => a - b);
    const med = tempos[Math.floor(tempos.length / 2)];
    console.log(`  ${med > 200 ? '✘' : med > 50 ? '•' : '✔'} ${nome.padEnd(48)} ${med.toFixed(1).padStart(8)} ms`);
    if (process.env.PERFIL && med > 200) {
      const top = (await su.query(`select funcname, calls, round(self_time::numeric) self_ms from pg_stat_user_functions order by self_time desc limit 6`)).rows;
      console.log('      onde vai o tempo: ' + top.map((x) => `${x.funcname} ${x.self_ms} ms (${x.calls}x)`).join(' · '));
    }
    if (process.env.PERFIL) await su.query('select pg_stat_reset()');
  }

  if (process.env.EXPLICAR) {
    for (const q of process.env.EXPLICAR.split(';;')) console.log((await su.query('explain (analyze, buffers) ' + q)).rows.map((r) => r['QUERY PLAN']).join('\n'));
    await su.end(); await banco.stop().catch(() => {}); process.exit(0);
  }
  console.log('Depósito');
  await medir('pedidos_disponiveis (tela Pedidos)', dono, 'select * from pedidos_disponiveis()');
  await medir('solicitacoes_revenda 7 dias', dono, 'select solicitacoes_revenda(7)');
  await medir('solicitacoes_revenda 30 dias', dono, 'select solicitacoes_revenda(30)');
  await medir('minhas_entregas', dono, 'select * from minhas_entregas()');
  await medir('financeiro_revenda', dono, 'select financeiro_revenda()');
  await medir('desempenho_revenda', dono, 'select desempenho_revenda()');
  await medir('meu_perfil_empresa', dono, 'select meu_perfil_empresa()');
  await medir('enviar_oferta', dono, 'select enviar_oferta($1, 110, 30)', [aberto]);
  // Membros por link: 5 entregadores e 1 atendente por depósito (18 mil links)
  await su.query(`select set_config('butigas.silencio', 'on', false)`);
  await su.query(`
    insert into auth.users (id, email) select md5('lk' || i)::uuid, 'link-' || md5('lk' || i) || '@empresa.butigas.invalid' from generate_series(1, ${N.revendas} * 6) i;
    insert into revenda_membros (revenda_id, user_id, telefone, papel, nome, link_token)
      select md5('r' || (1 + (i - 1) / 6))::uuid, md5('lk' || i)::uuid, null, case when i % 6 = 0 then 'atendente' else 'entregador' end, 'Link ' || i, md5('tok' || i)
        from generate_series(1, ${N.revendas} * 6) i;
    analyze revenda_membros;`);
  await su.query(`select set_config('butigas.silencio', '', false)`);
  const revDono = (await su.query(`select revenda_id from revenda_membros where user_id = $1`, [dono])).rows[0].revenda_id;
  const entLink = (await su.query(`select user_id from revenda_membros where revenda_id = $1 and papel = 'entregador' and link_token is not null limit 1`, [revDono])).rows[0].user_id;
  const tok = (await su.query(`select link_token from revenda_membros where user_id = $1`, [entLink])).rows[0].link_token;
  console.log('Membros por link (18 mil links)');
  await medir('entrar_com_link (abrir o link)', null, 'select entrar_com_link($1)', [tok], 5, 'anon');
  await medir('membros_da_revenda (tela Membros)', dono, 'select * from membros_da_revenda()');
  await medir('contagens_menu (contadores do menu)', dono, 'select contagens_menu()');
  await medir('minhas_entregas (entregador do link)', entLink, 'select * from minhas_entregas()');
  await medir('meu_perfil_empresa (entregador do link)', entLink, 'select meu_perfil_empresa()');
  await medir('criar_link_membro', dono, `select criar_link_membro('Moto nova', 'entregador')`);
  console.log('Cliente');
  await medir('estado_tag', cliente, `select estado_tag('C00000001')`);
  await medir('notificações do sininho (30 últimas)', cliente, 'select * from notificacoes order by criado_em desc limit 30');
  await medir('meus_pedidos (Meus pedidos e Jãozin)', cliente, 'select meus_pedidos(50)');
  const clienteAberto = (await su.query(`select t.user_id from pedidos p join tags t on t.id = p.tag_id where p.id = md5('a1')::uuid`)).rows[0].user_id;
  await medir('ofertas_do_pedido (cliente escolhe)', clienteAberto, `select ofertas_do_pedido(md5('a1')::uuid)`);
  await medir('pedidos lidos direto pela tabela (RLS)', cliente, 'select id, criado_em from pedidos order by criado_em desc limit 50');
  await medir('ofertas lidas direto pela tabela (RLS)', dono, 'select id from ofertas order by criado_em desc limit 50');
  const tagLivre = (await su.query(`select codigo from tags where status = 'ativa' and not exists (select 1 from pedidos p where p.tag_id = tags.id and p.status in ('aguardando_ofertas','oferta_escolhida','em_rota')) limit 1 offset 10`)).rows[0].codigo;
  const dono2 = (await su.query(`select user_id from tags where codigo = $1`, [tagLivre])).rows[0].user_id;
  await medir('criar_pedido (com gatilhos e avisos)', dono2, `select criar_pedido($1, '[{"tipo":"P13","quantidade":1}]'::jsonb)`, [tagLivre]);
  console.log('Servidor');
  await medir('push_destinatarios (pedido novo)', null, 'select * from push_destinatarios($1)', [aberto], 5, 'postgres');
  await medir('_expirar_pedidos (a cada minuto)', null, 'select _expirar_pedidos()', [], 3, 'postgres');
  await medir('_limpar_dados_antigos (1x por dia)', null, 'select _limpar_dados_antigos()', [], 1, 'postgres');
  await medir('_fechar_semana (1x por semana)', null, 'select _fechar_semana()', [], 1, 'postgres');
  console.log('Administração');
  await medir('admin_visao_geral', admin, 'select admin_visao_geral()');
  await medir('admin_revendas', admin, 'select admin_revendas()', [], 3);
  await medir('admin_faturas_em_construcao', admin, 'select * from admin_faturas_em_construcao()', [], 3);
  await su.end(); await banco.stop().catch(() => {});
}
main().catch(async (e) => { console.error(e); try { await banco.stop(); } catch { /* */ } process.exit(1); });
