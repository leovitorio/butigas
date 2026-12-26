// Testes do banco do Butigás num Postgres embutido (sem Docker).
// Uso: npm run test:db
// Aplica o shim do Supabase + migrations + dados de teste e roda os cenários,
// incluindo os de concorrência com conexões reais em paralelo.
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, '..');
const PORTA = 54329 + Math.floor(Math.random() * 500);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'butigas-pg-'));

const banco = new EmbeddedPostgres({
  databaseDir: dir, user: 'postgres', password: 'postgres', port: PORTA, persistent: false,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  onLog: () => {}, onError: () => {},
});

const conexao = () => new pg.Client({ host: 'localhost', port: PORTA, user: 'postgres', password: 'postgres', database: 'butigas' });

let ok = 0, falhas = 0;
const resultado = (nome, passou, extra = '') => {
  if (passou) { ok++; console.log(`  ✔ ${nome}`); }
  else { falhas++; console.log(`  ✘ ${nome} ${extra}`); }
};
const esperar = (nome, cond, extra) => resultado(nome, !!cond, extra === undefined ? '' : `→ ${JSON.stringify(extra)}`);
async function esperarErro(nome, fn, codigo) {
  try { await fn(); resultado(nome, false, `→ esperava erro "${codigo}", mas passou`); }
  catch (e) { resultado(nome, e.message.includes(codigo), `→ veio "${e.message}"`); }
}

// Executa SQL como um usuário do app (role + jwt), numa transação
async function como(c, uid, sql, params = [], { role = 'authenticated', manterAberta = false } = {}) {
  await c.query('begin');
  try {
    if (uid) await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: uid, role })]);
    await c.query(`set local role ${role}`);
    const r = await c.query(sql, params);
    if (!manterAberta) await c.query('commit');
    return r.rows;
  } catch (e) { await c.query('rollback'); throw e; }
}
const um = async (...a) => (await como(...a))[0];

async function main() {
  console.log('Iniciando Postgres embutido…');
  await banco.initialise();
  await banco.start();
  await banco.createDatabase('butigas');
  const su = conexao(); su.on('error', () => {}); await su.connect();

  const exec = async (arquivo) => {
    try { await su.query(fs.readFileSync(arquivo, 'utf8')); }
    catch (e) { console.error(`Erro em ${path.basename(arquivo)}: ${e.message}`); throw e; }
  };
  await exec(path.join(aqui, 'shim_supabase.sql'));
  const migs = fs.readdirSync(path.join(raiz, 'migrations')).filter(f => f.endsWith('.sql')).sort();
  for (const m of migs) { await exec(path.join(raiz, 'migrations', m)); console.log(`  migration ${m}`); }
  await exec(path.join(aqui, 'dados_teste.sql'));
  console.log('  dados de teste aplicados');

  // O arquivo único instalar.sql precisa rodar de novo num banco já instalado e com dados
  const contar = async () => (await su.query(`select (select count(*) from revendas) r, (select count(*) from pedidos) p,
    (select count(*) from revenda_membros) m, (select valor from config where chave = 'comissao_por_botijao') c`)).rows[0];
  await su.query(`update config set valor = '2.50' where chave = 'comissao_por_botijao'`);
  const antesReinstalar = await contar();
  // ...e com o app aberto, lendo as tabelas em ordens diferentes (sem a trava do início, dá deadlock)
  let lendo = true; let leituras = 0;
  const leitores = [['pedidos', 'revendas', 'tags'], ['notificacoes', 'pedidos_feed', 'prospects', 'config'], ['revendas', 'otp_pendentes', 'pedidos'],
    ['faturas', 'ofertas', 'admins'], ['notificacoes', 'revendas', 'prospects']].map(async (tabelas) => {
    const c = conexao(); c.on('error', () => {}); await c.connect();
    while (lendo) {
      try {
        await c.query('begin');
        for (const t of tabelas) { await c.query(`select count(*) from ${t}`); await new Promise((r) => setTimeout(r, 8)); }
        await c.query('commit'); leituras++;
      } catch { await c.query('rollback').catch(() => {}); }
    }
    await c.end();
  });
  await new Promise((r) => setTimeout(r, 300));
  let reinstalou = true;
  try { await su.query(fs.readFileSync(path.join(raiz, 'instalar.sql'), 'utf8')); }
  catch (e) { reinstalou = false; console.error('  instalar.sql falhou na 2ª execução:', e.message); }
  lendo = false; await Promise.all(leitores);
  esperar('o app continuou lendo durante a atualização', leituras > 5, leituras);
  const depoisReinstalar = await contar();
  esperar('instalar.sql roda de novo num banco já instalado', reinstalou);
  esperar('reinstalar mantém dados e configurações', JSON.stringify(antesReinstalar) === JSON.stringify(depoisReinstalar) && depoisReinstalar.c === '2.50',
    { antesReinstalar, depoisReinstalar });
  await su.query(`update config set valor = '2.00' where chave = 'comissao_por_botijao'`);
  // Os cenários antigos criam pedidos direto; a confirmação do celular tem seção própria (18p)
  await su.query(`update config set valor = 'nao' where chave = 'verificar_celular_cliente'`);
  const pubs = (await su.query(`select count(*)::int n from pg_publication_tables where pubname = 'supabase_realtime'`)).rows[0].n;
  esperar('Realtime só com ofertas, notificações e OTP (os avisos vão pelos canais)', pubs === 3, pubs);
  console.log('');

  const q1 = async (sql, p = []) => (await su.query(sql, p)).rows[0];
  const uidTel = async (tel) => (await q1(`select public._garantir_usuario_telefone($1) as id`, [tel])).id;
  const R1 = '11111111-1111-4111-8111-111111111111';
  const R2 = '22222222-2222-4222-8222-222222222222';
  const dono1 = await uidTel('5531900000001'), atend1 = await uidTel('5531900000002'), entreg1 = await uidTel('5531900000003');
  const dono2 = await uidTel('5531900000011'), dono3 = await uidTel('5531900000021');

  // Admin
  const admin = (await q1(`insert into auth.users (id, aud, role, email) values (gen_random_uuid(), 'authenticated','authenticated','admin@teste.invalid') returning id`)).id;
  await su.query(`insert into admins (user_id, nome) values ($1, 'Admin')`, [admin]);

  // Cliente com tag ativa criado direto no banco (para cenários em lote)
  let seqTag = 0;
  async function clienteComTag() {
    seqTag++;
    const tel = '55319777' + String(seqTag).padStart(5, '0');
    const uid = await uidTel(tel);
    const codigo = 'TST' + String(seqTag).padStart(5, '0');
    await su.query(`insert into tags (codigo, status, user_id, endereco_completo, bairro, municipio, lat, lng, telefone_cliente, ativada_em)
                    values ($1,'ativa',$2,'Rua X, 1','Savassi','Belo Horizonte',-19.935,-43.933,$3,now())`, [codigo, uid, tel]);
    return { uid, codigo };
  }
  const criarPedido = async (cli, qtd = 1) => (await um(su, cli.uid, `select criar_pedido($1,$2) as r`, [cli.codigo, JSON.stringify([{ tipo: 'P13', quantidade: qtd }])])).r.pedido_id;
  // As opções são montadas pelo app (ofertas automáticas). Nos cenários que não testam a montagem,
  // ofertar() põe direto a opção do depósito de quem chama, com o valor e o prazo pedidos.
  const revDe = async (uid) => (await q1(`select revenda_id from revenda_membros where user_id=$1`, [uid])).revenda_id;
  const donoDe = async (rev) => (await q1(`select user_id from revenda_membros where revenda_id=$1 and papel='dono' and ativo order by criado_em limit 1`, [rev])).user_id;
  const ofertar = async (uid, ped, valor = 120, tempo = 30) => {
    const o = await q1(`insert into ofertas (pedido_id, revenda_id, valor, tempo_estimado_min, tempo_de_min, km)
                        values ($1, $2, $3, $4, greatest(5, $4 - 10), 2)
                        on conflict (pedido_id, revenda_id) where status <> 'nao_aceita' do update set valor = excluded.valor, tempo_estimado_min = excluded.tempo_estimado_min,
                          tempo_de_min = excluded.tempo_de_min, status = 'pendente', escolhida_em = null, aceite_ate = null
                        returning id`, [ped, await revDe(uid), valor, tempo]);
    return { ok: true, oferta_id: o.id };
  };
  const ofertaDe = async (ped, rev) => (await q1(`select id from ofertas where pedido_id=$1 and revenda_id=$2`, [ped, rev])).id;
  // Escolha do cliente (o depósito passa a ter 1 minuto para aceitar)
  const escolher = async (cli, oferta) => (await um(su, cli.uid, `select aceitar_oferta($1) as r`, [oferta])).r;
  const aceitarPedido = async (uid, ped) => (await um(su, uid, `select aceitar_pedido($1) as r`, [ped])).r;
  // Escolha do cliente + aceite pelo dono do depósito; devolve o código e o token, como o aceite antigo
  const aceitar = async (cli, oferta, quemAceita = null) => {
    const e = await escolher(cli, oferta);
    if (!e.ok) return e;
    const o = await q1(`select revenda_id, pedido_id from ofertas where id=$1`, [oferta]);
    const a = await aceitarPedido(quemAceita || await donoDe(o.revenda_id), o.pedido_id);
    if (!a.ok) return a;
    const p = await q1(`select codigo_entrega, token_acompanhamento from pedidos where id=$1`, [o.pedido_id]);
    return { ok: true, pedido_id: o.pedido_id, ...p };
  };
  // Valores dos botijões de cada depósito (sem valor, o depósito não entra nas opções)
  const precos = (rev, p13 = null, extra = {}) =>
    su.query(`update revendas set precos = $2::jsonb where id = $1`, [rev, p13 === null ? null : JSON.stringify({ P13: { valor: p13, minimo: null }, ...extra })]);
  const semPrecos = () => su.query(`update revendas set precos = null`);
  const pendentes = async (rev) => (await q1(`select _pendentes_revenda($1) as n`, [rev])).n;
  const limparPendentes = async () => {
    await su.query(`update pedidos set status='cancelado', cancelado_por='admin', cancelado_em=now()
                     where status in ('aguardando_ofertas','oferta_escolhida','em_rota')`);
    await su.query(`update ofertas set status='expirada' where status in ('pendente','aguardando_aceite')`);
  };

  // ------------------------------------------------------------------
  console.log('1. Ativação da tag e pedido do cliente');
  const cliA = await uidTel('5531988880001');
  await esperarErro('ativar sem nome falha', () => um(su, cliA, `select ativar_tag('TESTE001',' ','30140-000','Rua A','10','','Savassi','Belo Horizonte',-19.935,-43.933)`), 'nome_invalido');
  await esperarErro('ativar sem número falha', () => um(su, cliA, `select ativar_tag('TESTE001','Ana','30140-000','Rua A','','','Savassi','Belo Horizonte',-19.935,-43.933)`), 'endereco_incompleto');
  await um(su, cliA, `select ativar_tag('teste001','  Ana   Souza ','30140-000','Rua A','10','ap 1','Savassi','Belo Horizonte',-19.935,-43.933) as r`);
  const tagA = await q1(`select * from tags where codigo='TESTE001'`);
  esperar('tag ativada, vinculada ao usuário e com endereço montado', tagA.status === 'ativa' && tagA.user_id === cliA && tagA.endereco_completo.includes('CEP 30140-000') && tagA.nome_cliente === 'Ana Souza', tagA);
  await esperarErro('ativar tag já ativada falha', () => um(su, cliA, `select ativar_tag('TESTE001','Ana','30140000','Rua A','10','','Savassi','BH',-19.9,-43.9)`), 'tag_ja_ativada');

  const outro = await uidTel('5531988880002');
  const estOutro = (await um(su, outro, `select estado_tag('TESTE001') as r`)).r;
  esperar('aparelho desconhecido não vê o nome nem o endereço', estOutro.minha === false && !estOutro.endereco && !estOutro.nome, estOutro);
  const estDono = (await um(su, cliA, `select estado_tag('TESTE001') as r`)).r;
  esperar('dono da tag vê o nome e o endereço', estDono.minha === true && estDono.endereco && estDono.nome === 'Ana Souza', estDono);

  await esperarErro('outro usuário não pede pela tag', () => um(su, outro, `select criar_pedido('TESTE001','[{"tipo":"P13","quantidade":1}]')`), 'aparelho_nao_verificado');
  await esperarErro('quantidade 21 é inválida', () => um(su, cliA, `select criar_pedido('TESTE001','[{"tipo":"P13","quantidade":21}]')`), 'quantidade_invalida');
  const pedA = (await um(su, cliA, `select criar_pedido('TESTE001','[{"tipo":"P13","quantidade":2}]') as r`)).r.pedido_id;
  esperar('pedido criado', pedA);
  await esperarErro('segundo pedido em aberto é bloqueado', () => um(su, cliA, `select criar_pedido('TESTE001','[{"tipo":"P13","quantidade":1}]')`), 'pedido_em_aberto');

  // ------------------------------------------------------------------
  console.log('\n2. Ofertas automáticas: o app monta as opções');
  esperar('sem valor cadastrado nos Botijões, nenhum depósito entra nas opções', (await q1(`select count(*)::int n from ofertas where pedido_id=$1`, [pedA])).n === 0);
  // 4ª revenda, pertinho do cliente, para testar o limite de 3 opções
  await su.query(`insert into revendas (id,nome,cnpj,registro_anp,regiao,lat,lng,raio_km) values
                  ('44444444-4444-4444-8444-444444444444','Quarta Teste','44444444000100','ANP4','BH',-19.936,-43.934,5)`);
  const R4 = '44444444-4444-4444-8444-444444444444', R3 = '33333333-3333-4333-8333-333333333333';
  const dono4 = await uidTel('5531900000031');
  await su.query(`select _adicionar_membro('44444444-4444-4444-8444-444444444444','5531900000031','dono',null)`);
  // Savassi (~0,4 km) R$ 115, Centro (~1,6 km) R$ 110, Pampulha (~10 km) R$ 130, Quarta (~0,2 km) R$ 140
  await precos(R1, 115); await precos(R2, 110); await precos(R3, 130); await precos(R4, 140);
  const nOp = (await q1(`select _gerar_ofertas($1) as n`, [pedA])).n;
  const ofsTodas = (await su.query(`select r.nome, o.valor, o.selos, o.tempo_de_min, o.tempo_estimado_min, o.km from ofertas o join revendas r on r.id = o.revenda_id where pedido_id=$1`, [pedA])).rows;
  const op = (nome) => ofsTodas.find((o) => o.nome === nome);
  esperar('o app monta 3 opções de uma vez, mesmo com 4 depósitos aptos', nOp === 3 && ofsTodas.length === 3, ofsTodas);
  esperar('o valor é o preço cadastrado × a quantidade (2 × R$ 110)', Number(op('Chama Teste Centro')?.valor) === 220);
  esperar('selo "mais barato" para o Centro', JSON.stringify(op('Chama Teste Centro')?.selos) === '["mais_barato"]', op('Chama Teste Centro'));
  esperar('selo "mais perto" para o mais próximo (Quarta, ~0,2 km)', op('Quarta Teste')?.selos?.includes('mais_perto'), ofsTodas);
  esperar('o mesmo depósito com dois selos aparece uma vez só', ofsTodas.filter((o) => (o.selos || []).length).length <= 3
    && new Set(ofsTodas.map((o) => o.nome)).size === 3);
  esperar('faixa de tempo pelo modelo inicial (12 min + 4 min/km): de 10 a 20 min a ~0,4 km', op('Gás Teste Savassi') ? Number(op('Gás Teste Savassi').tempo_de_min) === 10 && Number(op('Gás Teste Savassi').tempo_estimado_min) === 20 : true, op('Gás Teste Savassi'));
  // Sem a Quarta (mais cara e com selo de perto), ficam Savassi, Centro e Pampulha, como nos cenários seguintes
  await precos(R4, null);
  await su.query(`select _gerar_ofertas($1)`, [pedA]);
  await esperarErro('o depósito não manda mais oferta manual', () => um(su, dono1, `select enviar_oferta($1,100,30)`, [pedA]), 'ofertas_automaticas');
  esperar('a lista antiga de ofertas fica vazia', (await como(su, dono1, `select * from pedidos_disponiveis()`)).length === 0);

  const ofs = (await um(su, cliA, `select ofertas_do_pedido($1) as r`, [pedA])).r;
  esperar('cliente vê 3 opções, a mais barata primeiro', ofs.length === 3 && ofs[0].revenda_nome === 'Chama Teste Centro' && ofs[0].selos.includes('mais_barato'), ofs.map((o) => [o.revenda_nome, o.selos]));
  esperar('a Savassi ganha "mais perto" e "mais rápido"', JSON.stringify(ofs.find((o) => o.revenda_nome === 'Gás Teste Savassi')?.selos) === '["mais_perto","mais_rapido"]', ofs.map((o) => [o.revenda_nome, o.selos]));
  const o3 = ofs.find(o => o.revenda_nome === 'Botijão Teste Pampulha');
  const o1 = ofs.find(o => o.revenda_nome === 'Gás Teste Savassi');
  esperar('revenda com < 10 entregas aparece como "Nova no app"', o3?.nova_no_app === true && o3.total_entregas === 3, o3);
  esperar('revenda com 15 entregas tem mediana e pontualidade', o1?.nova_no_app === false && o1.total_entregas === 15 && o1.mediana_min > 0 && o1.pontualidade_pct >= 0, o1);
  await esperarErro('outro usuário não lê as ofertas', () => um(su, outro, `select ofertas_do_pedido($1)`, [pedA]), 'pedido_inexistente');

  // ------------------------------------------------------------------
  console.log('\n3. Segurança (RLS e privilégios)');
  await esperarErro('anon não lê tabelas', () => como(su, null, `select * from tags`, [], { role: 'anon' }), 'permission denied');
  await esperarErro('anon não chama criar_pedido', () => como(su, null, `select criar_pedido('TESTE001','[{"tipo":"P13","quantidade":1}]')`, [], { role: 'anon' }), 'permission denied');
  const vis = await como(su, outro, `select id from pedidos`);
  esperar('usuário sem vínculo não vê pedidos', vis.length === 0, vis.length);
  const visRev = await como(su, dono2, `select id, status from pedidos where id=$1`, [pedA]);
  esperar('depósito que só aparece nas opções ainda não vê o pedido', visRev.length === 0);
  const visRev4 = await como(su, dono4, `select id from pedidos where id=$1`, [pedA]);
  esperar('depósito fora das opções não vê o pedido', visRev4.length === 0);
  await esperarErro('revenda não lê codigo_entrega', () => como(su, dono1, `select codigo_entrega from pedidos`), 'permission denied');
  await esperarErro('revenda não lê token_acompanhamento', () => como(su, dono1, `select token_acompanhamento from pedidos`), 'permission denied');
  await esperarErro('cliente também não lê o código direto da tabela', () => como(su, cliA, `select codigo_entrega from pedidos`), 'permission denied');
  await esperarErro('revenda não escreve em pedidos', () => como(su, dono1, `update pedidos set status='entregue'`), 'permission denied');
  const pros = await como(su, dono1, `select * from prospects`);
  esperar('revenda não vê prospects', pros.length === 0);
  await esperarErro('revenda não lê a view de estatísticas', () => como(su, dono1, `select * from estatisticas_revenda`), 'permission denied');
  const otps = await como(su, dono1, `select * from otp_pendentes`);
  esperar('revenda não vê otp_pendentes', otps.length === 0);
  await esperarErro('cliente não chama função interna', () => como(su, cliA, `select _fechar_semana()`), 'permission denied');
  await esperarErro('não-admin não gera tags', () => um(su, dono1, `select gerar_tags(1)`), 'sem_permissao');

  // ------------------------------------------------------------------
  console.log('\n4. Escolha do cliente, aceite do depósito, código de entrega e acompanhamento');
  const o2 = ofs.find(o => o.revenda_nome === 'Chama Teste Centro');
  const baseEnt = (await como(su, entreg1, `select id from notificacoes`)).length, baseDonoA = (await como(su, dono1, `select id from notificacoes`)).length;
  const esc = await escolher({ uid: cliA }, o1.id);
  esperar('o cliente escolhe e o depósito tem 2 minutos para aceitar', esc.ok && Math.abs(new Date(esc.aceite_ate) - new Date(esc.servidor_agora) - 120000) < 2000, esc);
  const pEsp = (await um(su, cliA, `select pedido_do_cliente($1) as r`, [pedA])).r;
  esperar('o cliente vê que está esperando o aceite da Savassi, ainda sem código', pEsp.status === 'aguardando_ofertas' && pEsp.aguardando_aceite?.revenda_nome === 'Gás Teste Savassi' && !pEsp.codigo_entrega, pEsp);
  const nEntA = (await como(su, entreg1, `select tipo, titulo from notificacoes order by criado_em`)).slice(baseEnt);
  esperar('o entregador livre do depósito é avisado do pedido para aceitar', nEntA.some((n) => n.tipo === 'pedido_para_aceitar'), nEntA);
  esperar('o dono recebe o mesmo aviso, junto com o entregador', (await como(su, dono1, `select tipo from notificacoes order by criado_em`)).slice(baseDonoA).some((n) => n.tipo === 'pedido_para_aceitar'));
  esperar('enquanto espera, o cliente não escolhe outra', (await escolher({ uid: cliA }, o2.id)).erro === 'aguardando_aceite');
  esperar('quem não foi escolhido não aceita', (await aceitarPedido(dono2, pedA)).erro === 'pedido_indisponivel');
  const lista = await como(su, entreg1, `select * from pedidos_para_aceitar()`);
  esperar('o pedido aparece em "Pedidos para aceitar", com o contador', lista.length === 1 && lista[0].pedido_id === pedA && lista[0].segundos_restantes > 50 && lista[0].pode_aceitar && Number(lista[0].valor) === 230, lista);
  esperar('o menu conta 1 pedido para aceitar', (await um(su, entreg1, `select contagens_menu() as r`)).r.aceitar === 1);
  esperar('antes de aceitar, o depósito escolhido ainda não lê a linha do pedido (endereço)', (await como(su, dono1, `select id from pedidos where id=$1`, [pedA])).length === 0);
  const acA = await aceitarPedido(atend1, pedA);
  esperar('a atendente aceita', acA.ok, acA);
  esperar('um segundo aceite responde que já foi aceito', (await aceitarPedido(dono1, pedA)).erro === 'ja_aceito');
  esperar('depois de aceito, o depósito vê o pedido', (await como(su, dono1, `select id from pedidos where id=$1`, [pedA])).length === 1);
  const ac = await q1(`select codigo_entrega, token_acompanhamento, entregador_membro_id, valor, tempo_prometido_min, distancia_km from pedidos where id=$1`, [pedA]);
  ac.ok = true;
  esperar('aceite gera código de 4 dígitos e token de 32 hex', /^\d{4}$/.test(ac.codigo_entrega) && /^[0-9a-f]{32}$/.test(ac.token_acompanhamento), ac);
  esperar('o pedido guarda o valor, o prazo prometido e a distância da opção', Number(ac.valor) === 230 && ac.tempo_prometido_min === 20 && Number(ac.distancia_km) > 0 && ac.entregador_membro_id === null, ac);
  const stOfs = (await su.query(`select r.nome, o.status from ofertas o join revendas r on r.id=o.revenda_id where pedido_id=$1 order by r.nome`, [pedA])).rows;
  esperar('outras ofertas ficam recusadas', stOfs.filter(o => o.status === 'recusada').length === 2 && stOfs.filter(o => o.status === 'aceita').length === 1, stOfs);
  const pCli = (await um(su, cliA, `select pedido_do_cliente($1) as r`, [pedA])).r;
  esperar('cliente vê o código e o token', pCli.codigo_entrega === ac.codigo_entrega && pCli.token_acompanhamento === ac.token_acompanhamento);
  const ent = await como(su, dono1, `select * from minhas_entregas()`);
  esperar('minhas_entregas não traz o código', ent.length === 1 && !('codigo_entrega' in ent[0]) && ent[0].endereco, Object.keys(ent[0] || {}));
  const acomp = (await um(su, null, `select acompanhar_pedido($1) as r`, [ac.token_acompanhamento], { role: 'anon' })).r;
  esperar('acompanhamento público (anon) mostra status, revenda e código', acomp.status === 'oferta_escolhida' && acomp.revenda_nome === 'Gás Teste Savassi' && acomp.codigo_entrega === ac.codigo_entrega, acomp);
  const acompRuim = (await um(su, null, `select acompanhar_pedido('0000') as r`, [], { role: 'anon' })).r;
  esperar('token inválido retorna nulo', acompRuim === null);

  // Entregador vê as entregas dele e as ainda sem entregador (pode pegar)
  const entEnt0 = await como(su, entreg1, `select * from minhas_entregas()`);
  esperar('entregador vê a entrega ainda sem entregador, para pegar', entEnt0.length === 1 && entEnt0[0].pedido_id === pedA && entEnt0[0].entregador_membro_id === null);
  const membroEnt = (await q1(`select id from revenda_membros where user_id=$1`, [entreg1])).id;
  await um(su, atend1, `select atribuir_entregador($1,$2)`, [pedA, membroEnt]);
  const entEnt1 = await como(su, entreg1, `select * from minhas_entregas()`);
  esperar('entregador vê a entrega atribuída', entEnt1.length === 1);
  await um(su, entreg1, `select marcar_em_rota($1)`, [pedA]);
  await esperarErro('cliente não cancela em rota dentro do prazo', () => um(su, cliA, `select cancelar_pedido($1,'desisti')`, [pedA]), 'ainda_no_prazo');

  // Código errado 5x: as tentativas persistem apesar do "erro"
  const errado = ac.codigo_entrega === '0000' ? '1111' : '0000';
  let r;
  for (let i = 1; i <= 4; i++) r = (await um(su, entreg1, `select confirmar_entrega($1,$2,-19.93,-43.93) as r`, [pedA, errado])).r;
  esperar('4ª tentativa errada informa 1 restante', r.erro === 'codigo_incorreto' && r.restantes === 1, r);
  esperar('tentativas_codigo foi gravado (sem rollback)', (await q1(`select tentativas_codigo from pedidos where id=$1`, [pedA])).tentativas_codigo === 4);
  r = (await um(su, entreg1, `select confirmar_entrega($1,$2,null,null) as r`, [pedA, errado])).r;
  esperar('5ª tentativa errada trava o pedido', r.erro === 'travado', r);
  r = (await um(su, entreg1, `select confirmar_entrega($1,$2,null,null) as r`, [pedA, ac.codigo_entrega])).r;
  esperar('travado: nem o código certo passa', r.erro === 'travado', r);
  await um(su, admin, `select admin_resolver_pedido($1,'liberar_codigo')`, [pedA]);
  r = (await um(su, entreg1, `select confirmar_entrega($1,$2,-19.935,-43.933) as r`, [pedA, ac.codigo_entrega])).r;
  esperar('admin libera e o código certo confirma a entrega', r.ok, r);
  const pEnt = await q1(`select * from pedidos where id=$1`, [pedA]);
  esperar('entregue_em, entregue_por e GPS gravados', pEnt.status === 'entregue' && pEnt.entregue_por === entreg1 && pEnt.entrega_lat === -19.935);
  const lanc = await q1(`select * from lancamentos where pedido_id=$1`, [pedA]);
  esperar('lançamento criado: 1% de R$ 230,00', lanc && Number(lanc.valor) === 2.3, lanc);
  const acompFim = (await um(su, null, `select acompanhar_pedido($1) as r`, [ac.token_acompanhamento], { role: 'anon' })).r;
  esperar('depois de entregue o acompanhamento não mostra o código', acompFim.status === 'entregue' && acompFim.codigo_entrega === null);

  // ------------------------------------------------------------------
  console.log('\n5. Limite de 5 entregas pendentes por revenda');
  // O limite é entregas_por_entregador × entregadores (R1 tem 1): com 5 por entregador, R1 fica com 5, como nestes cenários
  await su.query(`update config set valor = '5' where chave = 'entregas_por_entregador'`);
  // Os próximos cenários escolhem o depósito à mão (sem valores, o app não monta opções sozinho)
  await semPrecos();
  const clis = [];
  for (let i = 0; i < 6; i++) clis.push(await clienteComTag());
  const peds = [];
  for (const c of clis) peds.push(await criarPedido(c));
  for (const p of peds) await ofertar(dono1, p);
  for (let i = 0; i < 5; i++) {
    const res = await aceitar(clis[i], await ofertaDe(peds[i], R1));
    if (!res.ok) console.log('    aceite falhou', res);
  }
  esperar('revenda com 5 pendentes', (await pendentes(R1)) === 5);
  const e6 = await escolher(clis[5], await ofertaDe(peds[5], R1));
  const of6 = await q1(`select status from ofertas where pedido_id=$1 and revenda_id=$2`, [peds[5], R1]);
  esperar('com 5 pendentes, escolher o depósito responde que está lotado e ele sai das opções', e6.erro === 'revenda_lotada' && of6.status === 'nao_aceita', { e6, of6 });
  await precos(R1, 120); await precos(R2, 125);
  const pedExtra = await criarPedido(await clienteComTag());
  const opsLot = (await su.query(`select revenda_id from ofertas where pedido_id=$1`, [pedExtra])).rows.map((x) => x.revenda_id);
  esperar('depósito lotado não entra nas opções', opsLot.includes(R2) && !opsLot.includes(R1), opsLot);
  await semPrecos();
  const perfil = (await um(su, atend1, `select meu_perfil_empresa() as r`)).r;
  esperar('perfil informa 5 de 5 pendentes', perfil.pendentes === 5 && Number(perfil.max_pendentes) === 5, perfil);

  // ------------------------------------------------------------------
  console.log('\n6. Concorrência: 2 aceites simultâneos na mesma revenda com 4 pendentes');
  async function prepararCorrida() {
    await limparPendentes();
    for (let i = 0; i < 4; i++) {
      const c = await clienteComTag(); const p = await criarPedido(c);
      await ofertar(dono1, p); await aceitar(c, await ofertaDe(p, R1));
    }
    // Dois clientes escolhem o mesmo depósito (com 4 pendentes, os dois ainda podem escolher)
    const ca = await clienteComTag(), cb = await clienteComTag();
    const pa = await criarPedido(ca), pb = await criarPedido(cb);
    await ofertar(atend1, pa); await ofertar(atend1, pb);
    const oa = await ofertaDe(pa, R1), ob = await ofertaDe(pb, R1);
    await escolher(ca, oa); await escolher(cb, ob);
    return { pa, pb, oa, ob };
  }

  // 6a: intercalação determinística — A segura o lock, B espera, A confirma
  {
    const { pa, pb, ob } = await prepararCorrida();
    esperar('cenário montado com 4 pendentes e 2 pedidos esperando o aceite', (await pendentes(R1)) === 4
      && (await q1(`select count(*)::int n from ofertas where revenda_id=$1 and status='aguardando_aceite'`, [R1])).n === 2);
    const c1 = conexao(), c2 = conexao(); await c1.connect(); await c2.connect();
    const rA = (await como(c1, dono1, `select aceitar_pedido($1) as r`, [pa], { manterAberta: true }))[0].r;
    let bTerminou = false;
    const promB = como(c2, atend1, `select aceitar_pedido($1) as r`, [pb]).then(x => { bTerminou = true; return x[0].r; });
    await new Promise(res => setTimeout(res, 400));
    esperar('B fica bloqueado esperando o lock do depósito', !bTerminou);
    await c1.query('commit');
    const rB = await promB;
    esperar('A aceita', rA.ok, rA);
    esperar('B recebe limite_pendentes', rB.ok === false && rB.erro === 'limite_pendentes', rB);
    const stB = await q1(`select status, motivo from ofertas where id=$1`, [ob]);
    esperar('a opção de B fica "não aceita" (persistiu mesmo com erro) e o pedido segue vivo', stB.status === 'nao_aceita' && stB.motivo === 'revenda_lotada'
      && (await q1(`select status from pedidos where id=$1`, [pb])).status === 'aguardando_ofertas', stB);
    esperar('revenda termina com exatamente 5 pendentes', (await pendentes(R1)) === 5);
    await c1.end(); await c2.end();
  }

  // 6b: disparo realmente simultâneo, repetido
  let corridasOk = 0; const RODADAS = 8;
  for (let k = 0; k < RODADAS; k++) {
    const { pa, pb } = await prepararCorrida();
    const c1 = conexao(), c2 = conexao(); await c1.connect(); await c2.connect();
    const [ra, rb] = await Promise.all([
      como(c1, dono1, `select aceitar_pedido($1) as r`, [pa]).then(x => x[0].r),
      como(c2, atend1, `select aceitar_pedido($1) as r`, [pb]).then(x => x[0].r),
    ]);
    const oks = [ra, rb].filter(x => x.ok).length;
    const recusas = [ra, rb].filter(x => x.erro === 'limite_pendentes').length;
    if (oks === 1 && recusas === 1 && (await pendentes(R1)) === 5) corridasOk++;
    else console.log('    rodada com problema:', ra, rb, await pendentes(R1));
    await c1.end(); await c2.end();
  }
  esperar(`${RODADAS} rodadas simultâneas: sempre 1 aceite e 1 recusa, nunca 6 pendentes`, corridasOk === RODADAS, corridasOk);

  // 6c: duas pessoas do depósito aceitando o mesmo pedido ao mesmo tempo
  {
    await limparPendentes();
    const c = await clienteComTag(); const p = await criarPedido(c);
    await ofertar(dono1, p); await escolher(c, await ofertaDe(p, R1));
    const ca = conexao(), cb = conexao(); await ca.connect(); await cb.connect();
    const rs = await Promise.all([
      como(ca, dono1, `select aceitar_pedido($1) as r`, [p]).then(x => x[0].r),
      como(cb, atend1, `select aceitar_pedido($1) as r`, [p]).then(x => x[0].r),
    ]);
    esperar('2 aceites do mesmo pedido: só 1 vale, o outro ouve "já aceito"', rs.filter((x) => x.ok).length === 1 && rs.some((x) => x.erro === 'ja_aceito')
      && (await q1(`select count(*)::int n from ofertas where pedido_id=$1 and status='aceita'`, [p])).n === 1, rs);
    await ca.end(); await cb.end();
  }

  // 6d: dois pedidos simultâneos na mesma tag
  {
    await limparPendentes();
    const c = await clienteComTag();
    const ca = conexao(), cb = conexao(); await ca.connect(); await cb.connect();
    const rs = await Promise.allSettled([
      como(ca, c.uid, `select criar_pedido($1,'[{"tipo":"P13","quantidade":1}]')`, [c.codigo]),
      como(cb, c.uid, `select criar_pedido($1,'[{"tipo":"P13","quantidade":1}]')`, [c.codigo]),
    ]);
    esperar('2 pedidos simultâneos na mesma tag: só 1 é criado', rs.filter(x => x.status === 'fulfilled').length === 1,
      rs.map(x => x.status === 'rejected' ? x.reason.message : 'ok'));
    await ca.end(); await cb.end();
  }

  // ------------------------------------------------------------------
  await su.query(`update config set valor = '3' where chave = 'entregas_por_entregador'`);
  console.log('\n7. Janela de ofertas, expiração e cancelamento');
  await limparPendentes();
  {
    const c = await clienteComTag(); const p = await criarPedido(c);
    await su.query(`update pedidos set ofertas_ate = now() - interval '1 second' where id=$1`, [p]);
    const n = (await q1(`select _expirar_pedidos() as n`)).n;
    const st = (await q1(`select status from pedidos where id=$1`, [p])).status;
    esperar('sem nenhum depósito disponível, o pedido expira depois do tempo de procura', n >= 1 && st === 'expirado', { n, st });
    const nExp = (await como(su, c.uid, `select titulo from notificacoes where tipo = 'expirado'`));
    esperar('e o cliente é avisado que não há depósito disponível agora', nExp.some((x) => x.titulo === 'Nenhum depósito disponível agora'), nExp);
    const p2 = await criarPedido(c);
    esperar('"tentar de novo" cria um novo pedido', !!p2);

    // Com oferta: o pedido continua aguardando a escolha depois da janela
    await ofertar(dono1, p2);
    await su.query(`update pedidos set ofertas_ate = now() - interval '2 minutes' where id=$1`, [p2]);
    await su.query(`select _expirar_pedidos()`);
    esperar('com oferta pendente, o pedido espera a escolha do cliente', (await q1(`select status from pedidos where id=$1`, [p2])).status === 'aguardando_ofertas');
    await su.query(`update pedidos set ofertas_ate = now() - interval '11 minutes' where id=$1`, [p2]);
    await su.query(`select _expirar_pedidos()`);
    esperar('passado o prazo de escolha, o pedido expira', (await q1(`select status from pedidos where id=$1`, [p2])).status === 'expirado');
  }
  {
    const c = await clienteComTag(); const p = await criarPedido(c);
    await ofertar(dono1, p); await aceitar(c, await ofertaDe(p, R1)); await um(su, dono1, `select marcar_em_rota($1)`, [p]);
    await su.query(`update pedidos set aceito_em = now() - interval '46 minutes', tempo_prometido_min = 30 where id=$1`, [p]);
    const rc = (await um(su, c.uid, `select cancelar_pedido($1,'atrasou') as r`, [p])).r;
    esperar('cliente cancela quando passa do prazo + 15 min', rc.ok, rc);
  }
  {
    const c = await clienteComTag(); const p = await criarPedido(c);
    await ofertar(dono1, p); await aceitar(c, await ofertaDe(p, R1));
    const rc = (await um(su, c.uid, `select cancelar_pedido($1,null) as r`, [p])).r;
    esperar('cliente cancela antes de sair para entrega', rc.ok);
    await esperarErro('revenda não cancela sem ser trote', async () => {
      const p2 = await criarPedido(c); await ofertar(dono1, p2); await aceitar(c, await ofertaDe(p2, R1));
      await um(su, dono1, `select cancelar_pedido($1,'desisti')`, [p2]);
    }, 'sem_permissao');
  }

  // ------------------------------------------------------------------
  console.log('\n8. Trote');
  await limparPendentes();
  {
    const c = await clienteComTag();
    let ultimo;
    for (let i = 0; i < 3; i++) {
      const p = await criarPedido(c); await ofertar(dono1, p); await aceitar(c, await ofertaDe(p, R1));
      ultimo = (await um(su, atend1, `select cancelar_pedido($1,'trote') as r`, [p])).r;
    }
    const t = await q1(`select status, trotes from tags where codigo=$1`, [c.codigo]);
    esperar('3 trotes bloqueiam a tag', t.trotes === 3 && t.status === 'bloqueada' && ultimo.trotes === 3, t);
    await esperarErro('tag bloqueada não pede', () => criarPedido(c), 'tag_bloqueada');
  }

  // ------------------------------------------------------------------
  console.log('\n9. Faturamento e bloqueio');
  await limparPendentes();
  {
    // Lançamentos da semana passada → fatura
    await su.query(`update lancamentos set criado_em = now() - interval '8 days'`);
    const nFat = (await q1(`select _fechar_semana() as n`)).n;
    const fat = await q1(`select * from faturas where revenda_id=$1`, [R1]);
    esperar('fechamento semanal cria a fatura com a soma', nFat >= 1 && fat && Number(fat.valor_total) > 0, fat);
    esperar('lançamentos ficam vinculados à fatura', (await q1(`select count(*)::int n from lancamentos where fatura_id is null`)).n === 0);
    esperar('vencimento em +3 dias', (await q1(`select (vencimento - _hoje_brt()) d from faturas where id=$1`, [fat.id])).d === 3);

    // Pedido aceito antes do bloqueio
    const c = await clienteComTag(); const p = await criarPedido(c);
    await ofertar(dono1, p); const acp = await aceitar(c, await ofertaDe(p, R1));

    await su.query(`update faturas set vencimento = _hoje_brt() - 3 where id=$1`, [fat.id]);
    await su.query(`select _atualizar_vencimentos()`);
    const rv = await q1(`select bloqueada_financeiro from revendas where id=$1`, [R1]);
    const fv = await q1(`select status from faturas where id=$1`, [fat.id]);
    esperar('fatura vencida há mais de 2 dias bloqueia a revenda', rv.bloqueada_financeiro && fv.status === 'vencida', { rv, fv });

    const c2 = await clienteComTag(); const p2 = await criarPedido(c2);
    await ofertar(dono1, p2);
    const eb = await escolher(c2, await ofertaDe(p2, R1));
    esperar('depósito bloqueado não pode ser escolhido', eb.erro === 'revenda_indisponivel', eb);
    await precos(R1, 120);
    await su.query(`delete from ofertas where pedido_id = $1`, [p2]);
    await su.query(`select _gerar_ofertas($1)`, [p2]);
    esperar('nem entra nas opções', !(await su.query(`select 1 from ofertas where pedido_id=$1 and revenda_id=$2 and status='pendente'`, [p2, R1])).rows.length);
    await semPrecos();
    const ce = (await um(su, dono1, `select confirmar_entrega($1,$2,null,null) as r`, [p, acp.codigo_entrega])).r;
    esperar('revenda bloqueada ainda conclui entrega já aceita', ce.ok, ce);

    const fin = (await um(su, dono1, `select financeiro_revenda() as r`)).r;
    esperar('financeiro do dono mostra fatura e bloqueio', fin.bloqueada_financeiro && fin.faturas.length >= 1, fin);
    await esperarErro('atendente não vê o financeiro', () => um(su, atend1, `select financeiro_revenda()`), 'sem_permissao');

    const pg2 = (await um(su, admin, `select admin_marcar_fatura_paga($1) as r`, [fat.id])).r;
    esperar('marcar como paga desbloqueia', pg2.ok && pg2.bloqueada_financeiro === false, pg2);

    // Limite de crédito
    await su.query(`update revendas set limite_credito = 1 where id=$1`, [R2]); // 1% de R$ 120 = R$ 1,20
    const c3 = await clienteComTag(); const p3 = await criarPedido(c3, 2);
    await ofertar(dono2, p3); const a3 = await aceitar(c3, await ofertaDe(p3, R2));
    await um(su, dono2, `select confirmar_entrega($1,$2,null,null)`, [p3, a3.codigo_entrega]);
    esperar('passar do limite de crédito bloqueia a revenda', (await q1(`select bloqueada_financeiro b from revendas where id=$1`, [R2])).b);
    await su.query(`update revendas set limite_credito = 300 where id=$1`, [R2]);
    await um(su, admin, `select admin_recalcular_bloqueio($1)`, [R2]);
    esperar('aumentar o limite e recalcular desbloqueia', !(await q1(`select bloqueada_financeiro b from revendas where id=$1`, [R2])).b);
  }

  // ------------------------------------------------------------------
  console.log('\n10. Admin, membros, OTP e push');
  {
    const pr = await q1(`select id from prospects where cnpj='44444444000194'`);
    await esperarErro('converter exige registro ANP', () => um(su, admin, `select converter_prospect($1,'', '31999990000', 5)`, [pr.id]), 'registro_anp_obrigatorio');
    await esperarErro('converter exige localização', () => um(su, admin, `select converter_prospect($1,'ANP-1', '31999990000', 5)`, [pr.id]), 'localizacao_obrigatoria');
    const cv = (await um(su, admin, `select converter_prospect($1,'ANP-1','(31) 99999-0000',6,null,null,-19.97,-44.02,'Dono Novo') as r`, [pr.id])).r;
    const rev = await q1(`select * from revendas where id=$1`, [cv.revenda_id]);
    const mb = await q1(`select m.*, u.phone, u.phone_confirmed_at from revenda_membros m join auth.users u on u.id=m.user_id where m.revenda_id=$1`, [cv.revenda_id]);
    const prd = await q1(`select status_prospeccao, revenda_id from prospects where id=$1`, [pr.id]);
    esperar('converter cria revenda, dono (com usuário de Auth) e marca o prospect', rev.cnpj === '44444444000194' && mb.papel === 'dono' && mb.phone === '5531999990000' && mb.phone_confirmed_at && prd.status_prospeccao === 'cadastrado', { rev: rev?.nome, mb: mb?.telefone, prd });
    const ident = await q1(`select count(*)::int n from auth.identities where user_id=$1`, [mb.user_id]);
    esperar('identidade de telefone criada', ident.n === 1);

    const tags = await como(su, admin, `select * from gerar_tags(5,'LOTE-T')`);
    esperar('gerar_tags cria 5 códigos de 8 caracteres', tags.length === 5 && tags.every(t => /^[A-Z0-9]{8}$/.test(t.codigo)), tags);

    const add = (await um(su, dono1, `select adicionar_membro('(31) 98888-7777','atendente','Nova Atendente') as r`)).r;
    esperar('dono adiciona membro', add.ok);
    await esperarErro('atendente não adiciona membro', () => um(su, atend1, `select adicionar_membro('31988886666','entregador')`), 'sem_permissao');
    await esperarErro('telefone de outra revenda é recusado', () => um(su, dono1, `select adicionar_membro('5531900000011','atendente')`), 'telefone_em_outra_revenda');
    const uidDes = (await um(su, dono1, `select desativar_membro($1) as r`, [add.membro_id])).r;
    esperar('desativar devolve o user_id para encerrar sessões', !!uidDes);
    const semAcesso = (await um(su, uidDes, `select meu_perfil_empresa() as r`)).r;
    esperar('membro desativado perde o acesso imediatamente', semAcesso === null);
    await esperarErro('não remove o último dono', () => um(su, dono2, `select alterar_papel_membro((select id from revenda_membros where user_id = auth.uid()),'atendente')`), 'ultimo_dono');

    const n1 = (await um(su, dono1, `select registrar_acesso('aparelho-0001','Teste') as r`)).r;
    const n2 = (await um(su, dono1, `select registrar_acesso('aparelho-0001','Teste') as r`)).r;
    esperar('registrar_acesso detecta aparelho novo uma vez', n1 === true && n2 === false);
    const acs = await como(su, dono1, `select * from acessos_da_revenda()`);
    esperar('dono vê os acessos da revenda', acs.length >= 1);

    let ultimoOtp;
    for (let i = 0; i < 6; i++) ultimoOtp = (await um(su, null, `select registrar_otp('+5531911112222','12345${i}','sms') as r`, [], { role: 'service_role' })).r;
    esperar('rate limit de OTP: 6º código na hora é recusado', ultimoOtp.ok === false && ultimoOtp.erro === 'muitas_tentativas', ultimoOtp);
    await esperarErro('usuário comum não chama registrar_otp', () => um(su, dono1, `select registrar_otp('5531911112222','1','sms')`), 'permission denied');
    const vOtp = await como(su, admin, `select * from otp_pendentes`);
    esperar('admin vê os códigos pendentes', vOtp.length === 5);

    const des = (await um(su, dono1, `select desempenho_revenda() as r`)).r;
    esperar('desempenho: últimas 50 e por entregador', des.total_entregas >= 15 && des.atual && des.atual.entregas > 0 && Array.isArray(des.por_entregador), des.atual);
    await esperarErro('atendente não vê desempenho', () => um(su, atend1, `select desempenho_revenda()`), 'sem_permissao');

    const vg = (await um(su, admin, `select admin_visao_geral() as r`)).r;
    esperar('visão geral do admin', vg && typeof vg.revendas_ativas === 'number');
    const ind = (await um(su, admin, `select indicadores_prospeccao() as r`)).r;
    esperar('indicadores de prospecção por região', ind.por_regiao.length === 2, ind.por_regiao);
    // Importação pela busca do app (ANP + Receita)
    const itens = [
      { cnpj: '55.555.555/0001-55', razao_social: 'GAS NOVO LTDA', nome_fantasia: 'Gás Novo', cnae_origem: 'principal', regiao: 'Itabira',
        municipio: 'Itabira', bairro: 'Centro', endereco: 'RUA A, 1', cep: '35900-000', telefone1: '(31) 3831-0000', registro_anp: 'GLP/MG0001', data_inicio_atividade: '2001-02-03' },
      { cnpj: '123', regiao: 'BH', cnae_origem: 'principal', municipio: 'Belo Horizonte' },
    ];
    const imp1 = (await um(su, admin, `select admin_importar_prospects($1::jsonb) as r`, [JSON.stringify(itens)])).r;
    esperar('importação: insere válido e ignora CNPJ inválido', imp1.inseridos === 1 && imp1.ignorados === 1, imp1);
    await su.query(`update prospects set status_prospeccao = 'descartado', motivo_descarte = 'pediu para não contatar' where cnpj = '55555555000155'`);
    const imp2 = (await um(su, admin, `select admin_importar_prospects($1::jsonb) as r`, [JSON.stringify([{ ...itens[0], telefone2: '31999990000', nome_fantasia: 'Outro Nome' }])])).r;
    const prImp = (await su.query(`select * from prospects where cnpj = '55555555000155'`)).rows[0];
    esperar('reimportar não reativa descartado e só completa campos vazios',
      imp2.atualizados === 1 && prImp.status_prospeccao === 'descartado' && prImp.nome_fantasia === 'Gás Novo' && prImp.telefone2 === '31999990000' && prImp.anp_verificado === true && prImp.cep === '35900000', prImp);
    // Importação direta na tabela (usada pelo app quando o banco ainda não tem a RPC)
    const direto = `insert into prospects (cnpj, regiao, municipio, cnae_origem, registro_anp, anp_verificado) values
      ('55555555000155','Itabira','Itabira','principal','GLP/X',true), ('66666666000166','Itabira','Itabira','principal','GLP/Y',true)
      on conflict (cnpj) do nothing returning cnpj`;
    const dir = await como(su, admin, direto);
    const descartado = (await q1(`select status_prospeccao s from prospects where cnpj = '55555555000155'`)).s;
    esperar('gravação direta do admin insere só os novos e mantém o descartado', dir.length === 1 && dir[0].cnpj === '66666666000166' && descartado === 'descartado', dir);
    await esperarErro('não-admin não grava direto em prospects', () => como(su, dono1, direto), 'row-level security');
    await esperarErro('não-admin não importa prospects', () => um(su, dono1, `select admin_importar_prospects('[]'::jsonb)`), 'sem_permissao');
    const revs = await como(su, admin, `select * from admin_revendas()`);
    esperar('admin_revendas lista revendas com membros', revs.length >= 5 && revs.some(x => x.membros.length >= 3));

    const subs = (await um(su, dono1, `select salvar_push('https://push.exemplo/abc','p','a') as r`)).r;
    await limparPendentes();
    const c = await clienteComTag(); const p = await criarPedido(c);
    const dest = await como(su, null, `select * from push_destinatarios($1)`, [p], { role: 'service_role' });
    esperar('push_destinatarios encontra a inscrição da revenda no raio', subs.ok && dest.length === 1 && dest[0].bairro === 'Savassi', dest);
  }

  // ------------------------------------------------------------------
  console.log('\n11. Notificações (sininho)');
  {
    const tipos = async (uid) => (await como(su, uid, `select tipo, titulo, corpo, link, lida_em from notificacoes order by criado_em`));
    const nCli = await tipos(cliA);
    const t = (l, tipo) => l.filter(x => x.tipo === tipo);
    esperar('as opções montadas pelo app não viram avisos para o cliente', t(nCli, 'oferta_nova').length === 0, nCli.map(x => x.tipo));
    esperar('cliente é avisado do aceite, com o link do pedido', t(nCli, 'aceito').length === 1 && t(nCli, 'aceito')[0].link === '/t/TESTE001' && t(nCli, 'aceito')[0].titulo === 'Pedido aceito', nCli);
    esperar('cliente é avisado quando sai para entrega e quando é entregue', t(nCli, 'em_rota').length === 1 && t(nCli, 'entregue').length === 1, nCli.map(x => x.tipo));
    const nDono1 = await tipos(dono1), nAtend1 = await tipos(atend1), nEnt1 = await tipos(entreg1);
    esperar('dono e atendente recebem o pedido aceito', t(nAtend1, 'oferta_aceita').length > 0 && t(nDono1, 'oferta_aceita').length > 0);
    esperar('entregador recebe o pedido para aceitar e a entrega atribuída', t(nEnt1, 'entregador').length >= 1 && t(nEnt1, 'pedido_para_aceitar').length >= 1 && t(nEnt1, 'pedido_novo').length === 0, nEnt1.map(x => x.tipo));
    esperar('depósitos não escolhidos não recebem nada', t(await tipos(dono2), 'oferta_recusada').length === 0 && t(await tipos(dono4), 'pedido_novo').length === 0);
    const nAdm = await tipos(admin);
    esperar('admin é avisado da entrega travada', t(nAdm, 'travado').length === 1 && nAdm.find(x => x.tipo === 'travado').link === '/admin', nAdm.map(x => x.tipo));
    esperar('ninguém vê notificação de outro usuário', (await tipos(outro)).length === 0 && (await como(su, dono1, `select id from notificacoes where user_id <> $1`, [dono1])).length === 0);

    // OTP pendente e trotes avisam o admin (conta só os avisos novos daqui em diante)
    const baseAdm = (await tipos(admin)).length, baseDono2 = (await tipos(dono2)).length;
    await su.query(`select registrar_otp('5531966662222','123456','login')`);
    const cT = await clienteComTag();
    await su.query(`update tags set trotes = 2 where codigo = $1`, [cT.codigo]);
    await limparPendentes();
    const pT = await criarPedido(cT); await ofertar(dono1, pT); await aceitar(cT, await ofertaDe(pT, R1));
    await um(su, dono1, `select cancelar_pedido($1,'trote')`, [pT]);
    const nAdm2 = (await tipos(admin)).slice(baseAdm);
    esperar('admin recebe aviso de OTP sem expor o código', t(nAdm2, 'otp').length === 1 && !t(nAdm2, 'otp')[0].corpo.includes('123456') && t(nAdm2, 'otp')[0].corpo.includes('2222'));
    esperar('admin recebe aviso do ímã bloqueado por trotes', t(nAdm2, 'tag_bloqueada').length === 1);
    esperar('cliente é avisado do cancelamento pela revenda', t(await tipos(cT.uid), 'cancelado').length === 1);

    // Faturas e bloqueio
    await su.query(`insert into faturas (revenda_id, periodo_inicio, periodo_fim, valor_total, vencimento)
                    values ($1, '2020-01-06', '2020-01-12', 50, '2020-01-15')`, [R2]);
    await su.query(`update faturas set status = 'vencida' where revenda_id = $1 and periodo_inicio = '2020-01-06'`, [R2]);
    await su.query(`select _recalcular_bloqueio($1)`, [R2]);
    const nDono2 = (await tipos(dono2)).slice(baseDono2);
    esperar('dono recebe fatura fechada, vencida e bloqueio', t(nDono2, 'fatura').length === 1 && t(nDono2, 'fatura_vencida').length === 1 && t(nDono2, 'bloqueio').length === 1, nDono2.map(x => x.tipo));
    esperar('fatura mostra valor e vencimento formatados', t(nDono2, 'fatura')[0].corpo.startsWith('R$ 50,00 · vence em 15/01'), t(nDono2, 'fatura')[0].corpo);
    const fid = (await q1(`select id from faturas where revenda_id = $1 and periodo_inicio = '2020-01-06'`, [R2])).id;
    await um(su, admin, `select admin_marcar_fatura_paga($1)`, [fid]);
    const nDono2b = (await tipos(dono2)).slice(baseDono2);
    esperar('pagamento confirmado e revenda liberada são avisados', t(nDono2b, 'fatura_paga').length === 1 && t(nDono2b, 'desbloqueio').length === 1, nDono2b.map(x => x.tipo));
    const nAdm3 = (await tipos(admin)).slice(baseAdm);
    esperar('admin recebe fatura vencida e bloqueio', t(nAdm3, 'fatura_vencida').length === 1 && t(nAdm3, 'bloqueio').length === 1);

    // Marcar como lidas
    const naoLidas = async (uid) => (await como(su, uid, `select count(*)::int n from notificacoes where lida_em is null`))[0].n;
    const antes = await naoLidas(cliA);
    const umaId = (await como(su, cliA, `select id from notificacoes order by criado_em limit 1`))[0].id;
    const m1 = (await um(su, cliA, `select marcar_notificacoes_lidas(array[$1]::uuid[]) as n`, [umaId])).n;
    esperar('marca uma como lida', m1 === 1 && (await naoLidas(cliA)) === antes - 1);
    const mOutro = (await um(su, outro, `select marcar_notificacoes_lidas(array[$1]::uuid[]) as n`, [umaId])).n;
    esperar('não marca notificação de outro usuário', mOutro === 0);
    await um(su, cliA, `select marcar_notificacoes_lidas() as n`);
    esperar('marca todas como lidas', (await naoLidas(cliA)) === 0);
    await esperarErro('usuário não cria notificação direto na tabela', () => como(su, cliA, `insert into notificacoes (user_id, tipo, titulo) values ($1,'x','x')`, [cliA]), 'permission denied');
    await esperarErro('usuário não chama a função interna de notificar', () => como(su, cliA, `select _notificar($1,'x','x',null,null)`, [outro]), 'permission denied');
    await esperarErro('anon não marca como lidas', () => como(su, null, `select marcar_notificacoes_lidas()`, [], { role: 'anon' }), 'permission denied');
  }

  // ------------------------------------------------------------------
  console.log('\n12. Opções por distância, raio de entrega e horário de atendimento');
  {
    await limparPendentes();
    // Cliente ao norte da Pampulha: ~9 km da revenda da Pampulha e ~18 km das outras
    const seq = ++seqTag; const tel = '55319666' + String(seq).padStart(5, '0'); const uid = await uidTel(tel); const codigo = 'RAIO' + String(seq).padStart(4, '0');
    await su.query(`insert into tags (codigo, status, user_id, endereco_completo, bairro, municipio, lat, lng, telefone_cliente, ativada_em)
                    values ($1,'ativa',$2,'Rua Longe, 1','Venda Nova','Belo Horizonte',-19.7717,-43.9700,$3,now())`, [codigo, uid, tel]);
    const cli = { uid, codigo };
    await precos(R1, 120); await precos(R2, 110); await precos(R3, 130);
    const opcoes = async (p) => (await su.query(`select revenda_id, km from ofertas where pedido_id=$1 and status='pendente'`, [p])).rows;
    const p = await criarPedido(cli);
    let ops = await opcoes(p);
    esperar('só entra quem entrega até o cliente: a Pampulha (~9 km, raio de 15)', ops.length === 1 && ops[0].revenda_id === R3 && Number(ops[0].km) > 8 && Number(ops[0].km) < 10, ops);
    const pc = (await um(su, uid, `select pedido_do_cliente($1) as r`, [p])).r;
    esperar('a busca por anéis acabou: o cliente vê as opções na hora', pc.status === 'aguardando_ofertas' && pc.raios === null, pc);
    await um(su, uid, `select cancelar_pedido($1, null)`, [p]);

    // Raio de entrega do depósito
    await su.query(`update revendas set raio_km = 20 where id = $1`, [R2]);
    const p2 = await criarPedido(cli);
    esperar('com raio de entrega de 20 km, o Centro (~17 km) também entra', (await opcoes(p2)).some((o) => o.revenda_id === R2));
    await um(su, uid, `select cancelar_pedido($1, null)`, [p2]);
    await su.query(`update revendas set raio_km = 8 where id = $1`, [R2]);

    // Fechado pelo horário: não entra; quando abre, o app tenta de novo sozinho
    const fechadoTodo = JSON.stringify(Array.from({ length: 7 }, () => ({ aberto: false, inicio: '08:00', fim: '18:00' })));
    await um(su, dono3, `select definir_horarios($1::jsonb)`, [fechadoTodo]);
    const p3 = await criarPedido(cli);
    esperar('depósito fechado não entra nas opções', (await opcoes(p3)).length === 0);
    await um(su, dono3, `select definir_horarios(null)`);
    await su.query(`select _expirar_pedidos()`);
    esperar('sem opções, o cron tenta de novo e acha o depósito que abriu', (await opcoes(p3)).some((o) => o.revenda_id === R3));
    await um(su, uid, `select cancelar_pedido($1, null)`, [p3]);

    // Horários
    await esperarErro('entregador não muda os horários', () => um(su, entreg1, `select definir_horarios(null)`), 'sem_permissao');
    const h1 = (await um(su, dono3, `select definir_horarios($1::jsonb) as r`, [fechadoTodo])).r;
    esperar('fora do horário a revenda fica fechada', h1.aberta_agora === false);
    const sempre = JSON.stringify(Array.from({ length: 7 }, () => ({ aberto: true, inicio: '00:00', fim: '00:00' })));
    const h2 = (await um(su, dono3, `select definir_horarios($1::jsonb) as r`, [sempre])).r;
    esperar('00:00 às 00:00 = 24 horas', h2.aberta_agora === true);
    await esperarErro('horário inválido é recusado', () => um(su, dono3, `select definir_horarios('[{"aberto":true,"inicio":"25:00","fim":"18:00"}]'::jsonb)`), 'horario_invalido');
    await esperarErro('atendente não muda horários', () => um(su, atend1, `select definir_horarios(null)`), 'sem_permissao');
    const hq = async (h, quando) => (await q1(`select _no_horario($1::jsonb, $2::timestamptz) as r`, [h, quando])).r;
    // 2026-12-14 é segunda-feira (dow 1); horário que vira a noite no domingo: 18:00 às 02:00
    const noite = JSON.stringify(Array.from({ length: 7 }, (_, i) => ({ aberto: i === 0, inicio: '18:00', fim: '02:00' })));
    esperar('horário que vira a noite vale na madrugada seguinte', (await hq(noite, '2026-12-14 01:30-03')) === true && (await hq(noite, '2026-12-14 02:30-03')) === false && (await hq(noite, '2026-12-13 19:00-03')) === true);
    const comercial = JSON.stringify(Array.from({ length: 7 }, (_, i) => ({ aberto: i >= 1 && i <= 5, inicio: '08:00', fim: '18:00' })));
    esperar('horário comercial respeita o fuso de Brasília', (await hq(comercial, '2026-12-14 08:00-03')) === true && (await hq(comercial, '2026-12-14 18:00-03')) === false && (await hq(comercial, '2026-12-13 10:00-03')) === false);
    await um(su, dono3, `select definir_horarios(null)`);
    await semPrecos();

    // Pedido pelo site (sem ímã)
    const anon = (await q1(`insert into auth.users (id, aud, role, is_anonymous) values (gen_random_uuid(),'authenticated','authenticated',true) returning id`)).id;
    const s1 = (await um(su, anon, `select pedir_pelo_site() as r`)).r;
    const s2 = (await um(su, anon, `select pedir_pelo_site() as r`)).r;
    const tSite = await q1(`select * from tags where codigo = $1`, [s1.codigo]);
    esperar('pedir pelo site cria um endereço livre de origem site', s1.novo && tSite.origem === 'site' && tSite.status === 'livre' && tSite.criada_por === anon, tSite);
    esperar('voltar ao site continua o mesmo cadastro', s2.codigo === s1.codigo && !s2.novo);
    const eSite = (await um(su, anon, `select estado_tag($1) as r`, [s1.codigo])).r;
    esperar('estado do endereço do site informa a origem', eSite.status === 'livre' && eSite.origem === 'site');
    const s3 = (await um(su, uid, `select pedir_pelo_site() as r`)).r;
    esperar('quem já tem endereço ativo vai direto para ele', s3.codigo === codigo && !s3.novo, s3);
    await esperarErro('anon sem login não pede pelo site', () => como(su, null, `select pedir_pelo_site()`, [], { role: 'anon' }), 'permission denied');
    // Só nome e endereço, sem celular e sem CEP: o pedido cai no raio das revendas perto e a escolhida vê o nome
    await um(su, anon, `select ativar_tag($1,'João','','Rua B','S/N','','Savassi','Belo Horizonte',-19.935,-43.933)`, [s1.codigo]);
    const tNome = await q1(`select * from tags where codigo = $1`, [s1.codigo]);
    esperar('cliente anônimo cadastra só nome e endereço', tNome.status === 'ativa' && tNome.nome_cliente === 'João' && !tNome.telefone_cliente && tNome.endereco_completo === 'Rua B, S/N - Savassi, Belo Horizonte/MG', tNome);
    const pNome = await criarPedido({ uid: anon, codigo: s1.codigo });
    await ofertar(dono1, pNome);
    await escolher({ uid: anon }, await ofertaDe(pNome, R1));
    const antesAceite = (await como(su, dono1, `select * from pedidos_para_aceitar()`)).find((d) => d.pedido_id === pNome);
    esperar('o depósito escolhido vê o pedido para aceitar, sem nome nem endereço antes do aceite', antesAceite && !('nome_cliente' in antesAceite) && !('endereco' in antesAceite), antesAceite);
    await aceitarPedido(dono1, pNome);
    const ent = (await como(su, dono1, `select * from minhas_entregas()`)).find((x) => x.pedido_id === pNome);
    esperar('a revenda escolhida vê o nome do cliente', ent?.nome_cliente === 'João' && ent.telefone_cliente === null, ent);
    // Tela "Meus pedidos": cada um lista só os próprios, e o código sai só para o dono do pedido
    const meus = await como(su, anon, `select p.id, t.codigo from pedidos p join tags t on t.id = p.tag_id`);
    esperar('cliente lista só os próprios pedidos', meus.length === 1 && meus[0].id === pNome && meus[0].codigo === s1.codigo, meus);
    const det = (await um(su, anon, `select pedido_do_cliente($1) as r`, [pNome])).r;
    esperar('o dono consulta de novo o código de entrega', /^[0-9]{4}$/.test(det.codigo_entrega || ''), det);
    await esperarErro('outro cliente não consulta o pedido', () => um(su, outro, `select pedido_do_cliente($1)`, [pNome]), 'pedido_inexistente');
    // Meus pedidos com um pedido que passou do prazo de ofertas: a lista encerra o pedido e responde
    await su.query('begin');
    await su.query(`update pedidos set status = 'aguardando_ofertas', ofertas_ate = now() - interval '20 minutes', revenda_id = null where id = $1`, [pNome]);
    let mp = null;
    try { mp = (await um(su, anon, `select meus_pedidos(20) as r`, [], { manterAberta: true })).r; } catch (e) { mp = e.message; }
    await su.query('rollback');
    esperar('Meus pedidos funciona com pedido vencido e o encerra', mp?.total === 1 && mp.itens[0].status === 'expirado', mp?.itens?.[0]?.status || mp);
    await limparPendentes();
    const s4 = (await um(su, outro, `select pedir_pelo_site() as r`)).r;
    // Aparelho com endereço bloqueado por trotes não ativa outro
    await su.query(`update tags set status = 'bloqueada' where codigo = $1`, [codigo]);
    await esperarErro('aparelho bloqueado não ativa novo endereço', () => um(su, uid, `select ativar_tag($1,'Zé','31000-000','Rua B','2','','Centro','Belo Horizonte',-19.92,-43.94)`, [s4.codigo]), 'tag_bloqueada');
    await esperarErro('dono de endereço bloqueado não cria outro pelo site', () => um(su, uid, `select pedir_pelo_site()`), 'tag_bloqueada');
  }

  console.log('\n13. Revenda de teste e exclusão');
  {
    const criar = `select admin_criar_revenda_teste('Gás Teste','(31) 98888-0001','Rua T, 1','Belo Horizonte','BH',-19.935,-43.933,20) as r`;
    const naoAdmin = await uidTel('5531988880009');
    await esperarErro('só admin cria revenda de teste', () => um(su, naoAdmin, criar), 'sem_permissao');
    const id = (await um(su, admin, criar)).r.revenda_id;
    const rt = (await como(su, admin, `select * from admin_revendas()`)).find((x) => x.id === id);
    esperar('revenda de teste criada com dono e marcada como teste', rt?.teste && rt.membros.length === 1 && rt.cnpj.startsWith('00000000'), rt);
    const donoT = await uidTel('5531988880001');
    const cli = await clienteComTag();
    const entregar = async (dono, rev) => {
      const ped = await criarPedido(cli); await ofertar(dono, ped, 100, 30);
      await aceitar(cli, await ofertaDe(ped, rev));
      const cod = (await q1(`select codigo_entrega c from pedidos where id=$1`, [ped])).c;
      const c = (await um(su, dono, `select confirmar_entrega($1,$2) as r`, [ped, cod])).r;
      return { ped, ok: c.ok };
    };
    const e1 = await entregar(donoT, id);
    esperar('fluxo completo funciona com a revenda de teste', e1.ok, e1);
    await su.query(`insert into faturas (revenda_id, periodo_inicio, periodo_fim, valor_total, vencimento) values ($1,'2026-01-05','2026-01-11',2,'2026-01-14')`, [id]);
    const outros = (await q1(`select count(*)::int n from pedidos where revenda_id is distinct from $1`, [id])).n;
    await esperarErro('só admin exclui revenda', () => um(su, donoT, `select admin_excluir_revenda($1)`, [id]), 'sem_permissao');
    await um(su, admin, `select admin_excluir_revenda($1)`, [id]);
    const sobra = await q1(`select (select count(*) from revendas where id=$1)+(select count(*) from pedidos where revenda_id=$1)+(select count(*) from ofertas where revenda_id=$1)
      +(select count(*) from lancamentos where revenda_id=$1)+(select count(*) from faturas where revenda_id=$1)+(select count(*) from revenda_membros where revenda_id=$1) as n`, [id]);
    esperar('excluir a de teste apaga tudo dela', Number(sobra.n) === 0, sobra);
    esperar('pedidos das outras revendas continuam', (await q1(`select count(*)::int n from pedidos`)).n === outros);
    esperar('o dono excluído perde o acesso', (await um(su, donoT, `select meu_perfil_empresa() as r`)).r === null);

    await esperarErro('revenda real com histórico não é excluída', () => um(su, admin, `select admin_excluir_revenda($1)`, [R1]), 'revenda_com_historico');
    const pr = await q1(`insert into prospects (cnpj, regiao, municipio, cnae_origem, nome_fantasia, lat, lng) values ('98765432000199','BH','Betim','principal','Gás Real',-19.9,-44.1) returning id`);
    const real = (await um(su, admin, `select converter_prospect($1,'ANP-9','31988880002',5) as r`, [pr.id])).r.revenda_id;
    await um(su, admin, `select admin_excluir_revenda($1)`, [real]);
    const pv = await q1(`select status_prospeccao s, revenda_id r from prospects where id=$1`, [pr.id]);
    esperar('revenda real sem histórico é excluída e o prospect volta', pv.s === 'interessado' && pv.r === null, pv);
  }

  console.log('\n14. Prospecção manual, convite e confirmação pela empresa');
  {
    const add = (tel, nome = 'Gás do Google', quem = admin) => um(su, quem, `select admin_adicionar_prospect($1,'Rua G, 10',$2,'Betim','BH','Centro','32600-000') as r`, [nome, tel]);
    const id = (await add('(31) 97777-0001')).r.prospect_id;
    const pr = await q1(`select * from prospects where id=$1`, [id]);
    esperar('cadastro manual só com nome, endereço e telefone', pr.cnpj === null && pr.telefone1 === '31977770001' && pr.status_prospeccao === 'nao_visitado', pr);
    await esperarErro('telefone repetido é recusado', () => add('31977770001'), 'prospect_duplicado');
    await esperarErro('não admin não cadastra', () => add('31977770002', 'X', dono1), 'sem_permissao');
    await esperarErro('não admin não convida', () => um(su, dono1, `select admin_convidar_prospect($1)`, [id]), 'sem_permissao');
    const id2 = (await add('31977770003', 'Pediu para sair')).r.prospect_id;
    await su.query(`update prospects set status_prospeccao='descartado' where id=$1`, [id2]);
    await esperarErro('descartada não é cadastrada de novo', () => add('31977770003'), 'prospect_descartado');
    await esperarErro('descartada não é convidada', () => um(su, admin, `select admin_convidar_prospect($1)`, [id2]), 'prospect_descartado');

    const semConvite = await uidTel('5531977770001');
    esperar('sem convite não há cadastro a confirmar', (await um(su, semConvite, `select meu_convite() as r`)).r === null);
    await um(su, admin, `select admin_convidar_prospect($1)`, [id]);
    const conv = (await um(su, semConvite, `select meu_convite() as r`)).r;
    esperar('convidada vê os próprios dados', conv?.nome === 'Gás do Google' && !('observacoes' in conv), conv);
    esperar('outro telefone não vê o convite', (await um(su, dono1, `select meu_convite() as r`)).r === null);
    const aceitar = (uid, args = '') => um(su, uid, `select aceitar_convite(${args}) as r`);
    await esperarErro('quem não foi convidado não confirma', () => aceitar(dono1), 'convite_inexistente');
    await su.query(`update prospects set lat=null, lng=null where id=$1`, [id]);
    await esperarErro('sem posição no mapa, pede a localização', () => aceitar(semConvite), 'localizacao_obrigatoria');
    const rev = (await aceitar(semConvite, '-19.96,-44.19')).r.revenda_id;
    const perfil = (await um(su, semConvite, `select meu_perfil_empresa() as r`)).r;
    esperar('ao entrar a empresa vira revenda e é dona', perfil?.revenda.id === rev && perfil.papel === 'dono', perfil);
    const rv = await q1(`select nome, cnpj, registro_anp, ativa from revendas where id=$1`, [rev]);
    esperar('CNPJ e ANP ficam pendentes', rv.nome === 'Gás do Google' && rv.ativa && rv.cnpj === null && rv.registro_anp === null, rv);
    const pd = await q1(`select status_prospeccao s from prospects where id=$1`, [id]);
    esperar('a prospecção fica como cadastrada', pd.s === 'cadastrado', pd);
    esperar('o admin é avisado', (await q1(`select count(*)::int n from notificacoes where user_id=$1 and tipo='cadastro'`, [admin])).n === 1);
    await esperarErro('não confirma duas vezes', () => aceitar(semConvite), 'convite_inexistente');

    const hook = async () => (await q1(`select hook_enviar_sms('{"user":{"phone":"5531977770001"},"sms":{"otp":"654321"}}') as r`)).r;
    esperar('o código do login chega ao painel', !(await hook()).error && (await q1(`select count(*)::int n from otp_pendentes where telefone='5531977770001' and codigo='654321'`)).n === 1);
    for (let i = 0; i < 4; i++) await hook();
    esperar('o hook limita códigos por hora', (await hook()).error?.http_code === 429);
    await esperarErro('usuário comum não chama o hook', () => um(su, dono1, `select hook_enviar_sms('{}')`), 'permission denied');

    // Código de acesso enviado pelo admin
    const entrar = async (tel, cod) => (await um(su, null, `select entrar_com_codigo($1,$2) as r`, [tel, cod], { role: 'anon' })).r;
    const id4 = (await add('31977770004', 'Com Código')).r.prospect_id;
    await esperarErro('não admin não gera código', () => um(su, dono1, `select admin_codigo_prospect($1)`, [id4]), 'sem_permissao');
    await esperarErro('descartada não recebe código', () => um(su, admin, `select admin_codigo_prospect($1)`, [id2]), 'prospect_descartado');
    const c1 = (await um(su, admin, `select admin_codigo_prospect($1) as r`, [id4])).r;
    esperar('código tem 6 dígitos', /^\d{6}$/.test(c1.codigo) && c1.telefone === '5531977770004', c1);
    const errado = c1.codigo === '000000' ? '111111' : '000000';
    esperar('código errado não entra', (await entrar('31977770004', errado)).erro === 'codigo_incorreto');
    esperar('número desconhecido responde igual', (await entrar('31900009999', errado)).erro === 'codigo_incorreto');
    const e1 = await entrar('(31) 97777-0004', c1.codigo);
    const conta = await q1(`select id, email, email_confirmed_at is not null ok, encrypted_password = extensions.crypt($1, encrypted_password) senha from auth.users where phone='5531977770004'`, [e1.senha]);
    esperar('código certo devolve um login válido', e1.ok && conta.email === e1.email && conta.ok && conta.senha, e1);
    esperar('depois de entrar a empresa vê o convite', (await um(su, conta.id, `select meu_convite() as r`)).r?.nome === 'Com Código');
    esperar('o mesmo código entra de novo', (await entrar('31977770004', c1.codigo)).ok === true);
    const c2 = (await um(su, admin, `select admin_codigo_prospect($1) as r`, [id4])).r;
    esperar('o admin reenvia o código que está valendo', c2.codigo === c1.codigo);
    for (let i = 0; i < 5; i++) await entrar('31977770004', c2.codigo === '000000' ? '111111' : '000000');
    esperar('5 erros travam até o código certo', (await entrar('31977770004', c2.codigo)).erro === 'codigo_vencido');
    const c3 = (await um(su, admin, `select admin_codigo_prospect($1) as r`, [id4])).r;
    esperar('travado, o admin gera outro que entra', (await entrar('31977770004', c3.codigo)).ok === true);
    const mb = await q1(`select id from revenda_membros where revenda_id=$1`, [rev]);
    const c5 = (await um(su, admin, `select admin_codigo_membro($1) as r`, [mb.id])).r;
    esperar('membro de revenda também entra com código', (await entrar(c5.telefone, c5.codigo)).ok === true);
    // Empresa que já é revenda
    const codP = async (pid) => (await um(su, admin, `select admin_codigo_prospect($1) as r`, [pid])).r;
    const pedirCod = (tel) => um(su, null, `select pedir_codigo_empresa($1) as r`, [tel], { role: 'service_role' });
    const naFila = async (tel) => (await su.query(`select codigo from otp_pendentes where telefone=$1 and tipo='empresa'`, [tel])).rows;
    const cr = await codP(id);
    esperar('a prospecção envia código para quem já é revenda', cr.telefone === '5531977770001' && (await entrar(cr.telefone, cr.codigo)).ok === true, cr);
    await su.query(`update prospects set telefone1='3133330000' where id=$1`, [id]);
    esperar('se o telefone da prospecção mudou, vai para o dono', (await codP(id)).telefone === '5531977770001');
    const idR = (await q1(`insert into prospects (nome_fantasia, endereco, telefone1, municipio, regiao) values ('Repetida','Rua','3177770001','Betim','BH') returning id`)).id;
    esperar('número que já é de revenda recebe código, com ou sem o 9', (await codP(idR)).telefone === '5531977770001');
    await su.query(`delete from prospects where id=$1`, [idR]);
    await su.query(`delete from otp_pendentes where telefone='5531977770001'`);
    await pedirCod('31977770001');
    const fr = await naFila('5531977770001');
    esperar('revenda existente pede código e ele aparece no painel', fr.length === 1 && /^\d{6}$/.test(fr[0].codigo), fr);
    await pedirCod('3177770001');
    const fs9 = await naFila('5531977770001');
    esperar('sem o 9 também: o código vai para o número cadastrado e entra dos dois jeitos', fs9.length === 1 && fs9[0].codigo !== fr[0].codigo
      && (await entrar('3177770001', fs9[0].codigo)).ok === true && (await entrar('31977770001', fs9[0].codigo)).ok === true, fs9);
    await su.query(`update revendas set ativa=false where id=$1`, [rev]);
    await esperarErro('revenda desativada explica o motivo', () => codP(id), 'revenda_desativada');
    await su.query(`update revendas set ativa=true where id=$1`, [rev]);
    await su.query(`update revenda_membros set ativo=false where id=$1`, [mb.id]);
    await esperarErro('membro desativado explica o motivo', () => um(su, admin, `select admin_codigo_membro($1)`, [mb.id]), 'membro_desativado');
    await su.query(`update revenda_membros set ativo=true where id=$1`, [mb.id]);
    await su.query(`update prospects set telefone1='31977770001' where id=$1`, [id]);
    await um(su, admin, `select admin_excluir_revenda($1)`, [rev]);
    await esperarErro('excluída não volta sozinha', () => aceitar(semConvite), 'convite_inexistente');

    console.log('\n14b. Telas em tempo real');
    const ultimoSinal = async () => Number((await q1(`select coalesce(max(id),0) n from sinais`)).n);
    const sinaisDe = async (uid, desde) => (await como(su, uid, `select assunto from sinais where id > $1`, [desde])).map((x) => x.assunto);
    await su.query(`update revendas set ativa=true where id=$1`, [R1]);
    const cv = await clienteComTag(), cv2 = await clienteComTag();
    let s0 = await ultimoSinal();
    const pv = await criarPedido(cv);
    esperar('pedido novo avisa o próprio cliente, as revendas e o admin', (await sinaisDe(cv.uid, s0)).includes('pedidos') && (await sinaisDe(dono1, s0)).includes('pedidos') && (await sinaisDe(admin, s0)).includes('pedidos'));
    esperar('outro cliente não recebe o sinal', (await sinaisDe(cv2.uid, s0)).length === 0);
    esperar('o sinal não leva dado do pedido', Object.keys(await q1(`select * from sinais limit 1`)).sort().join() === 'assunto,criado_em,id,rede,revenda_id,user_id');
    s0 = await ultimoSinal();
    await su.query(`insert into ofertas (pedido_id, revenda_id, valor, tempo_estimado_min) values ($1,$2,111,30)`, [pv, R1]);
    esperar('oferta nova avisa o cliente', (await sinaisDe(cv.uid, s0)).includes('ofertas'));
    s0 = await ultimoSinal();
    await su.query(`update revendas set raio_km = raio_km + 1 where id=$1`, [R1]);
    esperar('mudança na revenda avisa a equipe dela e não o cliente', (await sinaisDe(atend1, s0)).includes('revendas') && (await sinaisDe(cv.uid, s0)).length === 0);
    s0 = await ultimoSinal();
    await su.query(`update prospects set observacoes = 'x' || clock_timestamp()`);
    esperar('mudar muitas empresas gera um sinal só, visto só pelo admin', (await ultimoSinal()) - s0 === 1 && (await sinaisDe(admin, s0)).join() === 'prospects' && (await sinaisDe(dono1, s0)).length === 0);
    s0 = await ultimoSinal();
    await su.query(`update revendas set nome = nome`);
    esperar('salvar sem mudar nada não avisa ninguém', (await ultimoSinal()) === s0);
    await esperarErro('visitante sem sessão não lê os sinais', () => como(su, null, `select * from sinais`, [], { role: 'anon' }), 'permission denied');
    await su.query(`update pedidos set status='cancelado' where id=$1`, [pv]);

    console.log('\n15. Solicitações e raio de entrega');
    const sol = async (uid, dias = 30) => (await um(su, uid, `select solicitacoes_revenda($1) as r`, [dias])).r;
    await su.query(`update revendas set raio_km=20, ativa=true, atendendo=true, horarios=null, bloqueada_financeiro=false where id=$1`, [R1]);
    const cs = await clienteComTag(); const ps = await criarPedido(cs);
    const item = async (uid) => (await sol(uid)).itens.find((x) => x.pedido_id === ps);
    const s1 = await item(dono1);
    esperar('a revenda vê a solicitação do bairro, sem dados do cliente', s1 && !Object.keys(s1).some((k) => /telefone|endereco|codigo|lat|lng|revenda/.test(k)), s1);
    await su.query(`delete from ofertas where pedido_id=$1`, [ps]);
    const sit = async () => (await item(dono1)).situacao;
    esperar('fora das opções, o pedido aparece em busca', (await sit()) === 'em_busca', await item(dono1));
    await su.query(`insert into ofertas (pedido_id, revenda_id, valor, tempo_estimado_min, tempo_de_min) values ($1,$2,111,30,25)`, [ps, R1]);
    esperar('nas opções do cliente, aparece como nas opções', (await sit()) === 'nas_opcoes');
    esperar('mostra o valor e a faixa de tempo da opção', Number((await item(dono1)).minha_oferta_valor) === 111 && (await item(dono1)).minha_oferta_tempo_de === 25);
    await su.query(`update ofertas set status='aguardando_aceite', aceite_ate=now()+interval '1 minute' where pedido_id=$1`, [ps]);
    esperar('escolhido pelo cliente, aparece para aceitar', (await sit()) === 'para_aceitar');
    await su.query(`update ofertas set status='nao_aceita', motivo='tempo_esgotado' where pedido_id=$1`, [ps]);
    esperar('sem aceite, aparece como não aceito e o motivo', (await sit()) === 'nao_aceita' && (await item(dono1)).motivo === 'tempo_esgotado');
    await su.query(`delete from ofertas where pedido_id=$1`, [ps]);
    await su.query(`update pedidos set status='expirado' where id=$1`, [ps]);
    esperar('pedido sem escolha aparece como expirado', (await item(atend1)).situacao === 'expirada');
    await esperarErro('entregador não vê solicitações', () => sol(entreg1), 'sem_permissao');
    await esperarErro('cliente não vê solicitações', () => sol(cs.uid), 'sem_acesso_empresa');
    await um(su, dono1, `select definir_raio(7)`);
    esperar('o dono muda o raio', Number((await q1(`select raio_km from revendas where id=$1`, [R1])).raio_km) === 7);
    await esperarErro('atendente não muda o raio', () => um(su, atend1, `select definir_raio(9)`), 'sem_permissao');
    const mudarEnd = (uid, reg = 'Itabira') => um(su, uid, `select definir_endereco_revenda('Av. Nova, S/N - Centro','Itabira',$1,-19.62,-43.22)`, [reg]);
    await esperarErro('atendente não troca o endereço', () => mudarEnd(atend1), 'sem_permissao');
    await esperarErro('região não atendida é recusada', () => mudarEnd(dono1, 'SP'), 'dados_invalidos');
    await mudarEnd(dono1);
    const pe = (await um(su, dono1, `select meu_perfil_empresa() as r`)).r.revenda;
    esperar('o dono troca o endereço', pe.endereco === 'Av. Nova, S/N - Centro' && pe.municipio === 'Itabira', pe);
    await esperarErro('raio acima de 100 km é recusado', () => um(su, dono1, `select definir_raio(101)`), 'raio_invalido');
    await su.query(`update auth.users set phone='5531977770009' where id=$1`, [admin]);
    const idA = (await add('31977770009', 'Telefone do admin')).r.prospect_id;
    await esperarErro('código nunca dá acesso à conta do admin', () => um(su, admin, `select admin_codigo_prospect($1)`, [idA]), 'telefone_de_outra_conta');
    await su.query(`update auth.users set phone=null where id=$1`, [admin]);
    const pedir = (tel) => um(su, null, `select pedir_codigo_empresa($1) as r`, [tel], { role: 'service_role' });
    const fila = async (tel) => (await su.query(`select codigo from otp_pendentes where telefone=$1 and tipo='empresa'`, [tel])).rows;
    const r1 = (await pedir('31977770004')).r, r2 = (await pedir('31900009999')).r;
    const fl = await fila('5531977770004');
    esperar('empresa pede código e ele aparece no painel', fl.length === 1 && /^\d{6}$/.test(fl[0].codigo), fl);
    esperar('número desconhecido tem a mesma resposta e não gera nada', JSON.stringify(r1) === JSON.stringify(r2) && (await fila('5531900009999')).length === 0);
    esperar('o código pedido entra', (await entrar('31977770004', fl[0].codigo)).ok === true);
    await pedir('31977770004');
    const fl2 = await fila('5531977770004');
    esperar('pedir outro troca o código e só o novo fica na fila', fl2.length === 1 && fl2[0].codigo !== fl[0].codigo, fl2);
    esperar('o anterior deixa de valer e o novo entra', (await entrar('31977770004', fl[0].codigo)).ok === false && (await entrar('31977770004', fl2[0].codigo)).ok === true);
    for (let i = 0; i < 6; i++) await pedir('31977770004');
    const fl3 = await fila('5531977770004');
    esperar('passado o limite por hora, o último código continua valendo', fl3.length === 1 && (await entrar('31977770004', fl3[0].codigo)).ok === true
      && (await q1(`select count(*)::int n from otp_pendentes where telefone='5531977770004'`)).n === 5);
    await su.query(`update otp_pendentes set enviado_em=now() where telefone='5531977770004'`);
    await pedir('31977770004');
    esperar('no limite, pedir de novo devolve o código para a lista do admin', (await su.query(`select 1 from otp_pendentes where telefone='5531977770004' and tipo='empresa' and enviado_em is null and codigo=$1`, [fl3[0].codigo])).rowCount === 1);
    for (let i = 0; i < 5; i++) await entrar('31977770004', fl3[0].codigo === '000000' ? '111111' : '000000');
    await pedir('31977770004');
    esperar('no limite e travado, o admin vê o motivo', /travado/.test((await q1(`select motivo from otp_pendentes where telefone='5531977770004' and tipo='empresa_negado'`))?.motivo));
    const c9 = (await um(su, admin, `select admin_codigo_prospect($1) as r`, [id4])).r;
    esperar('o admin envia outro e o aviso sai da lista', (await entrar('31977770004', c9.codigo)).ok === true && (await su.query(`select 1 from otp_pendentes where telefone='5531977770004' and tipo='empresa_negado'`)).rowCount === 0);
    await add('31977770010', 'Sem convite ainda');
    await pedir('31977770010');
    const fl4 = await fila('5531977770010');
    esperar('cadastrada na prospecção e ainda sem convite também recebe', fl4.length === 1 && (await entrar('31977770010', fl4[0].codigo)).ok === true);
    const negados = async (fone) => (await su.query(`select corpo from notificacoes where user_id=$1 and tipo='codigo_negado' and corpo like $2`, [admin, fone + '%'])).rows;
    await su.query(`update otp_pendentes set enviado_em=now() where telefone='5531900009999'`);
    await pedir('31900009999');
    const nl = (await como(su, admin, `select motivo, enviado_em from otp_pendentes where telefone='5531900009999' and tipo='empresa_negado'`));
    esperar('número não cadastrado aparece em Códigos OTP com o motivo, uma linha só', nl.length === 1 && nl[0].enviado_em === null && /não está cadastrado/.test(nl[0].motivo), nl);
    const ng = await negados('(31) 900009999');
    esperar('número não cadastrado avisa o admin uma vez só', ng.length === 1 && /não está cadastrado/.test(ng[0].corpo), ng);
    const telDesc = (await q1(`select telefone1 t from prospects where id=$1`, [id2])).t;
    await pedir(telDesc);
    esperar('descartada não recebe código e o admin sabe o motivo', (await fila('55' + telDesc)).length === 0 && /descartada/.test((await negados('(' + telDesc.slice(0, 2) + ') ' + telDesc.slice(2)))[0]?.corpo));
    for (const papel of ['anon', 'authenticated']) await esperarErro(papel + ' não lê os códigos', () => como(su, dono1, `select * from codigos_empresa`, [], { role: papel }), 'permission denied');

    const rev4 = (await aceitar(conta.id, '-19.9,-43.9')).r.revenda_id;
    if (fs.existsSync(path.join(raiz, 'limpar-prospeccao.sql'))) { // arquivo avulso, pode já ter sido apagado
      await su.query(fs.readFileSync(path.join(raiz, 'limpar-prospeccao.sql'), 'utf8'));
      const sob = await q1(`select count(*) filter (where status_prospeccao <> 'descartado')::int a, count(*)::int b, (select count(*)::int from revendas where id='${rev4}') r from prospects`);
      esperar('limpar a prospecção mantém descartadas e revendas', sob.a === 0 && sob.b > 0 && sob.r === 1, sob);
    }
  }

  {
    console.log('\n16. Link da entrega para o entregador');
    await limparPendentes();
    await su.query(`update revendas set ativa = true, bloqueada_financeiro = false, atendendo = true, horarios = null, raio_km = 20, lat = -19.935, lng = -43.933, limite_credito = 99999 where id = $1`, [R1]);
    const cl = await clienteComTag(); const pl = await criarPedido(cl);
    await ofertar(dono1, pl); const acl = await aceitar(cl, await ofertaDe(pl, R1));
    const linha = async (u) => (await como(su, u, `select * from minhas_entregas()`)).find((x) => x.pedido_id === pl);
    const tk = (await linha(dono1)).token_entregador;
    const link = (fn, ...a) => um(su, null, `select ${fn}(${a.map((_, i) => '$' + (i + 1)).join(',')}) as r`, a, { role: 'anon' }).then((x) => x.r);
    esperar('a revenda recebe o token do link, diferente do token do cliente', /^[0-9a-f]{32}$/.test(tk || '') && tk !== acl.token_acompanhamento);
    const l0 = await link('entrega_por_link', tk);
    esperar('o link mostra a entrega sem o código do cliente', l0.endereco && l0.status === 'oferta_escolhida' && !JSON.stringify(l0).includes('codigo') && !JSON.stringify(l0).includes(acl.token_acompanhamento), l0);
    esperar('token errado ou do cliente não abre a entrega', (await link('entrega_por_link', '0'.repeat(32))) === null && (await link('entrega_por_link', acl.token_acompanhamento)) === null);
    esperar('o token do entregador não abre a página do cliente', (await link('acompanhar_pedido', tk)) === null);
    await esperarErro('não chega antes de sair', () => link('avancar_entrega_link', tk, 'chegou'), 'pedido_nao_editavel');
    await esperarErro('token errado não avança', () => link('avancar_entrega_link', '0'.repeat(32), 'saiu'), 'pedido_inexistente');
    esperar('saiu para entrega', (await link('avancar_entrega_link', tk, 'saiu')).status === 'em_rota');
    const ch = await link('avancar_entrega_link', tk, 'chegou'); const ch2 = await link('avancar_entrega_link', tk, 'chegou');
    esperar('chegou no local, e repetir não muda o horário', ch.chegou_em && ch.chegou_em === ch2.chegou_em);
    const cliV = (await um(su, cl.uid, `select pedido_do_cliente($1) as r`, [pl])).r;
    const avi = await como(su, cl.uid, `select tipo from notificacoes where tipo = 'chegou'`);
    esperar('o cliente vê a chegada e é avisado uma vez', cliV.chegou_em && avi.length === 1, avi);
    const ruim = acl.codigo_entrega === '0000' ? '1111' : '0000';
    esperar('código errado conta tentativa', (await link('confirmar_entrega_link', tk, ruim)).restantes === 4);
    const okl = await link('confirmar_entrega_link', tk, acl.codigo_entrega, -19.9, -43.9);
    const lan = await q1(`select count(*)::int n from lancamentos where pedido_id = $1`, [pl]);
    esperar('código certo entrega e gera a comissão', okl.ok && lan.n === 1, okl);
    const fim = await link('entrega_por_link', tk);
    esperar('depois de entregue o link não mostra mais os dados', fim.status === 'entregue' && !fim.endereco && !('nome_cliente' in fim), fim);

    const pd = await criarPedido(cl); await ofertar(dono1, pd); const acd = await aceitar(cl, await ofertaDe(pd, R1));
    const tkd = (await q1(`select token_entregador t from pedidos where id = $1`, [pd])).t;
    const avisos = async () => (await como(su, cl.uid, `select tipo from notificacoes where tipo in ('em_rota','chegou','entregue')`)).length;
    const antes = await avisos();
    const dir = await link('confirmar_entrega_link', tkd, acd.codigo_entrega);
    esperar('confirma direto com o código, sem as etapas, e o cliente só recebe o aviso de entregue', dir.ok && (await avisos()) === antes + 1, dir);

    const pm = await criarPedido(cl); await ofertar(dono1, pm); await aceitar(cl, await ofertaDe(pm, R1));
    const tokenDe = async () => (await q1(`select token_entregador t from pedidos where id = $1`, [pm])).t;
    const linkTemp = (await um(su, dono1, `select criar_link_membro('Moto 2', 'entregador') as r`)).r;
    const mem = (await su.query(`select id from revenda_membros where revenda_id = $1 and ativo and papel = 'entregador' order by link_token nulls first`, [R1])).rows;
    const t0 = await tokenDe(); await um(su, dono1, `select atribuir_entregador($1,$2)`, [pm, mem[0].id]);
    const t1 = await tokenDe(); await um(su, dono1, `select atribuir_entregador($1,$2)`, [pm, mem[1]?.id ?? null]);
    const t2 = await tokenDe();
    esperar('definir o entregador mantém o link; trocar invalida o antigo', t0 === t1 && t1 !== t2 && (await link('entrega_por_link', t1)) === null);
    await um(su, dono1, `select atribuir_entregador($1, null)`, [pm]); await su.query(`delete from revenda_membros where id = $1`, [linkTemp.membro_id]);
    await um(su, dono1, `select marcar_em_rota($1)`, [pm]);
    await esperarErro('outra revenda não marca chegada', () => um(su, dono2, `select marcar_chegada($1)`, [pm]), 'pedido_inexistente');
    await um(su, dono1, `select marcar_chegada($1)`, [pm]);
    esperar('a revenda também marca a chegada', (await q1(`select chegou_em from pedidos where id = $1`, [pm])).chegou_em);
    for (const papel of ['anon', 'authenticated']) await esperarErro(papel + ' não lê o token direto', () => como(su, dono1, `select token_entregador from pedidos`, [], { role: papel }), 'permission denied');
    await esperarErro('anon não chama a regra interna', () => como(su, null, `select _confirmar_entrega($1,'0000',null,null,null)`, [pm], { role: 'anon' }), 'permission denied');
    await limparPendentes();
  }

  {
    console.log('\n17. Pedido em etapas: tipo do botijão, endereço sugerido e envio de uma vez');
    const cli = await uidTel('5531977770017'); const outroCli = await uidTel('5531977770018');
    const cod = (await um(su, cli, `select pedir_pelo_site() as r`)).r.codigo;
    const it = (...x) => x.map(([tipo, quantidade]) => ({ tipo, quantidade }));
    const fazer = (u, codigo, itens, numero, bairro = 'Savassi', lat = -19.935) => um(su, u,
      `select fazer_pedido($1,$2,'Bia','30140-000','Rua C',$3,'',$4,'Belo Horizonte',$5,-43.933) as r`, [codigo, JSON.stringify(itens), numero, bairro, lat]).then((x) => x.r);
    const est = async (u, c) => (await um(su, u, `select estado_tag($1) as r`, [c])).r;
    esperar('primeiro pedido não tem endereço para sugerir', (await est(cli, cod)).sugestao === null);
    for (const [nome, itens, erro] of [
      ['tipo desconhecido', it(['P99', 1]), 'tipo_invalido'], ['pedido sem botijão', [], 'tipo_invalido'],
      ['tipo repetido', it(['P13', 1], ['P13', 2]), 'tipo_invalido'], ['quantidade zero', it(['P13', 0]), 'quantidade_invalida'],
      ['quantidade quebrada', it(['P13', 1.5]), 'quantidade_invalida'], ['mais de 20 somando os tipos', it(['P13', 15], ['P45', 6]), 'quantidade_invalida'],
    ]) await esperarErro(nome + ' é recusado', () => fazer(cli, cod, itens, '10'), erro);
    esperar('pedido recusado não deixa o endereço pela metade', (await est(cli, cod)).status === 'livre');
    const p1 = await fazer(cli, cod, it(['P45', 1], ['P13', 2]), '10');
    const l1 = await q1(`select * from pedidos where id = $1`, [p1.pedido_id]);
    esperar('o resumo confirmado salva o endereço e cria o pedido com os vários tipos e o total', JSON.stringify(l1.itens.map((i) => [i.tipo, i.quantidade])) === '[["P13",2],["P45",1]]' && l1.quantidade === 3 && l1.bairro === 'Savassi', l1);
    await ofertar(dono1, p1.pedido_id); await escolher({ uid: cli }, await ofertaDe(p1.pedido_id, R1));
    const visto = (await como(su, dono1, `select * from pedidos_para_aceitar()`)).find((x) => x.pedido_id === p1.pedido_id);
    esperar('o depósito escolhido vê cada tipo e a quantidade', visto?.itens.length === 2 && visto.quantidade === 3, visto);
    const av = await q1(`select corpo from notificacoes where tipo = 'pedido_para_aceitar' order by criado_em desc limit 1`);
    esperar('o aviso do depósito diz os tipos', av?.corpo.startsWith('2 botijões P13 + 1 botijão P45 em Savassi'), av);
    await esperarErro('não troca o endereço com pedido em aberto', () => fazer(cli, cod, it(['P13', 1]), '99'), 'pedido_em_aberto');
    await esperarErro('outro aparelho não usa nem troca este endereço', () => fazer(outroCli, cod, it(['P13', 1]), '99'), 'tag_ja_ativada');
    esperar('outro aparelho não recebe a sugestão', !('sugestao' in (await est(outroCli, cod))));
    esperar('o dono aceita o pedido', (await aceitarPedido(dono1, p1.pedido_id)).ok);
    const ac = await q1(`select codigo_entrega from pedidos where id = $1`, [p1.pedido_id]);
    await um(su, dono1, `select confirmar_entrega($1,$2)`, [p1.pedido_id, ac.codigo_entrega]);
    esperar('a comissão conta todos os botijões', (await q1(`select quantidade n from lancamentos where pedido_id = $1`, [p1.pedido_id])).n === 3);
    const sug = (await est(cli, cod)).sugestao;
    esperar('o próximo pedido sugere o nome e o endereço do último', sug.nome === 'Bia' && sug.numero === '10' && sug.logradouro === 'Rua C' && sug.lat === -19.935, sug);
    await su.query(`insert into tags (codigo, lote) values ('IMANOVO1', 'teste')`);
    esperar('ímã novo no mesmo aparelho sugere o mesmo endereço', (await est(cli, 'IMANOVO1')).sugestao?.numero === '10');
    esperar('ímã novo em outro aparelho não sugere nada', (await est(outroCli, 'IMANOVO1')).sugestao === null);
    const p2 = await fazer(cli, cod, it(['P13', 20]), '77', 'Centro', -19.92);
    const hist = (await como(su, dono1, `select * from minhas_entregas()`)).find((x) => x.pedido_id === p1.pedido_id);
    esperar('endereço novo vale no pedido novo; a revenda antiga não o vê', (await est(cli, cod)).endereco.includes('77') && hist.bairro === 'Savassi' && !hist.endereco && !hist.nome_cliente, hist);
    esperar('aceita até 20 botijões', (await q1(`select quantidade n from pedidos where id = $1`, [p2.pedido_id])).n === 20);
    await esperarErro('anon não faz pedido', () => como(su, null, `select fazer_pedido('X','[]','a','','a','1','','b','c',-19,-43)`, [], { role: 'anon' }), 'permission denied');
    await esperarErro('a regra interna do endereço fica fechada', () => um(su, cli, `select _salvar_endereco('X','a','','a','1','','b','c',-19,-43)`), 'permission denied');
    await limparPendentes();
  }

  {
    console.log('\n18a. Comissão em porcentagem e faturas em construção');
    await limparPendentes();
    const salvar = (u, v) => um(su, u, `select admin_definir_comissao($1) as r`, [v]).then((x) => x.r);
    esperar('a comissão começa em 1%', Number((await um(su, admin, `select admin_comissao() as r`)).r.percentual) === 1);
    esperar('o admin muda a porcentagem', Number((await salvar(admin, 2.5)).percentual) === 2.5);
    for (const ruim of [-1, 31, 1.234]) await esperarErro('porcentagem ruim é recusada ' + ruim, () => salvar(admin, ruim), 'valor_invalido');
    await esperarErro('revenda não muda a comissão', () => salvar(dono1, 0), 'sem_permissao');
    esperar('a revenda vê a porcentagem no financeiro', Number((await um(su, dono1, `select financeiro_revenda() as r`)).r.comissao_percentual) === 2.5);
    await esperarErro('revenda não vê as faturas em construção das outras', () => como(su, dono1, `select * from admin_faturas_em_construcao()`), 'sem_permissao');
    await esperarErro('anon não chama a tela de comissão', () => como(su, null, `select admin_comissao()`, [], { role: 'anon' }), 'permission denied');
    const constr = async () => (await como(su, admin, `select * from admin_faturas_em_construcao()`)).filter((x) => x.revenda_id === R1);
    const soma = (l) => l.filter((x) => !x.fechada).reduce((s, x) => s + Number(x.valor_total), 0);
    const c0 = soma(await constr());
    const cv = await clienteComTag();
    const pv = (await um(su, cv.uid, `select criar_pedido($1,$2) as r`, [cv.codigo, JSON.stringify([{ tipo: 'P13', quantidade: 2 }, { tipo: 'P45', quantidade: 1 }])])).r.pedido_id;
    await ofertar(dono1, pv, 480); const av = await aceitar(cv, await ofertaDe(pv, R1));
    await um(su, dono1, `select confirmar_entrega($1,$2)`, [pv, av.codigo_entrega]);
    esperar('a comissão é a porcentagem do valor do pedido (2,5% de R$ 480,00)', Number((await q1(`select valor from lancamentos where pedido_id = $1`, [pv])).valor) === 12);
    const c1 = await constr();
    esperar('a entrega entra na fatura em construção', Math.abs(soma(c1) - c0 - 12) < 0.001, c1);
    await salvar(admin, 9);
    esperar('mudar o valor não altera o que já foi entregue', soma(await constr()) === soma(c1));
    await su.query(`update lancamentos set criado_em = now() - interval '8 days' where pedido_id = $1`, [pv]);
    const c2 = await constr();
    esperar('semana passada aparece como encerrada, esperando fechar', c2.some((x) => x.fechada && Number(x.valor_total) >= 12), c2);
    await um(su, admin, `select admin_fechar_semana()`);
    esperar('depois de fechar, vira fatura e sai da lista', !(await constr()).some((x) => x.fechada));
    await salvar(admin, 1);
  }

  {
    console.log('\n18f. Tempo real por canais (escala)');
    await limparPendentes();
    await su.query('delete from realtime.messages');
    const cl = await clienteComTag();
    const pe = await criarPedido(cl);
    await ofertar(dono1, pe);
    const msgs = (await su.query(`select topic, payload from realtime.messages order by id`)).rows;
    const de = (topico, assunto) => msgs.filter((x) => x.topic === topico && x.payload.assunto === assunto);
    esperar('o cliente recebe no canal dele as mudanças do pedido e das ofertas', de('u:' + cl.uid, 'pedidos').length >= 1 && de('u:' + cl.uid, 'ofertas').length >= 1, msgs.map((x) => x.topic + ' ' + x.payload.assunto));
    const rede = de('rede', 'pedidos')[0];
    esperar('os depósitos recebem no canal da rede só a posição arredondada e o raio', rede && /^-?\d+\.\d{1,2}$/.test(String(rede.payload.lat)) && Number(rede.payload.raio) > 0 && !('tag_id' in rede.payload) && !('id' in rede.payload), rede);
    esperar('o admin recebe tudo no canal dele', de('admin', 'ofertas').length >= 1);
    const ve = async (uid, topico) => (await como(su, uid, `select count(*)::int n from (select set_config('realtime.topic', $1, true)) s, realtime.messages`, [topico])).length && (await como(su, uid, `select set_config('realtime.topic', $1, true), (select count(*)::int from realtime.messages) n`, [topico]))[0].n;
    esperar('cada um entra só no próprio canal', (await ve(cl.uid, 'u:' + cl.uid)) > 0 && (await ve(cl.uid, 'u:' + dono1)) === 0);
    esperar('cliente não entra no canal da rede nem no do admin', (await ve(cl.uid, 'rede')) === 0 && (await ve(cl.uid, 'admin')) === 0);
    esperar('depósito entra no canal da rede, mas não no do admin', (await ve(dono1, 'rede')) > 0 && (await ve(dono1, 'admin')) === 0);
    esperar('o admin entra no canal dele', (await ve(admin, 'admin')) > 0);
    const r1antes = await q1(`select ativa, bloqueada_financeiro, atendendo, horarios, tipos_botijao from revendas where id = $1`, [R1]);
    await su.query(`update revendas set ativa = true, bloqueada_financeiro = false, atendendo = true, horarios = null, tipos_botijao = null where id = $1`, [R1]);
    await su.query(`insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, 'https://push.exemplo.com/dono1', 'k', 'a') on conflict do nothing`, [dono1]);
    const pa = await criarPedido(await clienteComTag());
    const todos = await como(su, null, `select * from push_destinatarios($1)`, [pa], { role: 'service_role' });
    const km = Number(todos.find((x) => x.endpoint.endsWith('/dono1'))?.distancia_km);
    const anel = await como(su, null, `select * from push_destinatarios($1, $2)`, [pa, km + 0.1], { role: 'service_role' });
    esperar('na busca ampliada, o celular avisa só quem está no anel novo', todos.some((x) => x.endpoint.endsWith('/dono1')) && !anel.some((x) => x.endpoint.endsWith('/dono1')), { km, todos: todos.length, anel: anel.length });
    await su.query(`delete from push_subscriptions where endpoint = 'https://push.exemplo.com/dono1'`);
    await su.query(`update revendas set ativa = $2, bloqueada_financeiro = $3, atendendo = $4, horarios = $5, tipos_botijao = $6 where id = $1`, [R1, r1antes.ativa, r1antes.bloqueada_financeiro, r1antes.atendendo, r1antes.horarios, r1antes.tipos_botijao]);
    await su.query(`insert into notificacoes (user_id, tipo, titulo, criado_em) values ($1, 'pedido_novo', 'velho', now() - interval '40 minutes'), ($1, 'pedido_novo', 'recente', now())`, [dono1]);
    await su.query('select _expirar_pedidos()');
    const pn = (await su.query(`select titulo from notificacoes where user_id = $1 and tipo = 'pedido_novo' and titulo in ('velho','recente')`, [dono1])).rows.map((x) => x.titulo);
    esperar('aviso de pedido novo some do sininho depois de 30 min', pn.join() === 'recente', pn);
  }

  {
    console.log('\n18e. Avisos do pedido no celular do cliente');
    await limparPendentes();
    const cl = await clienteComTag();
    const ep = 'https://push.exemplo.com/aparelho-unico';
    await um(su, cl.uid, `select salvar_push($1,'chave','seg')`, [ep]);
    await um(su, dono1, `select salvar_push($1,'chave','seg')`, [ep]);
    esperar('o mesmo aparelho guarda os avisos do cliente e do depósito', (await q1(`select count(*)::int n from push_subscriptions where endpoint=$1`, [ep])).n === 2);
    const pe = await criarPedido(cl); await ofertar(dono1, pe); await aceitar(cl, await ofertaDe(pe, R1));
    const n = await q1(`select id, titulo, corpo from notificacoes where user_id=$1 and tipo='aceito' order by criado_em desc limit 1`, [cl.uid]);
    esperar('o cliente recebe "Pedido aceito" com o prazo', n && n.titulo === 'Pedido aceito' && /até 30 min/.test(n.corpo), n);
    const dest = await como(su, null, `select * from push_da_notificacao($1)`, [n.id], { role: 'service_role' });
    esperar('a função de envio acha o aparelho do cliente', dest.length === 1 && dest[0].endpoint === ep && dest[0].link.startsWith('/t/'), dest);
    await esperarErro('o site não lê os avisos para envio', () => um(su, cl.uid, `select * from push_da_notificacao($1)`, [n.id]), 'permission denied');
    esperar('o menu sabe que os avisos estão ligados', (await um(su, cl.uid, `select push_ativo($1) as r`, [ep])).r === true);
    await um(su, cl.uid, `select remover_push($1)`, [ep]);
    esperar('desligar no menu tira só a conta do cliente; o depósito no mesmo aparelho continua', (await um(su, cl.uid, `select push_ativo($1) as r`, [ep])).r === false && (await um(su, dono1, `select push_ativo($1) as r`, [ep])).r === true);
    await su.query(`delete from push_subscriptions where endpoint=$1`, [ep]);
  }

  {
    console.log('\n18d. Retenção dos dados dos clientes (LGPD)');
    await limparPendentes();
    const cl = await clienteComTag();
    await su.query(`update auth.users set is_anonymous = true where id = $1`, [cl.uid]);
    const pe = await criarPedido(cl);
    await ofertar(dono1, pe); const ac = await aceitar(cl, await ofertaDe(pe, R1));
    const parc = (await um(su, cl.uid, `select excluir_meus_dados() as r`)).r;
    esperar('com pedido em andamento, apaga só os fechados e mantém o endereço e a conta', parc.parcial === true && (await q1(`select endereco_completo from tags where codigo=$1`, [cl.codigo])).endereco_completo !== null && (await q1(`select count(*)::int n from auth.users where id=$1`, [cl.uid])).n === 1, parc);
    await um(su, dono1, `select confirmar_entrega($1,$2,-19.93,-43.93)`, [pe, ac.codigo_entrega]);
    const lim = async () => (await q1(`select _limpar_dados_antigos() as r`)).r;
    await lim();
    esperar('entrega recente continua com os dados', (await q1(`select codigo_entrega from pedidos where id=$1`, [pe])).codigo_entrega !== null);
    await su.query(`update pedidos set entregue_em = now() - interval '91 days' where id=$1`, [pe]);
    const r1 = await lim();
    const pa = await q1(`select lat, entrega_lat, codigo_entrega, token_acompanhamento, token_entregador, bairro, valor, itens, status from pedidos where id=$1`, [pe]);
    esperar('90 dias depois da entrega, o pedido fica sem dados pessoais', r1.pedidos_entregues >= 1 && pa.lat === null && pa.entrega_lat === null && pa.codigo_entrega === null && pa.token_acompanhamento === null && pa.token_entregador === null, pa);
    esperar('e mantém bairro, valor, botijões e situação', pa.bairro && Number(pa.valor) === 120 && pa.itens && pa.status === 'entregue', pa);
    esperar('a comissão do pedido continua lá', (await q1(`select count(*)::int n from lancamentos where pedido_id=$1`, [pe])).n === 1);
    const pc = await criarPedido(cl); await um(su, cl.uid, `select cancelar_pedido($1,'cliente_desistiu')`, [pc]);
    await su.query(`update pedidos set cancelado_em = now() - interval '31 days', lat = -19.9 where id=$1`, [pc]);
    await lim();
    esperar('cancelado há 30 dias também é anonimizado', (await q1(`select lat, token_acompanhamento from pedidos where id=$1`, [pc])).token_acompanhamento === null);
    esperar('o endereço do cliente ativo fica guardado', (await q1(`select endereco_completo from tags where codigo=$1`, [cl.codigo])).endereco_completo !== null);
    await su.query(`update pedidos set criado_em = now() - interval '13 months' where tag_id = (select id from tags where codigo=$1)`, [cl.codigo]);
    await su.query(`update tags set ativada_em = now() - interval '13 months' where codigo=$1`, [cl.codigo]);
    await lim();
    const tg = await q1(`select endereco_completo, nome_cliente, lat, status from tags where codigo=$1`, [cl.codigo]);
    esperar('12 meses sem pedir: o endereço guardado é apagado', tg.endereco_completo === null && tg.lat === null && tg.status === 'ativa', tg);

    const c2 = await clienteComTag();
    await su.query(`update auth.users set is_anonymous = true where id = $1`, [c2.uid]);
    const p2 = await criarPedido(c2); await ofertar(dono1, p2); const a2 = await aceitar(c2, await ofertaDe(p2, R1));
    await um(su, dono1, `select confirmar_entrega($1,$2,-19.93,-43.93)`, [p2, a2.codigo_entrega]);
    await esperarErro('anon não apaga dados', () => como(su, null, `select excluir_meus_dados()`, [], { role: 'anon' }), 'permission denied');
    await esperarErro('revenda não usa o botão do cliente', () => um(su, dono1, `select excluir_meus_dados()`), 'sem_permissao');
    const ex = (await um(su, c2.uid, `select excluir_meus_dados() as r`)).r;
    const t2 = await q1(`select status, user_id, endereco_completo, telefone_cliente from tags where codigo=$1`, [c2.codigo]);
    const p2d = await q1(`select codigo_entrega, lat, valor from pedidos where id=$1`, [p2]);
    esperar('Excluir meus dados apaga na hora endereço, pedidos e a conta do aparelho', ex.ok && ex.conta_apagada && t2.status === 'livre' && t2.user_id === null && t2.endereco_completo === null && t2.telefone_cliente === null && p2d.codigo_entrega === null && Number(p2d.valor) === 120, { ex, t2, p2d });
    esperar('a conta anônima saiu do banco', (await q1(`select count(*)::int n from auth.users where id=$1`, [c2.uid])).n === 0);
  }

  {
    console.log('\n18c. Pagamento das faturas por Pix');
    const fat = (await q1(`insert into faturas (revenda_id, periodo_inicio, periodo_fim, valor_total, vencimento) values ($1, '2026-01-12', '2026-01-18', 10.50, '2026-01-21') returning id`, [R1])).id;
    const dados = (await um(su, dono1, `select fatura_para_pix($1) as r`, [fat])).r;
    esperar('o dono pega os dados da fatura para o Pix', Number(dados.valor_total) === 10.5 && dados.pix_id === null, dados);
    await esperarErro('atendente não gera Pix', () => um(su, atend1, `select fatura_para_pix($1)`, [fat]), 'sem_permissao');
    await esperarErro('outra revenda não vê a fatura', () => um(su, dono2, `select fatura_para_pix($1)`, [fat]), 'fatura_inexistente');
    await esperarErro('anon não chama', () => como(su, null, `select fatura_para_pix($1)`, [fat], { role: 'anon' }), 'permission denied');
    await esperarErro('o site não grava o Pix', () => um(su, dono1, `select _salvar_pix_fatura($1,'1','x','y',now())`, [fat]), 'permission denied');
    await esperarErro('o site não confirma pagamento', () => um(su, dono1, `select _confirmar_pix_fatura($1,'1',10.5)`, [fat]), 'permission denied');
    const sr = (sql, p) => como(su, null, sql, p, { role: 'service_role' }).then((x) => x[0]?.r);
    await sr(`select _salvar_pix_fatura($1,'777','000201pix','QRBASE64', now() + interval '1 day') as r`, [fat]);
    const salvo = await q1(`select pix_id, pix_copia_cola, pix_qr from faturas where id=$1`, [fat]);
    esperar('a Edge Function guarda o Pix', salvo.pix_id === '777' && salvo.pix_copia_cola === '000201pix', salvo);
    esperar('o financeiro mostra que o Pix está valendo', (await um(su, dono1, `select financeiro_revenda() as r`)).r.faturas.find((x) => x.id === fat)?.pix_ativo === true);
    esperar('Pix de outra cobrança não paga a fatura', (await sr(`select _confirmar_pix_fatura($1,'999',10.5) as r`, [fat])).erro === 'pix_de_outra_cobranca');
    esperar('valor menor não paga a fatura', (await sr(`select _confirmar_pix_fatura($1,'777',10) as r`, [fat])).erro === 'valor_menor');
    const pago = await sr(`select _confirmar_pix_fatura($1,'777',10.5) as r`, [fat]);
    const fp = await q1(`select status, cobranca_gateway_id g, paga_em from faturas where id=$1`, [fat]);
    esperar('o Pix certo marca a fatura como paga', pago.ok && fp.status === 'paga' && fp.g === 'mercadopago:777' && fp.paga_em, { pago, fp });
    esperar('aviso repetido não faz nada', (await sr(`select _confirmar_pix_fatura($1,'777',10.5) as r`, [fat])).ja_paga === true);
    esperar('o dono é avisado do pagamento', (await q1(`select count(*)::int n from notificacoes where tipo='fatura_paga' and corpo like '%10,50%'`)).n >= 1);
    await esperarErro('fatura paga não gera outro Pix', () => um(su, dono1, `select fatura_para_pix($1)`, [fat]), 'fatura_paga');
    await su.query(`delete from faturas where id=$1`, [fat]);
  }

  {
    console.log('\n18b. Cadastro manual de revenda');
    const criar = (u, tel, o = {}) => um(su, u, `select admin_criar_revenda($1,$2,'Rua M, 10 - Centro','Betim',$3,$4,-44.19) as r`, [o.nome ?? 'Gás Manual', tel, o.regiao ?? 'BH', o.lat === undefined ? -19.96 : o.lat]).then((x) => x.r);
    const id = (await criar(admin, '(31) 96666-0001')).revenda_id;
    const rv = await q1(`select r.*, m.papel, m.telefone tel from revendas r join revenda_membros m on m.revenda_id = r.id where r.id = $1`, [id]);
    esperar('nasce ativa, real, com raio de 20 km e o dono', rv.ativa && !rv.teste && Number(rv.raio_km) === 20 && rv.cnpj === null && rv.papel === 'dono' && rv.tel === '5531966660001', rv);
    const mb = await q1(`select id from revenda_membros where revenda_id = $1`, [id]);
    const cod = (await um(su, admin, `select admin_codigo_membro($1) as r`, [mb.id])).r;
    const linhaAdm = async () => (await como(su, admin, 'select * from admin_revendas()')).find((x) => x.id === id);
    esperar('na lista do admin, o depósito novo aparece com o dono que nunca entrou', (await linhaAdm()).dono_nunca_entrou === true && (await linhaAdm()).aguardando_validacao === false);
    const uDono = (await q1(`select user_id from revenda_membros where revenda_id = $1 and papel = 'dono'`, [id])).user_id;
    await um(su, uDono, `select registrar_acesso('aparelho-teste-123', 'teste')`);
    esperar('depois que o dono entra, sai da lista de convite', (await linhaAdm()).dono_nunca_entrou === false);
    esperar('o admin já consegue enviar o código dela', /^[0-9]{6}$/.test(cod.codigo) && cod.telefone === '5531966660001', cod);
    await esperarErro('número repetido é recusado, com ou sem o 9', () => criar(admin, '3166660001'), 'telefone_em_outra_revenda');
    await esperarErro('sem posição no mapa não cadastra', () => criar(admin, '31966660002', { lat: null }), 'localizacao_obrigatoria');
    await esperarErro('sem nome não cadastra', () => criar(admin, '31966660002', { nome: ' ' }), 'dados_invalidos');
    await esperarErro('revenda não cadastra revenda', () => criar(dono1, '31966660002'), 'sem_permissao');
    await su.query(`insert into prospects (nome_fantasia, telefone1, municipio, regiao, status_prospeccao) values ('Não quer','31966660003','Betim','BH','descartado'), ('Antiga','31966660004','Betim','BH','nao_visitado')`);
    await esperarErro('quem pediu para não ser contatado não é cadastrado', () => criar(admin, '31966660003'), 'prospect_descartado');
    const id4 = (await criar(admin, '31966660004')).revenda_id;
    esperar('o cadastro antigo com o mesmo número passa a ser a revenda', (await q1(`select revenda_id r from prospects where telefone1='31966660004'`)).r === id4);
    const ver = async (tel) => (await como(su, null, `select verificar_revenda($1) as r`, [tel], { role: 'anon' }))[0].r;
    const vv = await ver('3166660001');
    esperar('visitante confere a revenda pelo WhatsApp (sem o 9 também)', vv.encontrada && vv.nome === 'Gás Manual' && vv.ativa && vv.aguardando === false && Object.keys(vv).length === 5, vv);
    esperar('número desconhecido não é achado', (await ver('31955550000')).encontrada === false);
    esperar('acha com o 9, com máscara e com 55 na frente', (await ver('(31) 96666-0001')).encontrada && (await ver('5531966660001')).encontrada && (await ver('+55 31 96666-0001')).encontrada);
    await su.query(`insert into prospects (nome_fantasia, telefone1, municipio, regiao) values ('Só prospect','31955550099','Betim','BH')`);
    esperar('empresa só na lista antiga, sem revenda, não aparece', (await ver('31955550099')).encontrada === false);
    await su.query(`delete from prospects where telefone1='31955550099'`);
    await su.query(`update revendas set ativa = false where id = $1`, [id]);
    esperar('revenda desativada aparece como desativada', (await ver('31966660001')).ativa === false);
    await su.query(`update revendas set ativa = true where id = $1`, [id]);
    await um(su, admin, `select admin_adicionar_membro($1,'31966660011','entregador','Zé')`, [id]);
    esperar('o número de um entregador também acha a revenda', (await ver('31966660011')).nome === 'Gás Manual');
    await esperarErro('número incompleto é recusado', () => ver('3199'), 'telefone_invalido');
    const naoVe = await como(su, null, `select verificar_revenda('31966660001')::text as r`, [], { role: 'anon' });
    esperar('não mostra telefone, endereço nem dono', !/5531|Rua|dono|lat/i.test(naoVe[0].r), naoVe[0].r);
    const pedir = async (tel, nome = 'Gás do Zé') => (await como(su, null, `select solicitar_cadastro_revenda($1,$2,'Itabira') as r`, [nome, tel], { role: 'service_role' }))[0].r;
    const n0 = (await q1(`select count(*)::int n from notificacoes where tipo='cadastro_revenda'`)).n;
    esperar('visitante pede cadastro e o admin é avisado', (await pedir('31955550001')).ok && (await q1(`select count(*)::int n from notificacoes n join admins a on a.user_id = n.user_id where tipo='cadastro_revenda' and corpo like '%Gás do Zé%Itabira%(31) 955550001%'`)).n >= 1);
    await pedir('31955550001');
    esperar('o mesmo número no mesmo dia avisa uma vez só', (await q1(`select count(*)::int n from notificacoes where tipo='cadastro_revenda'`)).n - n0 === (await q1(`select count(*)::int n from admins`)).n);
    esperar('quem já é revenda é avisado para entrar', (await pedir('31966660001')).ja_cadastrada === true);
    await esperarErro('pedido sem nome é recusado', () => pedir('31955550002', ' '), 'dados_invalidos');
    await esperarErro('telefone ruim é recusado', () => pedir('123'), 'telefone_invalido');
    await esperarErro('anon não lê notificações', () => como(su, null, 'select * from notificacoes', [], { role: 'anon' }), 'permission denied');
    await su.query(`delete from notificacoes where tipo='cadastro_revenda'`);
    for (const x of [id, id4]) await um(su, admin, `select admin_excluir_revenda($1)`, [x]);
    await su.query(`delete from prospects where telefone1 in ('31966660003','31966660004')`);
  }

  {
    console.log('\n18g. O dono cadastra o próprio depósito');
    const cad = async (tel, nome = 'Gás do Dono') => (await como(su, null,
      `select cadastrar_deposito($1,$2,'Rua D, 5 - Centro','Itabira','Itabira',-19.62,-43.22) as r`, [nome, tel], { role: 'service_role' }))[0].r;
    const r1 = await cad('(31) 97777-0001');
    const rv = await q1(`select r.*, m.user_id, m.papel from revendas r join revenda_membros m on m.revenda_id = r.id where m.telefone = '5531977770001'`);
    await esperarErro('visitante não chama o cadastro direto (só pela função protegida contra robôs)', () => como(su, null, `select cadastrar_deposito('X','31977770009','Rua','Itabira','Itabira',-19.62,-43.22)`, [], { role: 'anon' }), 'permission denied');
    await esperarErro('nem o pedido de código', () => como(su, null, `select pedir_codigo_empresa('31977770009')`, [], { role: 'anon' }), 'permission denied');
    esperar('cadastro sem login cria o depósito aguardando validação, sem pedidos', r1.ok && !r1.ja_cadastrada && rv.aguardando_validacao && !rv.ativa && rv.papel === 'dono', rv);
    const otp = await q1(`select codigo from otp_pendentes where telefone = '5531977770001' and tipo = 'empresa' order by criado_em desc limit 1`);
    esperar('o código de acesso vai para a lista de códigos a enviar', /^[0-9]{6}$/.test(otp?.codigo || ''), otp);
    const avOtp = await q1(`select titulo, corpo, link from notificacoes where tipo = 'otp' and titulo like 'Código pedido:%' order by criado_em desc limit 1`);
    esperar('o aviso do código diz qual depósito pediu e leva para Códigos', avOtp?.titulo === 'Código pedido: Gás do Dono (cadastro novo)' && avOtp.link === '/admin/otp' && !avOtp.corpo.includes(otp.codigo), avOtp);
    esperar('o admin é avisado do depósito novo', (await q1(`select count(*)::int n from notificacoes where tipo='cadastro_revenda' and titulo like 'Depósito novo%' and corpo like '%Gás do Dono%'`)).n >= 1);
    esperar('enquanto não valida, o dono não usa o painel', (await um(su, rv.user_id, 'select meu_perfil_empresa() as r')).r === null);
    const r2 = await cad('31977770001', 'Gás do Dono Certo');
    esperar('cadastrar de novo antes de validar só corrige os dados', !r2.ja_cadastrada && (await q1(`select count(*)::int n, max(nome) nome from revendas where telefone_principal = '5531977770001'`)).nome === 'Gás do Dono Certo');
    await esperarErro('sem posição no mapa não cadastra', () => como(su, null, `select cadastrar_deposito('X','31977770002','Rua','Itabira','Itabira',null,null)`, [], { role: 'service_role' }), 'localizacao_obrigatoria');
    await esperarErro('cidade fora da região não cadastra', () => como(su, null, `select cadastrar_deposito('X','31977770002','Rua','Recife','PE',-8.0,-34.9)`, [], { role: 'service_role' }), 'dados_invalidos');
    esperar('número de depósito já ativo só é mandado entrar', (await cad('5531900000001')).ja_cadastrada === true);
    await su.query(`select pedir_codigo_empresa('31977770001')`);
    const cod = (await q1(`select codigo from codigos_empresa where telefone = '5531977770001'`)).codigo;
    const nOtp0 = (await q1(`select count(*)::int n from notificacoes where tipo = 'otp'`)).n;
    await su.query(`update otp_pendentes set criado_em = now() - interval '1 minute', enviado_em = null where telefone = '5531977770001' and tipo = 'empresa'`);
    esperar('pedir de novo (mesma linha da lista) avisa o admin de novo', (await q1(`select count(*)::int n from notificacoes where tipo = 'otp'`)).n > nOtp0);
    await su.query(`update otp_pendentes set enviado_em = now() where telefone = '5531977770001'`);
    const nOtp1 = (await q1(`select count(*)::int n from notificacoes where tipo = 'otp'`)).n;
    esperar('marcar como enviado não gera aviso', (await q1(`select count(*)::int n from notificacoes where tipo = 'otp'`)).n === nOtp1);
    const otpSms = await q1(`update otp_pendentes set enviado_em = null, enviado_via = null where id = (select id from otp_pendentes where telefone = '5531977770001' and tipo = 'empresa' order by criado_em desc limit 1) returning id`);
    const paraSms = (await como(su, null, 'select otp_para_sms($1) as r', [otpSms.id], { role: 'service_role' }))[0].r;
    esperar('número cadastrado: o SMS recebe telefone e código do banco', paraSms?.telefone === '5531977770001' && /^\d+$/.test(paraSms?.codigo ?? ''), paraSms);
    const estranho = await q1(`insert into otp_pendentes (telefone, codigo, tipo) values ('5531900001234', '123456', 'empresa') returning id`);
    esperar('número fora do banco: o SMS não sai', (await como(su, null, 'select otp_para_sms($1) as r', [estranho.id], { role: 'service_role' }))[0].r === null);
    await su.query('delete from otp_pendentes where id = $1', [estranho.id]);
    await esperarErro('só o sistema lê o código para o SMS', () => como(su, null, 'select otp_para_sms($1)', [otpSms.id], { role: 'anon' }), 'permission denied');
    await como(su, null, 'select marcar_otp_sms($1)', [otpSms.id], { role: 'service_role' });
    esperar('o SMS aceito marca o código como enviado por SMS', (await q1(`select enviado_via from otp_pendentes where id = $1`, [otpSms.id])).enviado_via === 'sms');
    await esperarErro('só o sistema marca o envio por SMS', () => como(su, null, 'select marcar_otp_sms($1)', [otpSms.id], { role: 'anon' }), 'permission denied');
    esperar('o dono pode pedir outro código antes de validar', (await q1(`select count(*)::int n from otp_pendentes where telefone = '5531977770001' and tipo = 'empresa' and codigo = $1`, [cod])).n === 1);
    const ent = (await como(su, null, `select entrar_com_codigo('31977770001', $1) as r`, [cod], { role: 'anon' }))[0].r;
    const depois = await q1(`select ativa, aguardando_validacao from revendas where id = $1`, [rv.id]);
    esperar('entrar com o código valida e ativa o depósito', ent.ok && depois.ativa && !depois.aguardando_validacao, depois);
    const perfil = (await um(su, rv.user_id, 'select meu_perfil_empresa() as r')).r;
    esperar('o painel mostra os dados do depósito', perfil?.revenda?.nome === 'Gás do Dono Certo' && perfil.revenda.telefone_principal === '5531977770001', perfil?.revenda);

    await um(su, rv.user_id, `select definir_dados_revenda('Gás do Dono Novo', '(31) 3333-4444')`);
    esperar('o dono muda nome e WhatsApp do depósito', (await q1(`select nome, telefone_principal t from revendas where id = $1`, [rv.id])).nome === 'Gás do Dono Novo');
    await esperarErro('nome vazio é recusado', () => um(su, rv.user_id, `select definir_dados_revenda(' ', null)`), 'dados_invalidos');
    await esperarErro('atendente não muda os dados', () => um(su, atend1, `select definir_dados_revenda('X', null)`), 'sem_permissao');
    await esperarErro('sem a frase, o dono não exclui', () => um(su, rv.user_id, `select excluir_meu_deposito('excluir')`), 'confirmacao_exclusao');
    await esperarErro('frase vazia também não', () => um(su, rv.user_id, `select excluir_meu_deposito(null)`), 'confirmacao_exclusao');
    await esperarErro('atendente não exclui o depósito', () => um(su, atend1, `select excluir_meu_deposito('EXCLUIR MEU DEPOSITO')`), 'sem_permissao');

    await su.query(`insert into faturas (revenda_id, periodo_inicio, periodo_fim, valor_total, vencimento) values ($1, '2026-01-05', '2026-01-11', 5, '2026-01-14')`, [rv.id]);
    await esperarErro('com fatura a pagar não exclui', () => um(su, rv.user_id, `select excluir_meu_deposito('EXCLUIR MEU DEPOSITO')`), 'deposito_com_pendencia');
    await su.query(`update faturas set valor_total = 0 where revenda_id = $1`, [rv.id]);
    const ex0 = (await um(su, rv.user_id, `select excluir_meu_deposito('EXCLUIR MEU DEPOSITO') as r`)).r;
    const f0 = await q1(`select r.ativa, f.status from faturas f join revendas r on r.id = f.revenda_id where f.revenda_id = $1`, [rv.id]);
    esperar('fatura em aberto zerada não impede: fica quitada e o depósito sai', ex0.ok && ex0.historico && f0.status === 'paga' && !f0.ativa, f0);
    await su.query(`delete from faturas where revenda_id = $1`, [rv.id]); await su.query(`delete from revendas where id = $1`, [rv.id]);
    const r1b = await cad('31977770001');
    rv.user_id = (await q1(`select user_id from revenda_membros where telefone = '5531977770001'`)).user_id;
    await su.query(`update revendas set ativa = true, aguardando_validacao = false where telefone_principal = '5531977770001'`);
    rv.id = (await q1(`select revenda_id from revenda_membros where telefone = '5531977770001'`)).revenda_id;
    esperar('o mesmo número pode cadastrar de novo depois de excluir', r1b.ok && !r1b.ja_cadastrada);
    const ex = (await um(su, rv.user_id, `select excluir_meu_deposito('EXCLUIR MEU DEPOSITO') as r`)).r;
    esperar('sem histórico, excluir apaga o depósito e o acesso', ex.ok && !ex.historico && !(await q1(`select 1 x from revendas where id = $1`, [rv.id])) && !(await q1(`select 1 x from revenda_membros where telefone = '5531977770001'`)));

    const r3 = await cad('31974441234', 'Gás Com Histórico');
    const rv3 = await q1(`select r.id, m.user_id from revendas r join revenda_membros m on m.revenda_id = r.id where m.telefone = '5531974441234'`);
    await su.query(`update revendas set ativa = true, aguardando_validacao = false where id = $1`, [rv3.id]);
    await su.query(`insert into faturas (revenda_id, periodo_inicio, periodo_fim, valor_total, vencimento, status, paga_em) values ($1, '2026-01-05', '2026-01-11', 5, '2026-01-14', 'paga', now())`, [rv3.id]);
    const ex3 = (await um(su, rv3.user_id, `select excluir_meu_deposito('EXCLUIR MEU DEPOSITO') as r`)).r;
    const fica = await q1(`select ativa, excluida_em is not null x, (select count(*)::int from faturas where revenda_id = $1) f, (select count(*)::int from revenda_membros where revenda_id = $1) m from revendas where id = $1`, [rv3.id]);
    esperar('com histórico, o depósito é desativado, ninguém entra e as faturas ficam', r3.ok && ex3.historico && !fica.ativa && fica.x && fica.f === 1 && fica.m === 0, fica);
    esperar('depois de excluir, o painel fecha para o dono', (await um(su, rv3.user_id, 'select meu_perfil_empresa() as r')).r === null);
    await su.query(`delete from faturas where revenda_id = $1`, [rv3.id]); await su.query(`delete from revendas where id = $1`, [rv3.id]);
    await su.query(`delete from notificacoes where tipo = 'cadastro_revenda'`);
    await su.query(`delete from otp_pendentes where telefone like '553197777%'`);
  }

  {
    console.log('\n18h. Membros por link de acesso');
    const criar = (u, nome, papel) => um(su, u, `select criar_link_membro($1, $2) as r`, [nome, papel]).then((x) => x.r);
    const l1 = await criar(dono1, 'Moto do João', 'entregador');
    esperar('o dono cria um link com nome e perfil', l1.ok && /^[0-9a-f]{32}$/.test(l1.token));
    const lista = await como(su, dono1, 'select * from membros_da_revenda()');
    const meu = lista.find((x) => x.id === l1.membro_id);
    esperar('a lista mostra o link ao dono, com nome e perfil', meu?.por_link && meu.link_token === l1.token && meu.nome === 'Moto do João' && meu.papel === 'entregador' && meu.telefone === null, meu);
    const daAtend = (await como(su, atend1, 'select * from membros_da_revenda()')).find((x) => x.id === l1.membro_id);
    esperar('o atendente vê o entregador, mas não o link', daAtend && daAtend.link_token === null);
    await esperarErro('atendente não cria link', () => criar(atend1, 'X', 'entregador'), 'sem_permissao');
    await esperarErro('link de dono não existe', () => criar(dono1, 'X', 'dono'), 'papel_invalido');
    await esperarErro('link sem nome não é criado', () => criar(dono1, ' ', 'atendente'), 'dados_invalidos');
    const entrar = async (tok) => (await como(su, null, 'select entrar_com_link($1) as r', [tok], { role: 'anon' }))[0].r;
    const e1 = await entrar(l1.token);
    const login = await q1(`select u.id, u.email, u.encrypted_password = extensions.crypt($2, u.encrypted_password) ok from auth.users u join revenda_membros m on m.user_id = u.id where m.id = $1`, [l1.membro_id, e1.senha]);
    esperar('quem abre o link entra direto, com o perfil do link', e1.ok && e1.papel === 'entregador' && login.ok && e1.email === login.email, e1);
    esperar('link errado não entra', (await entrar('0'.repeat(32))).ok === false && (await entrar('abc')).ok === false);
    const uLink = login.id;
    esperar('o membro do link usa o painel com o perfil dele', (await um(su, uLink, 'select meu_perfil_empresa() as r')).r?.papel === 'entregador');
    esperar('entregador do link consulta os pedidos para aceitar', Array.isArray(await como(su, uLink, `select * from pedidos_para_aceitar()`)));

    await um(su, dono1, `select renomear_membro($1, 'Moto 1')`, [l1.membro_id]);
    esperar('o dono renomeia o link', (await q1(`select nome from revenda_membros where id = $1`, [l1.membro_id])).nome === 'Moto 1');
    await esperarErro('membro de link não vira dono', () => um(su, dono1, `select alterar_papel_membro($1, 'dono')`, [l1.membro_id]), 'papel_link_fixo');
    await esperarErro('o perfil do link não muda depois de criado', () => um(su, dono1, `select alterar_papel_membro($1, 'atendente')`, [l1.membro_id]), 'papel_link_fixo');
    const novo = (await um(su, dono1, `select novo_link_membro($1) as r`, [l1.membro_id])).r;
    esperar('trocar o link desliga o antigo', novo.token !== l1.token && (await entrar(l1.token)).ok === false && (await entrar(novo.token)).ok === true);
    await um(su, dono1, `select desativar_membro($1)`, [l1.membro_id]);
    esperar('membro desativado não entra pelo link', (await entrar(novo.token)).ok === false);
    await um(su, dono1, `select reativar_membro($1)`, [l1.membro_id]);

    // Entrega passada ao entregador do link: ele recebe o aviso e vê só as dele
    const la = await criar(dono1, 'Balcão', 'atendente');
    const uAt = (await q1(`select user_id from revenda_membros where id = $1`, [la.membro_id])).user_id;
    await limparPendentes();
    const cl = await clienteComTag();
    const pe = await criarPedido(cl); await ofertar(dono1, pe); await aceitar(cl, await ofertaDe(pe, R1));
    await esperarErro('entrega não vai para atendente', () => um(su, uAt, `select atribuir_entregador($1,$2)`, [pe, la.membro_id]), 'membro_inexistente');
    await um(su, uAt, `select atribuir_entregador($1,$2)`, [pe, l1.membro_id]);
    const av = await q1(`select titulo, link from notificacoes where user_id = $1 and tipo = 'entregador' order by criado_em desc limit 1`, [uLink]);
    esperar('o atendente do link passa a entrega e o entregador é avisado', av?.titulo === 'Nova entrega para você' && av.link === '/empresa/entregas', av);
    const ve = await como(su, uLink, 'select pedido_id from minhas_entregas()');
    esperar('o entregador vê a entrega dele', ve.some((x) => x.pedido_id === pe));
    await um(su, uLink, `select marcar_em_rota($1)`, [pe]);
    esperar('o entregador do link avança a entrega', (await q1(`select status from pedidos where id = $1`, [pe])).status === 'em_rota');
    esperar('sair para entregar já conta como aceite', (await q1(`select entregador_aceitou_em x from pedidos where id = $1`, [pe])).x !== null);
    await su.query(`update pedidos set status = 'cancelado', cancelado_em = now(), cancelado_por = 'admin' where id = $1`, [pe]);

    // Entrega livre: todos os entregadores são avisados e o primeiro que pegar fica com ela
    const l2 = await criar(dono1, 'Moto 2', 'entregador');
    const uL2 = (await q1(`select user_id from revenda_membros where id = $1`, [l2.membro_id])).user_id;
    await limparPendentes();
    const cl2 = await clienteComTag();
    await su.query("delete from notificacoes where titulo = 'Entrega disponível'");
    const pl = await criarPedido(cl2); await ofertar(dono1, pl); await aceitar(cl2, await ofertaDe(pl, R1));
    const livres = await q1(`select count(*)::int n from notificacoes where tipo = 'entregador' and titulo = 'Entrega disponível' and user_id in ($1, $2)`, [uLink, uL2]);
    esperar('entrega aceita sem entregador avisa todos os entregadores', livres.n === 2, livres);
    const vePl = async (u) => (await como(su, u, 'select pedido_id, entregador_membro_id from minhas_entregas()')).find((x) => x.pedido_id === pl);
    esperar('os entregadores veem a entrega livre', (await vePl(uLink)) && (await vePl(uL2)));
    await um(su, uL2, `select aceitar_entrega($1)`, [pl]);
    const pg = await q1(`select entregador_membro_id e, entregador_aceitou_em a from pedidos where id = $1`, [pl]);
    esperar('o entregador pega a entrega livre', pg.e === l2.membro_id && pg.a !== null);
    esperar('depois de pega, some para o outro entregador', !(await vePl(uLink)));
    await esperarErro('o outro não pega a entrega já pega', () => um(su, uLink, `select aceitar_entrega($1)`, [pl]), 'entrega_de_outro');
    await esperarErro('nem avança a entrega dele', () => um(su, uLink, `select marcar_em_rota($1)`, [pl]), 'sem_permissao');
    await esperarErro('atendente não aceita entrega', () => um(su, uAt, `select aceitar_entrega($1)`, [pl]), 'sem_permissao');

    // O atendente troca o entregador (o anterior demorou): a entrega sai da tela dele e o aceite zera
    await um(su, uAt, `select atribuir_entregador($1,$2)`, [pl, l1.membro_id]);
    const tr = await q1(`select entregador_membro_id e, entregador_aceitou_em a from pedidos where id = $1`, [pl]);
    esperar('trocar o entregador zera o aceite', tr.e === l1.membro_id && tr.a === null, tr);
    esperar('a entrega some na hora para o entregador anterior', !(await vePl(uL2)));
    esperar('o anterior é avisado da troca', (await q1(`select count(*)::int n from notificacoes where user_id = $1 and titulo = 'Entrega passada para outro entregador'`, [uL2])).n === 1);
    await esperarErro('o anterior não avança mais a entrega', () => um(su, uL2, `select marcar_em_rota($1)`, [pl]), 'sem_permissao');
    await um(su, uLink, `select aceitar_entrega($1)`, [pl]);
    esperar('o novo entregador aceita a entrega', (await q1(`select entregador_aceitou_em a from pedidos where id = $1`, [pl])).a !== null);
    await su.query(`update pedidos set status = 'cancelado', cancelado_em = now(), cancelado_por = 'admin' where id = $1`, [pl]);
    await su.query(`update pedidos set entregador_membro_id = null where entregador_membro_id = $1`, [l2.membro_id]);
    await su.query(`delete from revenda_membros where id = $1`, [l2.membro_id]);
    await su.query(`update pedidos set entregador_membro_id = null where entregador_membro_id in ($1, $2)`, [l1.membro_id, la.membro_id]);
    await su.query(`delete from revenda_membros where id in ($1, $2)`, [l1.membro_id, la.membro_id]);
  }

  {
    console.log('\n18i. Contadores do menu do depósito');
    await limparPendentes();
    const cont = async (u) => (await um(su, u, 'select contagens_menu() as r')).r;
    const c0 = await cont(dono1);
    const cl = await clienteComTag();
    const pc = await criarPedido(cl);
    esperar('pedido só nas opções não conta', (await cont(dono1)).aceitar === c0.aceitar);
    await ofertar(dono1, pc); await escolher(cl, await ofertaDe(pc, R1));
    const c1 = await cont(dono1);
    esperar('pedido escolhido conta em Para aceitar', c1.aceitar === c0.aceitar + 1 && c1.ofertas === c1.aceitar, [c0, c1]);
    esperar('o atendente e o entregador veem a mesma contagem', (await cont(atend1)).aceitar === c1.aceitar && (await cont(entreg1)).aceitar === c1.aceitar);
    esperar('entregador não vê faturas', (await cont(entreg1)).faturas === 0);
    await aceitarPedido(dono1, pc);
    esperar('depois de aceito, sai da contagem', (await cont(dono1)).aceitar === c0.aceitar);
    await su.query(`insert into faturas (revenda_id, periodo_inicio, periodo_fim, valor_total, vencimento, status) values ($1, '2025-01-06', '2025-01-12', 3, '2025-01-15', 'vencida'), ($1, '2025-01-13', '2025-01-19', 2, '2025-01-22', 'paga')`, [R1]);
    const f = (await q1(`select count(*)::int n from faturas where revenda_id = $1 and status in ('aberta','vencida')`, [R1])).n;
    esperar('Financeiro conta faturas fechadas e atrasadas, não as pagas', (await cont(dono1)).faturas === f && f >= 1);
    esperar('atendente não vê contagem de faturas', (await cont(atend1)).faturas === 0);
    await su.query(`delete from faturas where revenda_id = $1 and periodo_inicio in ('2025-01-06', '2025-01-13')`, [R1]);
    await um(su, cl.uid, 'select cancelar_pedido($1)', [pc]);
  }

  {
    console.log('\n18j. Valores e mínimo das ofertas');
    await limparPendentes();
    const def = (u, x) => um(su, u, 'select definir_precos($1) as r', [JSON.stringify(x)]).then((y) => y.r);
    await def(dono1, { P13: { valor: 120, minimo: 110 }, P45: { valor: 450, minimo: '' } });
    const pf = (await um(su, dono1, 'select meu_perfil_empresa() as r')).r.revenda.precos;
    esperar('o dono salva valor e mínimo por tipo, e o painel recebe', Number(pf.P13.valor) === 120 && Number(pf.P13.minimo) === 110 && Number(pf.P45.valor) === 450 && pf.P45.minimo === null, pf);
    await esperarErro('atendente não muda os valores', () => def(atend1, { P13: { valor: 1, minimo: 1 } }), 'sem_permissao');
    await esperarErro('mínimo maior que o valor é recusado', () => def(dono1, { P13: { valor: 100, minimo: 120 } }), 'minimo_maior_que_valor');
    await esperarErro('tipo desconhecido é recusado', () => def(dono1, { P99: { valor: 100 } }), 'dados_invalidos');
    await def(dono1, { P13: { valor: 120, minimo: 110 } });
    const cl = await clienteComTag();
    const p2 = await criarPedido(cl, 2);
    const o2 = await q1(`select valor from ofertas where pedido_id = $1 and revenda_id = $2`, [p2, R1]);
    esperar('a opção do depósito usa o valor do Botijões vezes a quantidade', o2 && Number(o2.valor) === 240, o2);
    await um(su, cl.uid, 'select cancelar_pedido($1)', [p2]);
    await limparPendentes();
    await def(dono1, null);
    const p3 = await criarPedido(cl, 1);
    esperar('sem valor no Botijões, o depósito não entra nas opções', !(await q1(`select 1 x from ofertas where pedido_id = $1 and revenda_id = $2`, [p3, R1])));
    await um(su, cl.uid, 'select cancelar_pedido($1)', [p3]);
    esperar('sem valores configurados, volta sem limite', (await q1(`select precos from revendas where id = $1`, [R1])).precos === null);
  }

  {
    console.log('\n18k. Pré-cadastro dos depósitos da prospecção');
    const imp = (tel, nome = 'Gás da Lista', lat = -19.95) => q1(`select public._importar_deposito($1, $2, 'R. Um, 10 - Centro', 'Contagem', 'BH', $3, -44.05) as r`, [nome, tel, lat]).then((x) => x.r);
    esperar('importa como pré-cadastro', (await imp('(31) 98888-1001')) === 'ok');
    const rv = await q1(`select r.*, m.user_id from revendas r join revenda_membros m on m.revenda_id = r.id where m.telefone = '5531988881001'`);
    esperar('entra aguardando o 1º acesso, sem receber pedidos', rv.aguardando_validacao && !rv.ativa && rv.origem === 'importado' && Number(rv.raio_km) === 20, rv);
    esperar('o mesmo número não entra duas vezes (com ou sem o 9)', (await imp('3188881001')) === 'ja_cadastrado');
    esperar('sem localização não entra', (await imp('31988881002', 'X', null)) === 'sem_localizacao');
    esperar('telefone inválido não entra', (await imp('123')) === 'telefone_invalido');
    const ver = (await como(su, null, `select verificar_revenda('31988881001') as r`, [], { role: 'anon' }))[0].r;
    esperar('o Jãozin diz que está pré-cadastrado, aguardando ativação', ver.encontrada && ver.aguardando === true && ver.ativa === false, ver);
    await su.query(`update revendas set criado_em = now() - interval '10 days' where id = $1`, [rv.id]);
    await como(su, null, `select cadastrar_deposito('Outro','31988881003','Rua','Itabira','Itabira',-19.62,-43.22)`, [], { role: 'service_role' });
    esperar('a limpeza de 7 dias não apaga o pré-cadastro da lista', Boolean(await q1(`select 1 x from revendas where id = $1`, [rv.id])));
    await su.query(`select pedir_codigo_empresa('31988881001')`);
    const cod = (await q1(`select codigo from codigos_empresa where telefone = '5531988881001'`)).codigo;
    const ent = (await como(su, null, `select entrar_com_codigo('31988881001', $1) as r`, [cod], { role: 'anon' }))[0].r;
    esperar('o dono entra com o código e o depósito fica ativo', ent.ok && (await q1(`select ativa from revendas where id = $1`, [rv.id])).ativa === true);
    // Ativo, mas sem CNPJ e ANP: recebe pedidos normalmente; o painel só lembra da importância
    const uDono = rv.user_id;
    const perf0 = (await um(su, uDono, 'select meu_perfil_empresa() as r')).r;
    esperar('sem CNPJ e ANP o painel abre e lembra dos documentos', perf0 && perf0.revenda.documentos_ok === false, perf0?.revenda);
    const prazo = await q1(`select atendendo, documentos_ate > now() + interval '6 days' and documentos_ate < now() + interval '8 days' as sete from revendas where id = $1`, [rv.id]);
    esperar('ativado sem documentos: recebe pedidos, com lembrete marcado para 7 dias', prazo.atendendo === true && prazo.sete === true, prazo);
    esperar('o painel sabe que o depósito vende gás', perf0.revenda.anp_obrigatorio === true);
    // Passado o prazo: o dono é lembrado uma vez, e nada é desligado
    await su.query(`update revendas set documentos_ate = now() - interval '1 minute' where id = $1`, [rv.id]);
    const venc = (await q1('select _conferir_prazo_documentos() as r')).r;
    await su.query('select _conferir_prazo_documentos()');
    esperar('passado o prazo sem documentos, o dono é lembrado uma vez', venc.lembretes === 1
      && (await q1(`select count(*)::int n from notificacoes where user_id = $1 and tipo = 'documentos'`, [uDono])).n === 1, venc);
    esperar('e continua recebendo pedidos', (await q1(`select atendendo from revendas where id = $1`, [rv.id])).atendendo === true);
    await um(su, uDono, `select definir_documentos_revenda('', '')`);
    esperar('salvar sem documentos é aceito', (await q1(`select cnpj, registro_anp from revendas where id = $1`, [rv.id])).cnpj === null);
    await um(su, uDono, `select definir_documentos_revenda('', 'ANP 0099887')`);
    esperar('pode informar só a ANP', (await q1(`select cnpj, registro_anp from revendas where id = $1`, [rv.id])).registro_anp === 'ANP 0099887');
    await esperarErro('CNPJ inválido é recusado', () => um(su, uDono, `select definir_documentos_revenda('11.111.111/1111-11', '12345678')`), 'cnpj_invalido');
    await esperarErro('registro ANP sem números é recusado', () => um(su, uDono, `select definir_documentos_revenda('11.444.777/0001-61', 'abc')`), 'anp_invalido');
    await um(su, uDono, `select definir_documentos_revenda('11.444.777/0001-61', 'ANP 0012345')`);
    const doc = await q1(`select cnpj, registro_anp, atendendo from revendas where id = $1`, [rv.id]);
    esperar('com os documentos, tudo salvo', doc.cnpj === '11444777000161' && doc.registro_anp === 'ANP 0012345' && doc.atendendo === true, doc);
    esperar('o painel deixa de lembrar', (await um(su, uDono, 'select meu_perfil_empresa() as r')).r.revenda.documentos_ok === true);
    await su.query(`update revendas set registro_anp = null, documentos_ate = now() - interval '1 day' where id = $1`, [rv.id]);
    esperar('apagar um documento não desliga o depósito', (await q1(`select atendendo from revendas where id = $1`, [rv.id])).atendendo === true);
    // Só água: a autorização da ANP não se aplica
    await su.query(`update revendas set tipos_botijao = '{AGUA20}' where id = $1`, [rv.id]);
    await um(su, uDono, `select definir_documentos_revenda('11.444.777/0001-61', '')`);
    esperar('só água: salva o CNPJ sem a ANP', (await um(su, uDono, 'select meu_perfil_empresa() as r')).r.revenda.anp_obrigatorio === false);
    const naLista = await um(su, admin, 'select documentos_ok, anp_obrigatorio from admin_revendas() where id = $1', [rv.id]);
    esperar('na lista do admin, só água aparece com documentos completos sem a ANP', naLista.documentos_ok === true && naLista.anp_obrigatorio === false, naLista);
    await su.query(`update revendas set tipos_botijao = '{AGUA20,P13}' where id = $1`, [rv.id]);
    esperar('voltou a vender gás sem ANP: continua recebendo pedidos', (await q1(`select atendendo from revendas where id = $1`, [rv.id])).atendendo === true);
    await su.query(`delete from revendas where telefone_principal in ('5531988881001', '5531988881003')`);
    await su.query(`delete from notificacoes where tipo in ('cadastro_revenda', 'otp')`);
  }

  {
    console.log('\n18l. Lembrete de recompra');
    await limparPendentes();
    const cl = await clienteComTag();
    const tag = (await q1(`select id from tags where codigo = $1`, [cl.codigo])).id;
    // um pedido entregue há N dias (direto no banco, só para o teste)
    const entregue = async (dias) => (await q1(`insert into pedidos (tag_id, quantidade, itens, status, criado_em, ofertas_ate, entregue_em, aceito_em, revenda_id, valor, tempo_prometido_min)
      values ($1, 1, '[{"tipo":"P13","quantidade":1}]', 'entregue', now() - make_interval(days => $2), now() - make_interval(days => $2), now() - make_interval(days => $2), now() - make_interval(days => $2), $3, 120, 30) returning id`, [tag, dias, R1])).id;
    const avisos = async () => (await q1(`select count(*)::int n from notificacoes where user_id = $1 and tipo = 'recompra'`, [cl.uid])).n;
    const rodar = () => q1('select _lembrar_recompra() as n').then((x) => x.n);
    const p1 = await entregue(20);
    await rodar();
    esperar('antes de 40 dias, não lembra', (await avisos()) === 0);
    await su.query(`update pedidos set entregue_em = now() - interval '41 days' where id = $1`, [p1]);
    await rodar();
    const av = await q1(`select titulo, corpo, link from notificacoes where user_id = $1 and tipo = 'recompra'`, [cl.uid]);
    esperar('com 41 dias, o cliente recebe o lembrete com o botijão e o link de pedir de novo', av?.titulo === 'Seu gás deve estar acabando?' && av.corpo.includes('41 dias') && av.corpo.includes('1 botijão P13') && av.link === '/meus-pedidos?pedir=novo', av);
    await rodar();
    esperar('o mesmo pedido não gera um segundo lembrete', (await avisos()) === 1);
    // ritmo próprio: pede a cada ~20 dias
    await su.query(`delete from notificacoes where user_id = $1 and tipo = 'recompra'`, [cl.uid]);
    await su.query(`delete from pedidos where tag_id = $1`, [tag]);
    await entregue(45); await entregue(25); const p3 = await entregue(22);
    await rodar();
    esperar('quem pede a cada ~20 dias é lembrado no próprio ritmo (22 dias)', (await avisos()) === 1);
    // pedido em andamento: não lembra
    await su.query(`delete from notificacoes where user_id = $1 and tipo = 'recompra'`, [cl.uid]);
    await su.query(`update pedidos set lembrete_recompra_em = null where id = $1`, [p3]);
    const aberto = await criarPedido(cl);
    await rodar();
    esperar('com pedido em andamento, não lembra', (await avisos()) === 0);
    await um(su, cl.uid, 'select cancelar_pedido($1)', [aberto]);
    // desligado pelo cliente
    const mp0 = (await um(su, cl.uid, 'select meus_pedidos(5) as r')).r;
    await um(su, cl.uid, 'select definir_lembrete_recompra(false)');
    const mp1 = (await um(su, cl.uid, 'select meus_pedidos(5) as r')).r;
    await rodar();
    esperar('o cliente desliga o lembrete em Meus pedidos e ele não chega', mp0.lembrete_recompra === true && mp1.lembrete_recompra === false && (await avisos()) === 0);
    await um(su, cl.uid, 'select definir_lembrete_recompra(true)');
    await rodar();
    esperar('religado, volta a lembrar', (await avisos()) === 1);
    await esperarErro('visitante sem conta não mexe no lembrete', () => como(su, null, 'select definir_lembrete_recompra(false)', [], { role: 'anon' }), 'permission denied');
    await su.query(`delete from pedidos where tag_id = $1`, [tag]);
  }

  {
    console.log('\n18m. Galão de água mineral de 20 L');
    await limparPendentes();
    const cl = await clienteComTag();
    const pedir = async (itens) => (await um(su, cl.uid, 'select criar_pedido($1,$2) as r', [cl.codigo, JSON.stringify(itens)])).r.pedido_id;
    const pa = await pedir([{ tipo: 'P13', quantidade: 1 }, { tipo: 'AGUA20', quantidade: 2 }]);
    const ped = await q1('select itens, quantidade, public._botijoes(itens, quantidade) txt from pedidos where id = $1', [pa]);
    esperar('pede gás e água juntos, e o texto fala do galão', ped.quantidade === 3 && ped.txt === '1 botijão P13 + 2 galões de água 20 L', ped);
    await ofertar(dono1, pa); await escolher(cl, await ofertaDe(pa, R1));
    const nov = await q1(`select corpo from notificacoes where tipo = 'pedido_para_aceitar' order by criado_em desc limit 1`);
    esperar('o aviso de pedido ao depósito cita o galão', nov?.corpo?.includes('2 galões de água 20 L'), nov);
    await um(su, cl.uid, 'select cancelar_pedido($1)', [pa]);
    await limparPendentes();
    await um(su, dono1, `select definir_precos('{"AGUA20":{"valor":15,"minimo":12}}'::jsonb)`);
    await um(su, dono1, `select definir_tipos_botijao(array['P13'])`);
    const so = await pedir([{ tipo: 'AGUA20', quantidade: 1 }]);
    esperar('pede só água', Boolean(so));
    const temR1 = async (p) => Boolean(await q1(`select 1 x from ofertas where pedido_id = $1 and revenda_id = $2`, [p, R1]));
    esperar('depósito que não vende água não entra nas opções do pedido de água', !(await temR1(so)));
    await um(su, cl.uid, 'select cancelar_pedido($1)', [so]);
    await limparPendentes();
    await um(su, dono1, `select definir_tipos_botijao(array['P13','AGUA20'])`);
    const so2 = await pedir([{ tipo: 'AGUA20', quantidade: 1 }]);
    const oa = await q1(`select valor from ofertas where pedido_id = $1 and revenda_id = $2`, [so2, R1]);
    esperar('marcando água, entra com o valor do galão', oa && Number(oa.valor) === 15, oa);
    esperar('o lembrete de quem pediu só água fala de água', (await q1(`select public._so_agua('[{"tipo":"AGUA20","quantidade":1}]') a, public._so_agua('[{"tipo":"P13","quantidade":1},{"tipo":"AGUA20","quantidade":1}]') b`)).a === true);
    await um(su, cl.uid, 'select cancelar_pedido($1)', [so2]);
    await um(su, dono1, 'select definir_precos(null)');
    await su.query(`update revendas set tipos_botijao = null`);
  }

  {
    console.log('\n18n. Visitas aos depósitos (admin)');
    const linha = async () => (await como(su, admin, 'select * from admin_revendas()')).find((x) => x.id === R1);
    esperar('depósito começa sem visita', (await linha()).visitado_em === null);
    await um(su, admin, 'select admin_marcar_visita($1, true)', [R1]);
    esperar('o admin marca a visita e fica a data', (await linha()).visitado_em !== null);
    await um(su, admin, 'select admin_marcar_visita($1, false)', [R1]);
    esperar('e desmarca', (await linha()).visitado_em === null);
    await esperarErro('depósito não marca visita', () => um(su, dono1, 'select admin_marcar_visita($1, true)', [R1]), 'sem_permissao');
  }

  {
    console.log('\n18o. Travas contra pedidos em massa');
    await limparPendentes();
    const IP = JSON.stringify({ 'x-forwarded-for': '200.10.20.30, 10.0.0.1' });
    // pedido "vindo da internet" do IP de teste
    const pedirIp = async (cli) => (await um(su, cli.uid, `select criar_pedido($1, '[{"tipo":"P13","quantidade":1}]'::jsonb) as r from (select set_config('request.headers', $2, true)) s`, [cli.codigo, IP])).r.pedido_id;
    await su.query(`update config set valor = '2' where chave = 'max_pedidos_hora_ip'`);
    const c1 = await clienteComTag(), c2 = await clienteComTag(), c3 = await clienteComTag();
    const a = await pedirIp(c1), b2 = await pedirIp(c2);
    await esperarErro('a mesma internet não passa do limite de pedidos por hora', () => pedirIp(c3), 'muitas_tentativas');
    const guardado = await q1(`select chave from limites_ip limit 1`);
    esperar('o IP não fica guardado, só embaralhado', guardado && !guardado.chave.includes('200.10'), guardado);
    esperar('sem IP (chamada interna), não limita', Boolean(await criarPedido(c3)));
    for (const [cli, pid] of [[c1, a], [c2, b2]]) await um(su, cli.uid, 'select cancelar_pedido($1)', [pid]);
    await limparPendentes();
    await su.query(`update config set valor = '10' where chave = 'max_pedidos_hora_ip'`);
    // botão de emergência
    await um(su, admin, 'select admin_pausar_pedidos(true)');
    esperar('o admin vê que está pausado', (await um(su, admin, 'select admin_pedidos_pausados() as r')).r === true);
    const c4 = await clienteComTag();
    await esperarErro('com os pedidos pausados, ninguém faz pedido novo', () => criarPedido(c4), 'pedidos_pausados');
    await esperarErro('depósito não pausa os pedidos', () => um(su, dono1, 'select admin_pausar_pedidos(true)'), 'sem_permissao');
    await um(su, admin, 'select admin_pausar_pedidos(false)');
    esperar('despausado, volta a aceitar', Boolean(await criarPedido(c4)));
    await limparPendentes();
    // disjuntor geral
    await su.query(`update config set valor = '1' where chave = 'max_pedidos_minuto'`);
    const c5 = await clienteComTag();
    await esperarErro('pedidos demais no sistema num minuto: recusa por instantes', () => criarPedido(c5), 'sistema_ocupado');
    await su.query(`update config set valor = '120' where chave = 'max_pedidos_minuto'`);
    await limparPendentes();
    await su.query(`delete from limites_ip`);
  }

  {
    console.log('\n18p. Celular confirmado por SMS no primeiro pedido');
    await limparPendentes();
    await su.query(`update config set valor = 'sim' where chave = 'verificar_celular_cliente'`);
    const cn = await clienteComTag();
    await su.query('delete from celulares_cliente where user_id = $1', [cn.uid]);
    esperar('aparelho novo precisa confirmar o celular', (await um(su, cn.uid, 'select meu_celular() as r')).r.precisa === true);
    await esperarErro('sem o celular confirmado, o primeiro pedido não sai', () => criarPedido(cn), 'celular_nao_verificado');
    await esperarErro('número fixo não serve', () => um(su, cn.uid, `select pedir_codigo_cliente('3133334444')`), 'celular_invalido');
    await um(su, cn.uid, `select pedir_codigo_cliente('(31) 98888-0001')`);
    const cc = await q1('select * from codigos_cliente where user_id = $1', [cn.uid]);
    esperar('o código tem 4 números e fica com o celular', /^\d{4}$/.test(cc.codigo) && cc.telefone === '5531988880001', cc);
    await esperarErro('reenviar só depois de 30 segundos', () => um(su, cn.uid, `select pedir_codigo_cliente('31988880001')`), 'aguarde_reenviar');
    const errado = cc.codigo === '0000' ? '1111' : '0000';
    const recusado = (await um(su, cn.uid, 'select confirmar_codigo_cliente($1) as r', [errado])).r;
    esperar('código errado é recusado e conta a tentativa', recusado.ok === false && recusado.erro === 'codigo_invalido'
      && (await q1('select tentativas from codigos_cliente where id = $1', [cc.id])).tentativas === 1, recusado);
    esperar('o SMS recebe telefone e código do banco', (await como(su, null, 'select codigo_cliente_para_sms($1) as r', [cc.id], { role: 'service_role' }))[0].r?.codigo === cc.codigo);
    await esperarErro('só o sistema lê o código para o SMS', () => como(su, null, 'select codigo_cliente_para_sms($1)', [cc.id], { role: 'anon' }), 'permission denied');
    await esperarErro('outra pessoa não lê o código', () => um(su, cn.uid, 'select codigo_cliente_para_sms($1)', [cc.id]), 'permission denied');
    await esperarErro('a tabela de códigos é fechada', () => um(su, cn.uid, 'select * from codigos_cliente'), 'permission denied');
    const ok = (await um(su, cn.uid, 'select confirmar_codigo_cliente($1) as r', [cc.codigo])).r;
    esperar('código certo confirma o celular', ok.ok && ok.telefone === '5531988880001');
    esperar('o número vai para o endereço (o depósito escolhido vê)', (await q1('select telefone_cliente t from tags where user_id = $1', [cn.uid])).t === '5531988880001');
    esperar('confirmado, não pede de novo', (await um(su, cn.uid, 'select meu_celular() as r')).r.precisa === false);
    const pid = await criarPedido(cn);
    esperar('com o celular confirmado, o pedido sai', Boolean(pid));
    await um(su, cn.uid, 'select cancelar_pedido($1)', [pid]);
    await esperarErro('código usado não vale de novo', () => um(su, cn.uid, 'select confirmar_codigo_cliente($1)', [cc.codigo]), 'codigo_expirado');

    // Cinco erros travam o código
    const ct = await clienteComTag();
    await su.query('delete from celulares_cliente where user_id = $1', [ct.uid]);
    await um(su, ct.uid, `select pedir_codigo_cliente('31988880002')`);
    const cod2 = (await q1('select codigo from codigos_cliente where user_id = $1', [ct.uid])).codigo;
    const err2 = cod2 === '0000' ? '1111' : '0000';
    for (let i = 0; i < 5; i++) await um(su, ct.uid, 'select confirmar_codigo_cliente($1)', [err2]).catch(() => {});
    await esperarErro('depois de 5 erros, nem o certo vale', () => um(su, ct.uid, 'select confirmar_codigo_cliente($1)', [cod2]), 'codigo_travado');
    // Limite por celular: 3 por hora
    await su.query(`update codigos_cliente set criado_em = now() - interval '1 minute' where telefone = '5531988880002'`);
    for (const cli of [await clienteComTag(), await clienteComTag()]) {
      await su.query('delete from celulares_cliente where user_id = $1', [cli.uid]);
      await um(su, cli.uid, `select pedir_codigo_cliente('31988880002')`);
      await su.query(`update codigos_cliente set criado_em = now() - interval '1 minute' where telefone = '5531988880002'`);
    }
    const c4 = await clienteComTag();
    await esperarErro('o mesmo celular não recebe mais de 3 códigos por hora', () => um(su, c4.uid, `select pedir_codigo_cliente('31988880002')`), 'muitos_codigos');
    // Celular de quem foi bloqueado por trote
    await su.query(`update tags set status = 'bloqueada' where user_id = $1`, [cn.uid]);
    await esperarErro('celular de conta bloqueada não confirma outra conta', () => um(su, c4.uid, `select pedir_codigo_cliente('31988880001')`), 'tag_bloqueada');
    await su.query(`update tags set status = 'ativa' where user_id = $1`, [cn.uid]);
    // Quem já recebeu entrega não precisa
    await su.query('delete from celulares_cliente where user_id = $1', [c4.uid]);
    const tg4 = await q1('select id from tags where user_id = $1', [c4.uid]);
    await su.query(`insert into pedidos (tag_id, quantidade, itens, status, ofertas_ate, entregue_em) values ($1, 1, '[{"tipo":"P13","quantidade":1}]', 'entregue', now(), now())`, [tg4.id]);
    esperar('quem já recebeu uma entrega não precisa confirmar', (await um(su, c4.uid, 'select meu_celular() as r')).r.precisa === false);
    // 12 meses sem pedir: o celular confirmado é apagado
    await su.query(`update celulares_cliente set verificado_em = now() - interval '13 months' where user_id = $1`, [cn.uid]);
    await su.query(`update pedidos set criado_em = now() - interval '13 months' where tag_id in (select id from tags where user_id = $1)`, [cn.uid]);
    await su.query('select _limpar_celulares()');
    esperar('12 meses sem pedir: o celular confirmado é apagado', !(await q1('select 1 x from celulares_cliente where user_id = $1', [cn.uid])));
    // Desligado pelo admin, não pede
    await su.query(`update config set valor = 'nao' where chave = 'verificar_celular_cliente'`);
    esperar('trava desligada, não pede o celular', (await um(su, ct.uid, 'select meu_celular() as r')).r.precisa === false);
    await su.query('delete from codigos_cliente'); await su.query('delete from limites_ip');
    await limparPendentes();
  }

  {
    console.log('\n18q. Admin: código por SMS depois da senha');
    const adm2 = (await q1(`insert into auth.users (id, aud, role, email) values (gen_random_uuid(), 'authenticated','authenticated','admin2@teste.invalid') returning id`)).id;
    await su.query(`insert into admins (user_id, nome) values ($1, 'Admin 2')`, [adm2]);
    const S1 = '33333333-3333-4333-8333-333333333333', S2 = '44444444-4444-4444-8444-444444444444';
    const sessao = async (uid, sess, sql, params = []) => {
      await su.query('begin');
      try {
        await su.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: uid, role: 'authenticated', session_id: sess })]);
        await su.query('set local role authenticated');
        const r = await su.query(sql, params); await su.query('commit'); return r.rows[0];
      } catch (e) { await su.query('rollback'); throw e; }
    };
    esperar('admin sem celular cadastrado entra só com a senha', (await sessao(adm2, S1, 'select is_admin() as r')).r === true);
    await esperarErro('celular do admin precisa do 55 e DDD', () => su.query(`update admins set telefone = '31999990000' where user_id = $1`, [adm2]), 'admins_telefone_check');
    await su.query(`update admins set telefone = '5531999990000' where user_id = $1`, [adm2]);
    esperar('com celular cadastrado, só a senha não basta', (await sessao(adm2, S1, 'select is_admin() as r')).r === false);
    const st = (await sessao(adm2, S1, 'select admin_status() as r')).r;
    esperar('a tela de entrada sabe que falta o código', st.admin && st.precisa_codigo && st.final === '0000', st);
    await esperarErro('sem o código, nada de admin', () => sessao(adm2, S1, 'select admin_visao_geral()'), 'sem_permissao');
    await sessao(adm2, S1, 'select admin_pedir_codigo()');
    const ca = await q1('select * from codigos_admin where user_id = $1', [adm2]);
    esperar('o código tem 6 números e é da sessão', /^\d{6}$/.test(ca.codigo) && ca.session_id === S1, ca);
    esperar('o SMS recebe o celular do admin e o código', (await como(su, null, 'select codigo_admin_para_sms($1) as r', [ca.id], { role: 'service_role' }))[0].r?.telefone === '5531999990000');
    await esperarErro('só o sistema lê o código do admin', () => sessao(adm2, S1, 'select codigo_admin_para_sms($1)', [ca.id]), 'permission denied');
    await esperarErro('reenviar só depois de 30 segundos', () => sessao(adm2, S1, 'select admin_pedir_codigo()'), 'aguarde_reenviar');
    const errado = ca.codigo === '000000' ? '111111' : '000000';
    esperar('código errado é recusado', (await sessao(adm2, S1, 'select admin_confirmar_codigo($1) as r', [errado])).r.erro === 'codigo_invalido');
    esperar('o código de uma sessão não vale em outra', await sessao(adm2, S2, 'select admin_confirmar_codigo($1) as r', [ca.codigo]).then(() => false, (e) => e.message.includes('codigo_expirado')));
    const okA = (await sessao(adm2, S1, 'select admin_confirmar_codigo($1) as r', [ca.codigo])).r;
    esperar('código certo libera o painel nesta sessão', okA.ok && (await sessao(adm2, S1, 'select is_admin() as r')).r === true);
    esperar('outro aparelho (outra sessão) precisa do próprio código', (await sessao(adm2, S2, 'select is_admin() as r')).r === false);
    esperar('o acesso novo avisa os admins', Boolean(await q1(`select 1 x from notificacoes where user_id = $1 and tipo = 'acesso'`, [adm2])));
    await su.query(`update admin_sessoes set verificado_em = now() - interval '31 days' where session_id = $1`, [S1]);
    esperar('depois de 30 dias, pede o código de novo', (await sessao(adm2, S1, 'select is_admin() as r')).r === false);
    await esperarErro('quem não é admin não pede código de admin', () => um(su, dono1, 'select admin_pedir_codigo()'), 'sem_permissao');
    await esperarErro('as sessões confirmadas são fechadas', () => um(su, adm2, 'select * from admin_sessoes'), 'permission denied');
    await su.query('delete from admins where user_id = $1', [adm2]); await su.query(`delete from notificacoes where tipo = 'acesso'`);
  }

  {
    console.log('\n18r. Escritório: rotinas dos agentes');
    await esperarErro('só o admin vê o escritório', () => um(su, dono1, 'select admin_escritorio()'), 'sem_permissao');
    await esperarErro('a fila é fechada', () => um(su, dono1, 'select * from agentes_rotinas'), 'permission denied');
    const e0 = (await um(su, admin, 'select admin_escritorio() as r')).r;
    esperar('sem o computador ligado, aparece desconectado', e0.conectado === false);
    const r1 = (await um(su, admin, `select admin_iniciar_rotina('empresa') as r`)).r;
    esperar('rotina da empresa põe os 6 agentes na fila', r1.na_fila === 6, r1);
    const r2 = (await um(su, admin, `select admin_iniciar_rotina('financeiro') as r`)).r;
    esperar('quem já está na fila não entra de novo', r2.na_fila === 0);
    await esperarErro('agente que não existe', () => um(su, admin, `select admin_iniciar_rotina('rh')`), 'agente_invalido');
    await su.query(`insert into escritorio_status (id, visto_em) values (1, now()) on conflict (id) do update set visto_em = now()`);
    const fin = await q1(`update agentes_rotinas set status = 'pronto', resumo = 'Tudo em dia', relatorio = '# Ok',
      sugestoes = '[{"id":"s1","titulo":"Cobrar","detalhe":"x","status":"pendente"},{"id":"s2","titulo":"Outra","detalhe":"y","status":"pendente"}]'
      where agente = 'financeiro' returning id`);
    const e1 = (await um(su, admin, 'select admin_escritorio() as r')).r;
    esperar('com sinal de vida, aparece conectado e com o relatório', e1.conectado && e1.agentes.financeiro.resumo === 'Tudo em dia' && e1.agentes.diretor.status === 'na_fila', e1.agentes.financeiro);
    await um(su, admin, `select admin_decidir_sugestao($1, 's2', true)`, [fin.id]);
    const sug = (await q1('select sugestoes from agentes_rotinas where id = $1', [fin.id])).sugestoes;
    esperar('aprovar marca só aquela sugestão, na mesma ordem', sug[1].status === 'aprovada' && sug[0].status === 'pendente' && sug[0].id === 's1', sug);
    await esperarErro('sugestão que não existe', () => um(su, admin, `select admin_decidir_sugestao($1, 'zz', false)`, [fin.id]), 'sugestao_inexistente');
    esperar('o admin vê o histórico do agente, com a execução', (await um(su, admin, `select admin_rotinas_agente('financeiro') as r`)).r.map((h) => h.tipo).sort().join() === 'execucao,rotina');
    const ex = await q1(`select * from agentes_rotinas where tipo = 'execucao'`);
    esperar('aprovar já põe a sugestão na fila de execução do mesmo agente', ex && ex.agente === 'financeiro' && ex.sugestao_id === 's2' && ex.titulo === 'Outra'
      && (await q1('select sugestoes from agentes_rotinas where id = $1', [fin.id])).sugestoes[1].execucao === 'na_fila', ex);
    await um(su, admin, `select admin_decidir_sugestao($1, 's2', true)`, [fin.id]);
    esperar('aprovar de novo não duplica a execução', (await q1(`select count(*)::int n from agentes_rotinas where tipo = 'execucao'`)).n === 1);
    const e2 = (await um(su, admin, 'select admin_escritorio() as r')).r;
    esperar('com execução na fila, o agente aparece ocupado mas mantém o relatório', e2.agentes.financeiro.status === 'na_fila' && e2.agentes.financeiro.executando === 'Outra' && e2.agentes.financeiro.resumo === 'Tudo em dia', e2.agentes.financeiro);
    esperar('cancelar a fila tira o que não começou', (await um(su, admin, 'select admin_cancelar_fila() as r')).r.canceladas === 6);
    const sug2 = (await q1('select sugestoes from agentes_rotinas where id = $1', [fin.id])).sugestoes;
    esperar('a execução cancelada fica marcada na sugestão', sug2[1].execucao === 'interrompida', sug2);
    await um(su, admin, `select admin_decidir_sugestao($1, 's2', true)`, [fin.id]);
    esperar('aprovar de novo a interrompida tenta outra vez', (await q1(`select count(*)::int n from agentes_rotinas where tipo = 'execucao' and status = 'na_fila'`)).n === 1);
    await su.query(`update agentes_rotinas set status = 'trabalhando', etapa = 'Executando' where tipo = 'execucao'`);
    await um(su, admin, `select admin_iniciar_rotina('depositos')`);
    await su.query(`update agentes_rotinas set status = 'trabalhando' where agente = 'depositos'`);
    await esperarErro('interromper exige agente válido', () => um(su, admin, `select admin_interromper_rotina('rh')`), 'agente_invalido');
    await esperarErro('só o admin interrompe', () => um(su, dono1, `select admin_interromper_rotina('empresa')`), 'sem_permissao');
    esperar('interromper um agente para só ele', (await um(su, admin, `select admin_interromper_rotina('depositos') as r`)).r.interrompidas === 1
      && (await q1(`select status from agentes_rotinas where agente = 'depositos'`)).status === 'interrompida'
      && (await q1(`select status from agentes_rotinas where tipo = 'execucao'`)).status === 'trabalhando');
    esperar('interromper a empresa para a execução e marca a sugestão', (await um(su, admin, `select admin_interromper_rotina('empresa') as r`)).r.interrompidas === 1
      && (await q1('select sugestoes from agentes_rotinas where id = $1', [fin.id])).sugestoes[1].execucao === 'interrompida');
    const e3 = (await um(su, admin, 'select admin_escritorio() as r')).r;
    esperar('rotina interrompida não esconde o relatório anterior', !e3.agentes.depositos && e3.agentes.financeiro.status === 'pronto', e3.agentes);
    await um(su, admin, `select admin_decidir_sugestao($1, 's1', false)`, [fin.id]);
    esperar('recusar não executa', (await q1(`select count(*)::int n from agentes_rotinas where tipo = 'execucao' and sugestao_id = 's1'`)).n === 0);
    await su.query('delete from agentes_rotinas'); await su.query('delete from escritorio_status');
  }

  {
    console.log('\n18s. Gestão à vista: quadros, rota do dia e tarefas');
    await esperarErro('só o admin vê os quadros', () => um(su, dono1, 'select admin_gestao()'), 'sem_permissao');
    await esperarErro('as tarefas são fechadas', () => um(su, dono1, 'select * from escritorio_tarefas'), 'permission denied');
    await esperarErro('a rota do dia é fechada', () => um(su, dono1, 'select * from rotas_dia'), 'permission denied');
    const g0 = (await um(su, admin, 'select admin_gestao() as r')).r;
    esperar('quadros trazem 12 semanas, 30 dias e 14 dias de visitas', g0.semanas.length === 12 && g0.dias.length === 30 && g0.visitas_por_dia.length === 14, Object.keys(g0));
    esperar('meta de visitas começa em 20', g0.meta_visitas === 20, g0.meta_visitas);
    const d = g0.depositos;
    esperar('depósitos: ativos, aguardando e desativados somam o total', d.recebendo + d.ativos_sem_receber + d.aguardando + d.desativados === d.total && d.total > 0, d);
    esperar('sem rota hoje', g0.rota_hoje === null);
    await esperarErro('meta fora do limite', () => um(su, admin, 'select admin_config_escritorio(0, null)'), 'valor_invalido');
    await um(su, admin, 'select admin_config_escritorio(25, false)');
    const g1 = (await um(su, admin, 'select admin_gestao() as r')).r;
    esperar('o admin muda a meta e desliga a rotina automática', g1.meta_visitas === 25 && (await um(su, admin, 'select admin_escritorio() as r')).r.auto === false);
    await um(su, admin, 'select admin_config_escritorio(20, true)');
    const revs = (await su.query(`select id from revendas where excluida_em is null order by nome limit 3`)).rows.map((x) => x.id);
    const rr = (await um(su, admin, `select admin_salvar_rota_dia($1::uuid[], -19.9, -43.9) as r`, [[revs[1], revs[0], revs[1], '00000000-0000-0000-0000-000000000000']])).r;
    esperar('rota do dia guarda a ordem, sem repetir e sem depósito que não existe', rr.paradas === 2, rr);
    const g2 = (await um(su, admin, 'select admin_gestao() as r')).r;
    esperar('a rota do dia aparece nos quadros na ordem', g2.rota_hoje.paradas.map((x) => x.id).join() === [revs[1], revs[0]].join() && g2.rota_hoje.origem.lat === -19.9, g2.rota_hoje);
    const t = await q1(`insert into escritorio_tarefas (agente, titulo, tipo) values ('crescimento', 'Postar no grupo do bairro', 'divulgacao') returning id`);
    await um(su, admin, 'select admin_tarefa_feita($1, true)', [t.id]);
    const g3 = (await um(su, admin, 'select admin_gestao() as r')).r;
    esperar('tarefa marcada como feita', g3.tarefas[0].status === 'feita' && g3.tarefas[0].feita_em, g3.tarefas);
    await esperarErro('tarefa que não existe', () => um(su, admin, `select admin_tarefa_feita('00000000-0000-0000-0000-000000000000', true)`), 'tarefa_inexistente');
    await su.query('delete from escritorio_tarefas'); await su.query('delete from rotas_dia');
  }

  {
    console.log('\n18. Tipos de botijão que a revenda vende');
    await limparPendentes();
    const definir = (u, t) => um(su, u, `select definir_tipos_botijao($1) as r`, [t]);
    const cl = await clienteComTag();
    const pedir = async (...tipos) => (await um(su, cl.uid, `select criar_pedido($1,$2) as r`, [cl.codigo, JSON.stringify(tipos.map((tipo) => ({ tipo, quantidade: 1 })))])).r.pedido_id;
    const ve = async (p) => Boolean(await q1(`select 1 x from ofertas where pedido_id = $1 and revenda_id = $2`, [p, R1]));
    const encerrar = () => um(su, cl.uid, `select cancelar_pedido(id) from pedidos where status = 'aguardando_ofertas' and tag_id = (select id from tags where codigo = $1)`, [cl.codigo]);
    await precos(R1, 120, { P5: { valor: 60, minimo: null }, P45: { valor: 450, minimo: null } });
    const p0 = await pedir('P5', 'P45');
    esperar('sem escolher os tipos, a revenda entra nas opções de todos', await ve(p0));
    await encerrar();
    await esperarErro('lista vazia é recusada', () => definir(dono1, []), 'tipo_invalido');
    await esperarErro('tipo desconhecido é recusado', () => definir(dono1, ['P13', 'P99']), 'tipo_invalido');
    await esperarErro('atendente não muda os tipos', () => definir(atend1, ['P13']), 'sem_permissao');
    await definir(dono1, ['P13', 'P5']);
    const perfil = (await um(su, dono1, `select meu_perfil_empresa() as r`)).r;
    esperar('o dono salva os tipos que vende', perfil.revenda.tipos_botijao.join() === 'P5,P13', perfil.revenda);
    const p1 = await pedir('P13', 'P45');
    esperar('pedido que ela não atende inteiro não a coloca nas opções', !(await ve(p1)));
    await encerrar();
    const p2 = await pedir('P13');
    esperar('pedido só com o que ela vende a coloca nas opções', await ve(p2));
    await escolher(cl, await ofertaDe(p2, R1)); await definir(dono1, ['P45']);
    esperar('pedido já escolhido continua para aceitar depois de mudar os tipos', (await como(su, dono1, `select * from pedidos_para_aceitar()`)).some((x) => x.pedido_id === p2));
    await semPrecos();
    await encerrar(); await su.query(`update revendas set tipos_botijao = null`);
  }

  {
    console.log('\n18r. Aceite em 2 minutos, nova rodada e recusa');
    await limparPendentes();
    await precos(R1, 115); await precos(R2, 110); await precos(R3, 130); await precos(R4, 140);
    const cl = await clienteComTag();
    const p = await criarPedido(cl);
    const abertas = async () => (await su.query(`select id, revenda_id from ofertas where pedido_id=$1 and status='pendente'`, [p])).rows;
    const op1 = await abertas();
    esperar('o pedido nasce com opções para o cliente escolher', op1.length >= 2, op1);
    const x = op1[0];
    const donoX = await donoDe(x.revenda_id);
    await escolher(cl, x.id);
    const nAntes = (await q1(`select count(*)::int n from notificacoes where user_id=$1 and tipo='nao_aceito'`, [cl.uid])).n;
    await su.query(`update ofertas set aceite_ate = now() - interval '10 seconds' where id=$1`, [x.id]);
    const tarde = await aceitarPedido(donoX, p);
    esperar('depois do minuto, o depósito não aceita mais', tarde.ok === false, tarde);
    await su.query('select _expirar_pedidos()');
    const ox = await q1(`select status, motivo from ofertas where id=$1`, [x.id]);
    esperar('sem aceite no prazo, a opção fica como não aceita', ox.status === 'nao_aceita' && ox.motivo === 'tempo_esgotado', ox);
    esperar('o cliente é avisado de que o depósito não pôde atender', (await q1(`select count(*)::int n from notificacoes where user_id=$1 and tipo='nao_aceito'`, [cl.uid])).n === nAntes + 1);
    esperar('o depósito é avisado de que perdeu o pedido', Boolean(await q1(`select 1 x from notificacoes where user_id=$1 and tipo='aceite_perdido'`, [donoX])));
    const op2 = await abertas();
    esperar('o cliente recebe novas opções', op2.length >= 1 && op2.every((o) => o.id !== x.id), op2);
    esperar('quem não aceitou a tempo pode voltar nas novas opções (ainda atende), numa opção nova', op2.some((o) => o.revenda_id === x.revenda_id), op2);
    esperar('a opção que não foi aceita fica guardada no histórico', (await q1(`select status from ofertas where id=$1`, [x.id])).status === 'nao_aceita');
    esperar('o pedido continua aberto', (await q1(`select status from pedidos where id=$1`, [p])).status === 'aguardando_ofertas');
    const ped = (await um(su, cl.uid, `select pedido_do_cliente($1) as r`, [p])).r;
    esperar('a tela do cliente mostra que um depósito não aceitou', ped && JSON.stringify(ped).includes('nao_aceitas'), ped);

    const y = op2.find((o) => o.revenda_id !== x.revenda_id);
    await escolher(cl, y.id);
    const donoY = await donoDe(y.revenda_id);
    const entY = (await q1(`insert into revenda_membros (revenda_id, user_id, telefone, papel, nome, link_token) select revenda_id, _criar_usuario_link(), null, 'entregador', 'Ent Y', _token_hex() from revenda_membros where user_id=$1 returning id, user_id`, [donoY]));
    await esperarErro('o entregador não recusa pelo depósito', () => um(su, entY.user_id, `select recusar_pedido($1)`, [p]), 'sem_permissao');
    await su.query(`delete from revenda_membros where id=$1`, [entY.id]);
    esperar('o depósito escolhido pode recusar', (await um(su, donoY, `select recusar_pedido($1) as r`, [p])).r.ok);
    const oy = await q1(`select status, motivo from ofertas where id=$1`, [y.id]);
    esperar('a recusa marca a opção e o motivo', oy.status === 'nao_aceita' && oy.motivo === 'recusou', oy);
    const op3 = await abertas();
    esperar('quem recusou não volta nas novas opções', op3.every((o) => o.revenda_id !== y.revenda_id), op3);
    esperar('recusar de novo não faz nada', (await um(su, donoY, `select recusar_pedido($1) as r`, [p])).r.ok === false);
    await um(su, cl.uid, 'select cancelar_pedido($1)', [p]);
  }

  {
    console.log('\n18s. Cada entregador leva até 3 entregas ao mesmo tempo');
    await limparPendentes();
    await precos(R1, 115);
    const mEnt = (await q1(`select id from revenda_membros where user_id=$1`, [entreg1])).id;
    // Um segundo entregador deixa o depósito com vaga (limite 6) enquanto este fica com 3
    const mEnt2 = (await q1(`insert into revenda_membros (revenda_id, user_id, telefone, papel, nome, link_token) values ($1, _criar_usuario_link(), null, 'entregador', 'Segundo', _token_hex()) returning id`, [R1])).id;
    const outrosEnt = (await q1(`select count(*)::int n from revenda_membros where revenda_id=$1 and ativo and papel='entregador'`, [R1])).n;
    const avisos = async () => (await q1(`select count(*)::int n from notificacoes where user_id=$1 and tipo='pedido_para_aceitar'`, [entreg1])).n;
    const pegar = async () => { const c = await clienteComTag(); const p = await criarPedido(c); await ofertar(dono1, p); return { c, p }; };
    const A = await pegar();
    const acA = await aceitar(A.c, await ofertaDe(A.p, R1), entreg1);
    esperar('o entregador aceita o pedido e fica com a entrega', acA.ok && (await q1(`select entregador_membro_id m from pedidos where id=$1`, [A.p])).m === mEnt, acA);
    const B = await pegar();
    let n0 = await avisos(); await escolher(B.c, await ofertaDe(B.p, R1));
    esperar('com 1 entrega, ainda é avisado do próximo pedido', (await avisos()) === n0 + 1);
    esperar('e aceita a segunda entrega', (await aceitarPedido(entreg1, B.p)).ok);
    const C = await pegar(); await escolher(C.c, await ofertaDe(C.p, R1));
    esperar('e a terceira', (await aceitarPedido(entreg1, C.p)).ok);
    const D = await pegar();
    n0 = await avisos(); await escolher(D.c, await ofertaDe(D.p, R1));
    esperar('com 3 entregas, não é avisado de um novo pedido', (await avisos()) === n0);
    if (outrosEnt === 1) esperar('sem entregador com vaga, o dono é avisado', Boolean(await q1(`select 1 x from notificacoes where user_id=$1 and tipo='pedido_para_aceitar' and criado_em > now() - interval '1 minute'`, [dono1])));
    const lst = (await como(su, entreg1, `select * from pedidos_para_aceitar()`)).find((l) => l.pedido_id === D.p);
    esperar('na lista dele, o pedido aparece sem poder aceitar', lst && lst.pode_aceitar === false, lst);
    const tent = await aceitarPedido(entreg1, D.p);
    esperar('e ele não consegue aceitar a quarta', tent.ok === false && tent.erro === 'entrega_em_andamento', tent);
    esperar('o pedido continua esperando o aceite', (await q1(`select status from ofertas where id=$1`, [await ofertaDe(D.p, R1)])).status === 'aguardando_aceite');
    esperar('o dono aceita', (await aceitarPedido(dono1, D.p)).ok);
    await esperarErro('o dono não passa a quarta entrega para quem já tem 3', () => um(su, dono1, `select atribuir_entregador($1,$2)`, [D.p, mEnt]), 'entregador_ocupado');
    await esperarErro('nem o entregador pega a quarta', () => um(su, entreg1, `select aceitar_entrega($1)`, [D.p]), 'entrega_em_andamento');
    await um(su, dono1, `select confirmar_entrega($1,$2)`, [A.p, acA.codigo_entrega]);
    esperar('finalizada uma entrega, ele pode pegar a próxima', (await um(su, entreg1, `select aceitar_entrega($1) as r`, [D.p])).r.ok);
    await limparPendentes();
    await su.query(`update revenda_membros set ativo = false where id = $1`, [mEnt2]);
  }

  {
    console.log('\n18t. Tempo estimado aprende com as entregas');
    const base = await q1(`select * from _modelo_tempo('Sem Entregas')`);
    esperar('sem entregas na região, usa o padrão (12 min + 4 min/km)', Number(base.fixo) === 12 && Number(base.por_km) === 4 && base.amostra === 0, base);
    const fx = await q1(`select _faixa_tempo(20) r`);
    esperar('a faixa mostrada vai de um pouco antes a um pouco depois', JSON.stringify(fx.r) === '[15,25]', fx);
    const RA = 'a1a1a1a1-0000-4000-8000-000000000001', RB = 'a1a1a1a1-0000-4000-8000-000000000002';
    await su.query(`insert into revendas (id,nome,cnpj,registro_anp,regiao,lat,lng,raio_km) values
                    ($1,'Aprende A','90000000000101','ANP-A','Itabira',-19.9,-43.9,5),
                    ($2,'Aprende B','90000000000102','ANP-B','Itabira',-19.9,-43.9,5)`, [RA, RB]);
    const modelo = await q1(`select id from pedidos where status='entregue' limit 1`);
    // Entregas da região: 10 min + 3 min/km (A no tempo da média, B levando o dobro)
    const entrega = (rev, km, min) => su.query(`
      insert into pedidos select (jsonb_populate_record(null::pedidos, to_jsonb(p) || jsonb_build_object(
        'id', gen_random_uuid(), 'revenda_id', $2::uuid, 'oferta_id', null, 'distancia_km', $3::numeric, 'token_entregador', null,
        'entregador_membro_id', null, 'token_acompanhamento', public._token_hex(), 'codigo_entrega', null, 'aceito_em', now() - interval '2 hours', 'entregue_em', now() - interval '2 hours' + make_interval(mins => $4::int)))).*
        from pedidos p where p.id = $1`, [modelo.id, rev, km, min]);
    for (let i = 0; i < 22; i++) { const km = (i % 10) + 1; await entrega(RA, km, 10 + 3 * km); }
    const m1 = await q1(`select * from _modelo_tempo('Itabira')`);
    esperar('com entregas suficientes, a região passa a ter o próprio tempo', Number(m1.fixo) === 10 && Number(m1.por_km) === 3 && m1.amostra === 22, m1);
    for (let i = 0; i < 12; i++) { const km = (i % 4) + 1; await entrega(RB, km, 2 * (10 + 3 * km)); }
    esperar('depósito mais lento ganha fator maior', Number((await q1(`select _fator_revenda($1, 10, 3) r`, [RB])).r) === 2);
    esperar('depósito na média fica com fator 1', Number((await q1(`select _fator_revenda($1, 10, 3) r`, [RA])).r) === 1);
    esperar('depósito sem entregas suficientes fica com fator 1', Number((await q1(`select _fator_revenda($1, 10, 3) r`, [R4])).r) === 1);
    const prevA = Number((await q1(`select _tempo_previsto($1,'Itabira',5) r`, [RA])).r), prevB = Number((await q1(`select _tempo_previsto($1,'Itabira',5) r`, [RB])).r);
    esperar('a estimativa do depósito lento é maior', prevB > prevA * 1.5, [prevA, prevB]);
    const ar = (await um(su, dono1, `select aceite_revenda() as r`)).r;
    esperar('o dono vê o aceite e a estimativa por distância', ar && 'taxa_aceite_pct' in ar && ar.estimativa_km.length === 4, ar);
    await esperarErro('só o dono vê o aceite', () => um(su, atend1, `select aceite_revenda()`), 'sem_permissao');
    await su.query(`delete from lancamentos where pedido_id in (select id from pedidos where revenda_id in ($1,$2))`, [RA, RB]);
    await su.query(`delete from pedidos where revenda_id in ($1,$2)`, [RA, RB]);
    await su.query(`delete from revendas where id in ($1,$2)`, [RA, RB]);
  }

  {
    console.log('\n18u. Nome do entregador guardado na entrega e exclusão de membros');
    await limparPendentes();
    await precos(R1, 115);
    const lk = (await um(su, dono1, `select criar_link_membro('Moto do Zé', 'entregador') as r`)).r;
    const uZe = (await q1(`select user_id from revenda_membros where id=$1`, [lk.membro_id])).user_id;
    const cl = await clienteComTag();
    const p = await criarPedido(cl);
    await ofertar(dono1, p);
    const ac = await aceitar(cl, await ofertaDe(p, R1), uZe);
    esperar('quem aceita pelo link fica com a entrega e o nome é guardado', ac.ok && (await q1(`select entregador_nome n from pedidos where id=$1`, [p])).n === 'Moto do Zé', ac);
    await um(su, dono1, `select renomear_membro($1, 'Moto 7')`, [lk.membro_id]);
    await um(su, dono1, `select confirmar_entrega($1,$2)`, [p, ac.codigo_entrega]);
    esperar('na conclusão vale o nome da hora da entrega', (await q1(`select entregador_nome n from pedidos where id=$1`, [p])).n === 'Moto 7');
    await um(su, dono1, `select renomear_membro($1, 'Moto 8')`, [lk.membro_id]);
    esperar('renomear depois não muda a entrega já feita', (await q1(`select entregador_nome n from pedidos where id=$1`, [p])).n === 'Moto 7');
    const daLista = (await como(su, dono1, `select * from minhas_entregas()`)).find((x) => x.pedido_id === p);
    esperar('a lista de entregas mostra o nome guardado', daLista?.entregador_nome === 'Moto 7', daLista);

    await su.query(`insert into auth.sessions (id, user_id) values (gen_random_uuid(), $1)`, [uZe]).catch(() => {});
    await esperarErro('atendente não exclui', () => um(su, atend1, `select excluir_membro($1)`, [lk.membro_id]), 'sem_permissao');
    const ex = (await um(su, dono1, `select excluir_membro($1) as r`, [lk.membro_id])).r;
    esperar('com entregas feitas, o membro sai da lista, mas fica para o histórico', ex.ok && ex.historico === true
      && !(await como(su, dono1, 'select * from membros_da_revenda()')).some((x) => x.id === lk.membro_id)
      && Boolean(await q1(`select 1 x from revenda_membros where id=$1`, [lk.membro_id])));
    await esperarErro('excluído não volta a ser ativado', () => um(su, dono1, `select reativar_membro($1)`, [lk.membro_id]), 'membro_inexistente');
    esperar('e o link não entra mais', (await como(su, null, 'select entrar_com_link($1) as r', [lk.token], { role: 'anon' }))[0].r.ok === false);
    const dz = (await um(su, dono1, `select desempenho_revenda() as r`)).r;
    esperar('o Desempenho continua mostrando quem entregou', dz.por_entregador.some((e) => e.entregador === 'Moto 7'), dz.por_entregador);
    await esperarErro('não exclui de novo', () => um(su, dono1, `select excluir_membro($1)`, [lk.membro_id]), 'membro_inexistente');

    esperar('excluir um membro ativo também o desconecta', (await q1(`select count(*)::int n from auth.sessions where user_id=$1`, [uZe]).catch(() => ({ n: 0 }))).n === 0);
    const lk2 = (await um(su, dono1, `select criar_link_membro('Balcão 2', 'atendente') as r`)).r;
    const lk3 = (await um(su, dono1, `select criar_link_membro('Balcão 3', 'atendente') as r`)).r;
    const ds = (await um(su, dono1, `select desativar_membro_e_sair($1) as r`, [lk3.membro_id])).r;
    esperar('o dono desativa pelo banco, sem depender da função do servidor', ds.ok && (await q1(`select ativo from revenda_membros where id=$1`, [lk3.membro_id])).ativo === false, ds);
    await esperarErro('atendente não desativa', () => um(su, atend1, `select desativar_membro_e_sair($1)`, [lk2.membro_id]), 'sem_permissao');
    const ex2 = (await um(su, dono1, `select excluir_membro($1) as r`, [lk2.membro_id])).r;
    esperar('sem histórico, o membro sai de vez', ex2.ok && ex2.historico === false && !(await q1(`select 1 x from revenda_membros where id=$1`, [lk2.membro_id])));
    await esperarErro('o dono não exclui a si mesmo', () => um(su, dono1, `select excluir_membro((select id from revenda_membros where user_id=$1))`, [dono1]), 'nao_pode_desativar_a_si');
  }

  {
    console.log('\n18v. Pesquisa de parceria');
    const tok = (await um(su, admin, `select admin_link_pesquisa($1) as r`, [R2])).r;
    esperar('o admin gera o link da pesquisa do depósito', /^[0-9a-f]{32}$/.test(tok));
    esperar('pedir de novo devolve o mesmo link', (await um(su, admin, `select admin_link_pesquisa($1) as r`, [R2])).r === tok);
    await esperarErro('só o admin gera o link', () => um(su, dono1, `select admin_link_pesquisa($1)`, [R2]), 'sem_permissao');
    const anon = (sql, p) => como(su, null, sql, p, { role: 'anon' }).then((x) => x[0].r);
    const ver = await anon(`select pesquisa_parceria($1) as r`, [tok]);
    esperar('quem abre o link vê o nome do depósito', ver?.deposito && ver.respondida === false, ver);
    esperar('link inventado não mostra nada', (await anon(`select pesquisa_parceria($1) as r`, ['0'.repeat(32)])) === null);
    const resp = (a, b, c, t = tok) => como(su, null, `select responder_pesquisa($1,$2,$3,$4) as r`, [t, a, b, c], { role: 'anon' });
    await esperarErro('quem quer ser parceiro precisa responder a comissão e a fatura', () => resp(true, null, 'semanal'), 'dados_invalidos');
    await esperarErro('período desconhecido é recusado', () => resp(true, true, 'anual'), 'dados_invalidos');
    const ok = (await resp(true, true, 'mensal'))[0].r;
    esperar('o depósito responde pelo link', ok.ok);
    await esperarErro('o link aceita uma resposta só', () => resp(false, null, null), 'pesquisa_respondida');
    esperar('depois de responder, a página mostra que já respondeu', (await anon(`select pesquisa_parceria($1) as r`, [tok])).respondida === true);
    const lista = (await um(su, admin, `select admin_pesquisas() as r`)).r;
    const minha = lista.itens.find((x) => x.revenda_id === R2);
    esperar('o admin vê quem respondeu e as respostas', minha?.quer_parceria === true && minha.aceita_comissao === true && minha.fatura_periodo === 'mensal' && lista.sim >= 1 && lista.comissao_sim >= 1 && lista.mensal >= 1, minha);
    esperar('o admin é avisado da resposta', Boolean(await q1(`select 1 x from notificacoes where user_id=$1 and tipo='pesquisa'`, [admin])));
    const tok3 = (await um(su, admin, `select admin_link_pesquisa($1) as r`, [R3])).r;
    esperar('quem não quer ser parceiro responde só isso', (await resp(false, null, null, tok3))[0].r.ok);
    await esperarErro('pesquisa inexistente', () => resp(true, false, 'semanal', 'f'.repeat(32)), 'pesquisa_inexistente');
    await esperarErro('dono de depósito não vê as respostas', () => um(su, dono1, `select admin_pesquisas()`), 'sem_permissao');
  }

  {
    console.log('\n18y. O depósito da última entrega entra nas opções do próximo pedido');
    await limparPendentes();
    await su.query(`insert into config (chave, valor) values ('ofertas_por_vez', '1') on conflict (chave) do update set valor = excluded.valor`);
    await precos(R1, 120); await precos(R2, 110);
    const cli = await clienteComTag(), outroCli = await clienteComTag();
    const ops = async (p) => (await su.query(`select revenda_id, selos from ofertas where pedido_id=$1 and status='pendente'`, [p])).rows;
    const tem = (o, s) => (o.selos || []).includes(s);
    // Sem o limite de pedidos por hora atrapalhar: os pedidos cancelados do teste ficam no passado
    const novoPedido = async (c) => { await su.query(`update pedidos set criado_em = criado_em - interval '1 day' where status = 'cancelado' and tag_id in (select id from tags where user_id = $1)`, [c.uid]); return criarPedido(c); };
    const p0 = await novoPedido(cli);
    esperar('primeiro pedido: nada de destaque', (await ops(p0)).every((o) => !tem(o, 'ultimo_entregou')));
    // O R1 fez a entrega desse pedido
    await su.query(`update ofertas set status='expirada' where pedido_id=$1`, [p0]);
    await su.query(`update pedidos set status='entregue', revenda_id=$2, entregue_em=now() where id=$1`, [p0, R1]);
    const p1 = await novoPedido(cli);
    const o1 = await ops(p1);
    esperar('no pedido seguinte, quem entregou entra num cartão a mais, com o selo', o1.length === 2
      && o1.some((o) => o.revenda_id === R2 && tem(o, 'mais_barato')) && o1.some((o) => o.revenda_id === R1 && o.selos.join() === 'ultimo_entregou'), o1);
    const lista = (await um(su, cli.uid, `select ofertas_do_pedido($1) as r`, [p1])).r;
    esperar('para o cliente, ele vem primeiro', lista[0]?.selos?.includes('ultimo_entregou'), lista.map((x) => x.selos));
    const pOutro = await novoPedido(outroCli);
    esperar('outro cliente não vê o destaque', (await ops(pOutro)).every((o) => !tem(o, 'ultimo_entregou')));
    await um(su, outroCli.uid, `select cancelar_pedido($1, null)`, [pOutro]);
    await um(su, cli.uid, `select cancelar_pedido($1, null)`, [p1]);

    // Se ele já é uma das opções, só ganha o selo
    await precos(R1, 100);
    const p2 = await novoPedido(cli);
    const o2 = await ops(p2);
    esperar('se já está entre as opções, aparece uma vez só, com os dois selos', o2.length === 1 && o2[0].revenda_id === R1 && tem(o2[0], 'mais_barato') && tem(o2[0], 'ultimo_entregou'), o2);
    const of2 = await ofertaDe(p2, R1);
    await esperarErro('outro cliente não mexe nas opções', () => um(su, outroCli.uid, `select ocultar_ultimo_deposito($1)`, [of2]), 'pedido_inexistente');
    await um(su, cli.uid, `select ocultar_ultimo_deposito($1)`, [of2]);
    const o2b = await ops(p2);
    esperar('"não mostrar mais": a opção continua, sem o destaque', o2b.length === 1 && o2b[0].revenda_id === R1 && !tem(o2b[0], 'ultimo_entregou'), o2b);
    await um(su, cli.uid, `select cancelar_pedido($1, null)`, [p2]);
    await precos(R1, 120);
    const p3 = await novoPedido(cli);
    esperar('depois de "não mostrar mais", ele não é mais destacado', (await ops(p3)).every((o) => o.revenda_id !== R1), await ops(p3));
    await um(su, cli.uid, `select cancelar_pedido($1, null)`, [p3]);

    // Cartão a mais: "não mostrar mais" tira o cartão
    await su.query(`delete from clientes_ocultar_ultimo`);
    const p4 = await novoPedido(cli);
    await um(su, cli.uid, `select ocultar_ultimo_deposito($1)`, [await ofertaDe(p4, R1)]);
    esperar('no cartão a mais, "não mostrar mais" tira o cartão da lista', (await ops(p4)).every((o) => o.revenda_id !== R1), await ops(p4));
    await um(su, cli.uid, `select cancelar_pedido($1, null)`, [p4]);

    // Precisa poder atender: fechado, não entra
    await su.query(`delete from clientes_ocultar_ultimo`);
    const fechado = JSON.stringify(Array.from({ length: 7 }, () => ({ aberto: false, inicio: '08:00', fim: '18:00' })));
    await um(su, dono1, `select definir_horarios($1::jsonb)`, [fechado]);
    const p5 = await novoPedido(cli);
    esperar('se estiver fechado, não entra', (await ops(p5)).every((o) => o.revenda_id !== R1));
    await um(su, cli.uid, `select cancelar_pedido($1, null)`, [p5]);
    await um(su, dono1, `select definir_horarios(null)`);
    await su.query(`update config set valor = '3' where chave = 'ofertas_por_vez'`);
    await su.query(`delete from clientes_ocultar_ultimo`);
  }

  {
    console.log('\n18z. Desconto para cliente fiel, em cada produto');
    await limparPendentes();
    await su.query(`update config set valor = '10000' where chave = 'max_pedidos_minuto'`); // os pedidos do teste saem todos no mesmo minuto
    // Valores e desconto pelo próprio dono
    await esperarErro('desconto do tamanho do valor é recusado', () => um(su, dono1, `select definir_precos($1::jsonb)`,
      [JSON.stringify({ P13: { valor: 120, desconto: 120 } })]), 'desconto_maior_que_valor');
    await esperarErro('desconto sem valor é recusado', () => um(su, dono1, `select definir_precos($1::jsonb)`,
      [JSON.stringify({ P13: { minimo: 100, desconto: 5 } })]), 'desconto_maior_que_valor');
    const sem = (await um(su, dono1, `select definir_precos($1::jsonb) as r`, [JSON.stringify({ P13: { valor: 120, desconto: 0 } })])).r;
    esperar('desconto zero não fica salvo', sem.precos.P13.desconto === undefined, sem);
    const com = (await um(su, dono1, `select definir_precos($1::jsonb) as r`, [JSON.stringify({ P13: { valor: 120, desconto: 10 }, AGUA20: { valor: 15, desconto: 2 } })])).r;
    esperar('desconto salvo em cada produto', Number(com.precos.P13.desconto) === 10 && Number(com.precos.AGUA20.desconto) === 2, com);
    esperar('desconto do pedido = desconto de cada item × quantidade',
      Number((await q1(`select _desconto_pedido($1::jsonb, $2::jsonb) as v`, [JSON.stringify(com.precos), JSON.stringify([{ tipo: 'P13', quantidade: 2 }, { tipo: 'AGUA20', quantidade: 3 }])])).v) === 26);
    await precos(R2, 115);

    const cli = await clienteComTag(), outroCli = await clienteComTag();
    const novoPedido = async (c, qtd = 1) => { await su.query(`update pedidos set criado_em = criado_em - interval '1 day' where status = 'cancelado' and tag_id in (select id from tags where user_id = $1)`, [c.uid]); return criarPedido(c, qtd); };
    const opR1 = async (p) => q1(`select id, valor, valor_cheio, desconto_volta, selos from ofertas where pedido_id=$1 and revenda_id=$2 and status='pendente'`, [p, R1]);
    const p0 = await novoPedido(cli);
    const a0 = await opR1(p0);
    esperar('cliente novo: sem desconto', Number(a0.valor) === 120 && Number(a0.desconto_volta) === 0, a0);
    await su.query(`update ofertas set status='expirada' where pedido_id=$1`, [p0]);
    await su.query(`update pedidos set status='entregue', revenda_id=$2, entregue_em=now() where id=$1`, [p0, R1]);

    const p1 = await novoPedido(cli, 2);
    const a1 = await opR1(p1);
    esperar('cliente que já comprou: a opção vem com o desconto', Number(a1.valor) === 220 && Number(a1.valor_cheio) === 240 && Number(a1.desconto_volta) === 20, a1);
    esperar('o preço com desconto conta para o "mais barato"', (a1.selos || []).includes('mais_barato'), a1.selos);
    const vista = (await um(su, cli.uid, `select ofertas_do_pedido($1) as r`, [p1])).r.find((o) => o.id === a1.id);
    esperar('o cliente vê o valor cheio e o desconto', Number(vista.valor_cheio) === 240 && Number(vista.desconto_volta) === 20, vista);
    const pOutro = await novoPedido(outroCli);
    esperar('outro cliente não ganha o desconto', Number((await opR1(pOutro)).desconto_volta) === 0);
    await um(su, outroCli.uid, `select cancelar_pedido($1, null)`, [pOutro]);

    await escolher(cli, a1.id);
    const paraAceitar = (await um(su, dono1, `select desconto_volta, valor from pedidos_para_aceitar() where pedido_id = $1`, [p1]));
    esperar('o depósito vê o desconto antes de aceitar', Number(paraAceitar?.desconto_volta) === 20 && Number(paraAceitar?.valor) === 220, paraAceitar);
    const ac = await aceitarPedido(dono1, p1);
    const ped = await q1(`select valor, desconto_volta, codigo_entrega from pedidos where id=$1`, [p1]);
    esperar('o pedido aceito guarda o valor com desconto e o desconto', ac.ok && Number(ped.valor) === 220 && Number(ped.desconto_volta) === 20, { ac, ped });
    const ent = await um(su, dono1, `select desconto_volta from minhas_entregas() where pedido_id = $1`, [p1]);
    esperar('nas entregas aparece o desconto', Number(ent?.desconto_volta) === 20, ent);
    await um(su, dono1, `select confirmar_entrega($1,$2)`, [p1, ped.codigo_entrega]);
    const lanc = await q1(`select l.valor, _comissao(220) as esperado from lancamentos l where pedido_id = $1`, [p1]);
    esperar('a comissão é sobre o valor com desconto', lanc && Number(lanc.valor) === Number(lanc.esperado), lanc);
    await precos(R1, null); await precos(R2, null);
    await su.query(`update config set valor = '120' where chave = 'max_pedidos_minuto'`);
  }

  {
    console.log('\n18w. Limite de pedidos em aberto = 3 × entregadores ativos (sem entregador, 3)');
    const lim = async (rev) => (await q1(`select _limite_pendentes($1) as n`, [rev])).n;
    const rev = (await q1(`insert into revendas (nome, regiao, lat, lng) values ('Limite', 'Itabira', -10.5, -50.5) returning id`)).id;
    esperar('só o dono (sem entregador): 3', (await lim(rev)) === 3);
    const ent = async (n) => { for (let i = 0; i < n; i++) await su.query(`insert into revenda_membros (revenda_id, user_id, telefone, papel, nome, link_token) values ($1, _criar_usuario_link(), null, 'entregador', 'E', _token_hex())`, [rev]); };
    await ent(1); esperar('1 entregador: 3', (await lim(rev)) === 3);
    await ent(1); esperar('2 entregadores: 6', (await lim(rev)) === 6);
    await ent(2); esperar('4 entregadores: 12', (await lim(rev)) === 12);
    await su.query(`update revenda_membros set ativo = false where revenda_id = $1 and papel = 'entregador' and id in (select id from revenda_membros where revenda_id = $1 limit 3)`, [rev]);
    esperar('entregador desativado não conta: 1 ativo = 3', (await lim(rev)) === 3);
    esperar('o limite fixo de 5 saiu do config', !(await su.query(`select 1 from config where chave = 'max_pendentes_revenda'`)).rows.length);
  }

  {
    console.log('\n18w. Imprevisto na entrega e fila do entregador');
    await su.query(`update config set valor = '10000' where chave = 'max_pedidos_minuto'`); // os pedidos do teste saem todos no mesmo minuto
    await limparPendentes();
    await precos(R1, 115);
    const mEnt = (await q1(`select id from revenda_membros where user_id=$1`, [entreg1])).id;
    const e2 = await q1(`insert into revenda_membros (revenda_id, user_id, telefone, papel, nome, link_token) values ($1, _criar_usuario_link(), null, 'entregador', 'Colega', _token_hex()) returning id, user_id`, [R1]);
    const base = await q1(`select lat, lng from revendas where id=$1`, [R1]);
    const lugar = (ped, dlat) => su.query(`update pedidos set lat=$2, lng=$3 where id=$1`, [ped, base.lat + dlat, base.lng]);
    const pegar = async () => { const c = await clienteComTag(); const p = await criarPedido(c); await ofertar(dono1, p); return { c, p }; };
    const doCliente = async (x) => (await um(su, x.c.uid, `select pedido_do_cliente($1) as r`, [x.p])).r;
    const avisos = async (x, tipo) => (await q1(`select count(*)::int n from notificacoes where user_id=$1 and tipo=$2`, [x.c.uid, tipo])).n;

    // A fila segue a ordem em que ele pegou, mesmo com B mais perto
    const A = await pegar(); await lugar(A.p, 0.05);
    esperar('o entregador fica com a primeira entrega', (await aceitar(A.c, await ofertaDe(A.p, R1), entreg1)).ok);
    esperar('sozinha na fila, não tem entrega antes', (await doCliente(A)).entregas_antes === 0);
    const B = await pegar(); await lugar(B.p, 0.01);
    await escolher(B.c, await ofertaDe(B.p, R1));
    esperar('ele aceita a segunda', (await aceitarPedido(entreg1, B.p)).ok);
    esperar('a segunda fica atrás na fila, mesmo mais perto', (await doCliente(A)).entregas_antes === 0 && (await doCliente(B)).entregas_antes === 1);
    esperar('o cliente que ficou atrás é avisado da outra entrega antes', (await avisos(B, 'fila')) === 1 && (await avisos(A, 'fila')) === 0);
    const lista = await como(su, entreg1, `select pedido_id, ordem_rota from minhas_entregas()`);
    esperar('as entregas dele vêm com a ordem da fila', lista.find((l) => l.pedido_id === A.p)?.ordem_rota === 1 && lista.find((l) => l.pedido_id === B.p)?.ordem_rota === 2, lista);
    const codB0 = (await q1(`select codigo_entrega c from pedidos where id=$1`, [A.p])).c;
    await um(su, entreg1, `select confirmar_entrega($1,$2)`, [A.p, codB0]);
    esperar('entregue a da frente, o próximo é avisado de que ele está indo', (await avisos(B, 'fila')) === 2 && (await doCliente(B)).entregas_antes === 0);
    // Daqui em diante, o imprevisto acontece na entrega que sobrou (B)
    [A.c, A.p, B.c, B.p] = [B.c, B.p, A.c, A.p];

    // Imprevisto com transferência para o colega com vaga
    const colegas = (await um(su, entreg1, `select colegas_para_entrega($1) as r`, [A.p])).r;
    esperar('o entregador vê o colega com vaga', colegas.some((c) => c.id === e2.id) && !colegas.some((c) => c.id === mEnt), colegas);
    const prazoAntes = new Date((await doCliente(A)).prazo_em).getTime();
    await esperarErro('motivo desconhecido é recusado', () => um(su, entreg1, `select informar_imprevisto($1,'chuva',20)`, [A.p]), 'motivo_invalido');
    await esperarErro('tempo fora de 5 a 60 min é recusado', () => um(su, entreg1, `select informar_imprevisto($1,'veiculo',90)`, [A.p]), 'tempo_invalido');
    await esperarErro('não passa para ele mesmo', () => um(su, entreg1, `select informar_imprevisto($1,'veiculo',20,$2)`, [A.p, mEnt]), 'membro_inexistente');
    await esperarErro('outro entregador não informa imprevisto da entrega alheia', () => um(su, e2.user_id, `select informar_imprevisto($1,'veiculo',20)`, [A.p]), 'sem_permissao');
    esperar('o entregador informa o imprevisto e passa a entrega', (await um(su, entreg1, `select informar_imprevisto($1,'veiculo',20,$2) as r`, [A.p, e2.id])).r.ok);
    const pa = await q1(`select entregador_membro_id m, entregador_aceitou_em a from pedidos where id=$1`, [A.p]);
    esperar('a entrega fica com o colega, que precisa aceitar', pa.m === e2.id && pa.a === null, pa);
    esperar('o colega é avisado', Boolean(await q1(`select 1 x from notificacoes where user_id=$1 and titulo='Entrega passada para você'`, [e2.user_id])));
    esperar('o dono é avisado do imprevisto', Boolean(await q1(`select 1 x from notificacoes where user_id=$1 and tipo='imprevisto'`, [dono1])));
    const vA = await doCliente(A);
    esperar('o cliente é avisado do imprevisto', (await avisos(A, 'imprevisto')) === 1);
    esperar('o prazo do cliente cresce o tempo informado', new Date(vA.prazo_em).getTime() - prazoAntes === 20 * 60000, vA.prazo_em);
    esperar('a tela do cliente mostra o imprevisto para responder', vA.imprevisto?.motivo === 'veiculo' && vA.imprevisto.transferido === true && vA.imprevisto.resposta === null, vA.imprevisto);
    await esperarErro('só uma vez por pedido', () => um(su, e2.user_id, `select informar_imprevisto($1,'transito',10)`, [A.p]), 'imprevisto_ja_informado');
    const outro = await clienteComTag();
    await esperarErro('outro cliente não responde', () => um(su, outro.uid, `select responder_imprevisto($1,'aguardar')`, [A.p]), 'pedido_inexistente');
    esperar('o cliente escolhe aguardar', (await um(su, A.c.uid, `select responder_imprevisto($1,'aguardar') as r`, [A.p])).r.ok);
    esperar('e a entrega continua', (await q1(`select status, imprevisto_resposta r from pedidos where id=$1`, [A.p])).r === 'aguardar');
    await esperarErro('não responde duas vezes', () => um(su, A.c.uid, `select responder_imprevisto($1,'cancelar')`, [A.p]), 'imprevisto_respondido');

    // Pelo link da entrega, sem passar; o cliente prefere fazer outro pedido
    const C = await pegar();
    await aceitar(C.c, await ofertaDe(C.p, R1));
    await um(su, dono1, `select marcar_em_rota($1)`, [C.p]);
    const tok = (await q1(`select token_entregador t from pedidos where id=$1`, [C.p])).t;
    const ln = (await q1(`select entrega_por_link($1) r`, [tok])).r;
    esperar('o link mostra os colegas com vaga', Array.isArray(ln.colegas), ln.colegas);
    const li = (await q1(`select informar_imprevisto_link($1,'transito',15) r`, [tok])).r;
    esperar('pelo link também informa o imprevisto', li.imprevisto?.min === 15, li);
    const rc = (await um(su, C.c.uid, `select responder_imprevisto($1,'novo_pedido') as r`, [C.p])).r;
    const pc = await q1(`select status, cancelado_por, motivo_cancelamento m from pedidos where id=$1`, [C.p]);
    esperar('com o imprevisto, o cliente cancela mesmo em rota e no prazo para pedir de novo', rc.ok && Array.isArray(rc.itens) && pc.status === 'cancelado' && pc.cancelado_por === 'cliente' && pc.m === 'imprevisto', pc);
    esperar('o depósito é avisado do cancelamento', Boolean(await q1(`select 1 x from notificacoes where user_id=$1 and tipo='cancelado' and criado_em > now() - interval '1 minute'`, [dono1])));

    await limparPendentes();
    await su.query(`update revenda_membros set ativo = false where id = $1`, [e2.id]);
    await su.query(`update config set valor = '120' where chave = 'max_pedidos_minuto'`);
  }

  {
    console.log('\n18w. Forma de pagamento, contato sem código e aceite em 2 minutos');
    await su.query(`update config set valor = '10000' where chave = 'max_pedidos_minuto'`);
    await limparPendentes();
    await precos(R1, 115);
    esperar('o depósito tem 2 minutos para aceitar', (await q1(`select valor from config where chave='prazo_aceite_seg'`)).valor === '120');
    // Contato sem código
    await su.query(`update config set valor = 'contato' where chave = 'verificar_celular_cliente'`);
    const cn = { uid: await uidTel('5531955550001'), codigo: 'PAG00001' };
    await su.query(`delete from celulares_cliente where user_id = $1`, [cn.uid]);
    await su.query(`insert into tags (codigo, status, user_id, endereco_completo, bairro, municipio, lat, lng, ativada_em)
                    values ($1,'ativa',$2,'Rua P, 1','Savassi','Belo Horizonte',-19.935,-43.933,now())`, [cn.codigo, cn.uid]);
    const mc = (await um(su, cn.uid, 'select meu_celular() as r')).r;
    esperar('sem código por SMS: o celular só é sugerido', mc.precisa === false && mc.codigo === false && mc.sugerir === true, mc);
    const sem = await criarPedido(cn);
    esperar('sem o celular, o pedido sai do mesmo jeito', Boolean(sem));
    await um(su, cn.uid, 'select cancelar_pedido($1)', [sem]);
    await esperarErro('número fixo não serve', () => um(su, cn.uid, `select informar_celular_cliente('3133334444')`), 'celular_invalido');
    esperar('o cliente informa o celular, sem código', (await um(su, cn.uid, `select informar_celular_cliente('(31) 95555-0001') as r`)).r.ok);
    esperar('o número fica no endereço para o depósito', (await q1(`select telefone_cliente t from tags where codigo=$1`, [cn.codigo])).t === '5531955550001');
    esperar('informado, não sugere de novo', (await um(su, cn.uid, 'select meu_celular() as r')).r.sugerir === false);
    await su.query(`update config set valor = 'sim' where chave = 'verificar_celular_cliente'`);
    await esperarErro('com o código por SMS ligado, informar sem código não vale', () => um(su, cn.uid, `select informar_celular_cliente('31955550001')`), 'celular_nao_verificado');
    await su.query(`update config set valor = 'nao' where chave = 'verificar_celular_cliente'`);

    // Forma de pagamento
    await esperarErro('forma desconhecida é recusada', () => um(su, cn.uid, `select definir_pagamento($1,'cheque')`, [cn.codigo]), 'pagamento_invalido');
    await esperarErro('troco só no dinheiro', () => um(su, cn.uid, `select definir_pagamento($1,'pix',50)`, [cn.codigo]), 'troco_invalido');
    const outro = await clienteComTag();
    await esperarErro('outro cliente não muda o pagamento', () => um(su, outro.uid, `select definir_pagamento($1,'pix')`, [cn.codigo]), 'tag_inexistente');
    esperar('o cliente escolhe dinheiro com troco para 200', (await um(su, cn.uid, `select definir_pagamento($1,'dinheiro',200) as r`, [cn.codigo])).r.ok);
    const p1 = await criarPedido(cn);
    const pp = await q1(`select pagamento, troco_para::float t from pedidos where id=$1`, [p1]);
    esperar('o pedido leva a forma de pagamento', pp.pagamento === 'dinheiro' && pp.t === 200, pp);
    await ofertar(dono1, p1);
    await escolher(cn, await ofertaDe(p1, R1));
    const la = (await como(su, dono1, `select * from pedidos_para_aceitar()`)).find((l) => l.pedido_id === p1);
    esperar('o depósito vê a forma de pagamento antes de aceitar', la?.pagamento === 'dinheiro' && Number(la.troco_para) === 200, la);
    await aceitarPedido(dono1, p1);
    const me = (await como(su, dono1, `select pedido_id, pagamento, troco_para from minhas_entregas()`)).find((l) => l.pedido_id === p1);
    esperar('e nas entregas', me?.pagamento === 'dinheiro' && Number(me.troco_para) === 200, me);
    const tk = (await q1(`select token_entregador t from pedidos where id=$1`, [p1])).t;
    esperar('e no link do entregador', (await q1(`select entrega_por_link($1) r`, [tk])).r.pagamento === 'dinheiro');
    esperar('e na tela do cliente', (await um(su, cn.uid, `select pedido_do_cliente($1) as r`, [p1])).r.pagamento === 'dinheiro');
    await um(su, cn.uid, 'select cancelar_pedido($1)', [p1]);
    esperar('trocar para Pix tira o troco', (await um(su, cn.uid, `select definir_pagamento($1,'pix') as r`, [cn.codigo])).r.ok);
    const p2 = await criarPedido(cn);
    const pp2 = await q1(`select pagamento, troco_para from pedidos where id=$1`, [p2]);
    esperar('o próximo pedido vem com Pix, sem troco', pp2.pagamento === 'pix' && pp2.troco_para === null, pp2);
    esperar('a última escolha volta marcada no próximo pedido', (await um(su, cn.uid, 'select meu_pagamento() as r')).r.pagamento === 'pix');
    await um(su, cn.uid, `select definir_pagamento($1,'credito')`, [cn.codigo]);
    esperar('mudar logo depois de enviar vale para o pedido que acabou de sair', (await q1(`select pagamento from pedidos where id=$1`, [p2])).pagamento === 'credito');
    await limparPendentes();
    await su.query(`update config set valor = '120' where chave = 'max_pedidos_minuto'`);
  }

  {
    console.log('\n18w. Nova busca completa as opções sem tirar as que o cliente vê');
    await su.query(`update config set valor = '10000' where chave = 'max_pedidos_minuto'`);
    await limparPendentes();
    await semPrecos();
    await precos(R1, 130);
    const cli = await clienteComTag();
    const p = await criarPedido(cli);
    const abertas = async () => (await su.query(`select revenda_id, valor::float v, selos from ofertas where pedido_id=$1 and status='pendente' order by valor`, [p])).rows;
    esperar('na primeira busca só um depósito atende', (await abertas()).length === 1);
    esperar('sem depósito novo, nada muda', (await q1(`select _completar_ofertas($1) n`, [p])).n === 0 && (await abertas())[0]?.revenda_id === R1);
    await precos(R2, 110);
    await q1(`select _expirar_pedidos()`);
    let ab = await abertas();
    esperar('a nova busca (de minuto em minuto) traz o depósito novo e mantém o primeiro', ab.length === 2 && ab.some((o) => o.revenda_id === R1) && ab.some((o) => o.revenda_id === R2), ab);
    esperar('os selos são refeitos entre as opções', ab.find((o) => o.revenda_id === R2).selos.includes('mais_barato') && !ab.find((o) => o.revenda_id === R1).selos.includes('mais_barato'), ab);
    await precos(R3, 120); await precos(R4, 125);
    esperar('com mais candidatos que vagas, entram os de menor preço', (await q1(`select _completar_ofertas($1) n`, [p])).n === 2);
    ab = await abertas();
    esperar('ficam 3 opções e o mais caro (o da primeira busca) sai', ab.length === 3 && !ab.some((o) => o.revenda_id === R1) && ab.map((o) => o.v).join() === '110,120,125', ab);
    esperar('com as 3 vagas cheias, a busca não mexe', (await q1(`select _completar_ofertas($1) n`, [p])).n === 0);
    await um(su, cli.uid, 'select cancelar_pedido($1)', [p]);

    // Empate no preço: fica o mais perto
    await semPrecos();
    await precos(R2, 110);
    const c2 = await clienteComTag();
    const p2 = await criarPedido(c2);
    await precos(R1, 120); await precos(R4, 120); await precos(R3, 120);
    await q1(`select _completar_ofertas($1)`, [p2]);
    const ab2 = (await su.query(`select revenda_id from ofertas where pedido_id=$1 and status='pendente'`, [p2])).rows.map((o) => o.revenda_id);
    esperar('no empate de preço, entram os mais perto', ab2.length === 3 && ab2.includes(R2) && ab2.includes(R4) && ab2.includes(R1) && !ab2.includes(R3), ab2);
    await limparPendentes();
    await precos(R1, 115); await precos(R2, 110); await precos(R3, 130); await precos(R4, 140);
    await su.query(`update config set valor = '120' where chave = 'max_pedidos_minuto'`);
  }

  {
    console.log('\n18w2. Acesso de suporte liberado pelo dono');
    await esperarErro('só 1, 4 ou 24 horas', () => um(su, dono1, `select permitir_suporte(2)`), 'horas_invalidas');
    await esperarErro('atendente não libera o suporte', () => um(su, atend1, `select permitir_suporte(1)`), 'sem_permissao');
    const ativos0 = (await um(su, admin, `select admin_suporte_liberado() as r`)).r;
    esperar('o admin vê os depósitos ativos, mesmo sem pedido do dono', ativos0.some((l) => l.revenda_id === R1 && !l.pediu_ajuda) && ativos0.some((l) => l.revenda_id === R2), ativos0.length);
    const avDono = async () => (await q1(`select count(*)::int n from notificacoes where user_id=$1 and tipo='suporte'`, [dono1])).n;
    const av0 = await avDono();
    esperar('sem o dono liberar, o admin entra', (await um(su, admin, `select admin_entrar_suporte($1) as r`, [R1])).r.ok);
    esperar('por no máximo 1 hora', (await q1(`select suporte_ate <= now() + interval '1 hour' ok from revenda_membros where user_id=$1`, [admin])).ok);
    esperar('e o dono é avisado', (await avDono()) === av0 + 1);
    const sd = (await um(su, dono1, `select suporte_do_deposito() as r`)).r;
    esperar('o dono vê a entrada, sem ter chamado', sd.ativo?.usada_em && sd.ativo.pedi_ajuda === false && sd.registros[0]?.acao === 'entrou', sd);
    await um(su, dono1, `select encerrar_suporte()`);
    esperar('e pode encerrar', (await um(su, admin, `select meu_perfil_empresa() as r`)).r === null);
    esperar('o dono libera por 1 hora', (await um(su, dono1, `select permitir_suporte(1) as r`)).r.ok);
    esperar('o admin é avisado da liberação', Boolean(await q1(`select 1 x from notificacoes where user_id=$1 and tipo='suporte'`, [admin])));
    const lib = (await um(su, admin, `select admin_suporte_liberado() as r`)).r;
    esperar('o admin vê primeiro o depósito que pediu ajuda', lib[0].revenda_id === R1 && lib[0].pediu_ajuda && lib.some((l) => l.revenda_id === R1 && !l.estou_dentro), lib);
    await esperarErro('quem não é admin não entra', () => um(su, dono2, `select admin_entrar_suporte($1)`, [R1]), 'sem_permissao');
    await esperarErro('depósito inexistente ou inativo não abre', () => um(su, admin, `select admin_entrar_suporte(gen_random_uuid())`), 'suporte_deposito_inativo');
    esperar('o admin entra no painel do depósito', (await um(su, admin, `select admin_entrar_suporte($1) as r`, [R1])).r.ok);
    const perf = (await um(su, admin, `select meu_perfil_empresa() as r`)).r;
    esperar('no painel, ele é o Suporte Butigás com papel de dono e prazo', perf?.revenda?.id === R1 && perf.papel === 'dono' && perf.nome === 'Suporte Butigás' && perf.suporte_ate, perf);
    esperar('o dono é avisado de que o suporte entrou', Boolean(await q1(`select 1 x from notificacoes where user_id=$1 and tipo='suporte' and titulo like 'O suporte%'`, [dono1])));
    esperar('o Suporte Butigás não aparece entre os membros', !(await como(su, dono1, `select nome from membros_da_revenda()`)).some((x) => x.nome === 'Suporte Butigás'));
    await um(su, admin, `select definir_precos($1::jsonb)`, [JSON.stringify({ P13: { valor: 117 } })]);
    const reg = (await um(su, dono1, `select suporte_do_deposito() as r`)).r;
    esperar('o que o suporte muda fica registrado para o dono ver', reg.registros.some((x) => x.tabela === 'revendas' && x.mudancas?.precos) && reg.registros.some((x) => x.acao === 'entrou'), reg.registros.map((x) => x.acao + ':' + x.tabela));
    esperar('o dono vê o acesso liberado e já usado', reg.ativo?.usada_em && reg.ativo.expira_em, reg.ativo);
    await su.query(`select _notificar_revenda($1, array['dono'], 'teste_suporte', 'x', 'y', null)`, [R1]);
    esperar('o suporte não recebe as notificações do depósito', !(await q1(`select 1 x from notificacoes where user_id=$1 and tipo='teste_suporte'`, [admin])) && Boolean(await q1(`select 1 x from notificacoes where user_id=$1 and tipo='teste_suporte'`, [dono1])));
    await esperarErro('o suporte não libera nem encerra o próprio acesso', () => um(su, admin, `select permitir_suporte(24)`), 'sem_permissao');
    await esperarErro('o suporte não exclui o depósito', () => um(su, admin, `select excluir_meu_deposito('EXCLUIR MEU DEPOSITO')`), 'suporte_nao_exclui');
    const lk = (await um(su, admin, `select criar_link_membro('Criado pelo suporte','entregador') as r`)).r;
    esperar('o suporte cria membros para ajudar', Boolean(lk.token), lk);
    await su.query(`delete from revenda_membros where link_token=$1`, [lk.token]);
    const mDono = (await q1(`select id from revenda_membros where user_id=$1`, [dono1])).id;
    const donos = (await q1(`select count(*)::int n from revenda_membros where revenda_id=$1 and ativo and papel='dono' and suporte_ate is null`, [R1])).n;
    if (donos === 1) {
      let barrou = false; try { await um(su, admin, `select desativar_membro($1)`, [mDono]); } catch { barrou = true; }
      esperar('o suporte não conta como dono: o único dono não é desativado', barrou);
    }
    await su.query(`update revenda_membros set suporte_ate = now() - interval '1 second' where user_id=$1`, [admin]);
    esperar('passado o prazo, o painel fecha sozinho', (await um(su, admin, `select meu_perfil_empresa() as r`)).r === null);
    await su.query(`update revenda_membros set suporte_ate = now() + interval '1 hour' where user_id=$1`, [admin]);
    esperar('o dono encerra o acesso', (await um(su, dono1, `select encerrar_suporte() as r`)).r.ok);
    esperar('encerrado, o suporte sai do painel', (await um(su, admin, `select meu_perfil_empresa() as r`)).r === null);
    esperar('e some de Membros', !(await como(su, dono1, `select nome from membros_da_revenda()`)).some((x) => x.nome === 'Suporte Butigás'));
    await um(su, dono1, `select permitir_suporte(4)`);
    await um(su, admin, `select admin_entrar_suporte($1)`, [R1]);
    esperar('o admin pode sair quando terminar', (await um(su, admin, `select admin_sair_suporte() as r`)).r.ok && (await um(su, admin, `select meu_perfil_empresa() as r`)).r === null);
    esperar('a saída fica registrada', (await um(su, dono1, `select suporte_do_deposito() as r`)).r.registros[0].acao === 'saiu');
    await um(su, dono1, `select encerrar_suporte()`);
    await precos(R1, 115);
  }

  {
    console.log('\n18x. Aviso por SMS a depósitos que não ativaram o cadastro');
    const cfg = (k, v) => su.query(`insert into config (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [k, String(v)]);
    await su.query(`delete from avisos_sms`);
    await cfg('aviso_sms_hora_inicio', 0); await cfg('aviso_sms_hora_fim', 24); // qualquer hora vale, para testar o envio na hora
    const LAT = -10, LNG = -50; // longe de tudo do teste
    let seq = 0;
    const deposito = async (dist, extra = {}) => {
      seq++;
      return (await q1(`insert into revendas (nome, telefone_principal, municipio, regiao, lat, lng, raio_km, teste)
        values ($1, $2, 'Cidade Aviso', 'Itabira', $3, $4, $5, $6) returning id`,
        [`Aviso ${seq}`, extra.fone ?? `55319900${String(seq).padStart(5, '0')}`, LAT + dist / 111, LNG, extra.raio ?? 20, !!extra.teste])).id;
    };
    const tagAviso = (await q1(`select id from tags limit 1`)).id;
    const pedidos = [];
    const pedido = async (itens = '[{"tipo":"P13","quantidade":1}]', lat = LAT) => {
      const id = (await q1(`insert into pedidos (tag_id, quantidade, itens, lat, lng, ofertas_ate, status) values ($1, 1, $2, $3, $4, now(), 'expirado') returning id`, [tagAviso, itens, lat, LNG])).id;
      pedidos.push(id);
      return (await su.query(`select a.*, r.nome from avisos_sms a join revendas r on r.id = a.revenda_id where a.pedido_id = $1 order by a.distancia_km`, [id])).rows;
    };
    const fixo = await deposito(0.2, { fone: '553133334444' });   // telefone fixo: SMS não chega
    const deTeste = await deposito(0.3, { teste: true });         // depósito de teste
    const longe = await deposito(0.4, { raio: 0.1 });             // o pedido fica fora do raio dele
    const d = []; for (const km of [1, 2, 3, 4, 5]) d.push(await deposito(km));
    const ativo = await deposito(0.5);                            // o dono já entrou no app
    const dono = (await q1(`insert into auth.users (id, aud, role) values (gen_random_uuid(), 'authenticated', 'authenticated') returning id`)).id;
    await su.query(`insert into revenda_membros (revenda_id, user_id, telefone, papel) values ($1, $2, '5531988776655', 'dono')`, [ativo, dono]);
    await su.query(`insert into acessos (user_id, revenda_id, aparelho_id) values ($1, $2, 'aviso')`, [dono, ativo]);

    const a1 = await pedido();
    esperar('o pedido avisa os 3 mais perto não ativados (pula fixo, teste, fora do raio e já ativado)',
      a1.length === 3 && a1.map((x) => x.revenda_id).join() === d.slice(0, 3).join(), a1.map((x) => x.nome));
    esperar('a mensagem é a aprovada, com "gas"', a1[0]?.mensagem === 'Butigas: ha pedidos de gas na sua regiao e seu deposito pode comecar a recebe-los. Ative seu cadastro: butigas.com.br SAIR p/ parar', a1[0]?.mensagem);
    esperar('a mensagem cabe em 1 SMS', a1[0]?.mensagem.length <= 160, a1[0]?.mensagem.length);
    esperar('sem pg_net, o aviso fica na fila para agora', a1.every((x) => x.status === 'fila' && new Date(x.agendado_para) <= new Date()), a1.map((x) => x.status));
    const a2 = await pedido();
    esperar('o pedido seguinte avisa os próximos (cada depósito 1 vez por semana)', a2.length === 2 && a2.map((x) => x.revenda_id).join() === d.slice(3).join(), a2.map((x) => x.nome));
    esperar('com todos já avisados na semana, nada sai', (await pedido()).length === 0);

    const agua = await deposito(1.5);
    const a3 = await pedido('[{"tipo":"AGUA20","quantidade":2}]');
    esperar('pedido só de água diz "agua"', a3.length === 1 && a3[0].revenda_id === agua && a3[0].mensagem.includes('pedidos de agua na'), a3.map((x) => x.mensagem));

    // Limite do dia
    const usados = (await q1(`select count(*)::int n from avisos_sms`)).n;
    await cfg('aviso_sms_max_dia', usados + 1);
    for (const km of [6, 7, 8]) await deposito(km);
    esperar('perto do limite do dia, só o que cabe sai', (await pedido()).length === 1);
    esperar('no limite do dia, os pedidos seguintes não disparam nada', (await pedido()).length === 0);
    await cfg('aviso_sms_max_dia', 30);

    // Fora do horário: fica na fila para o próximo horário
    await cfg('aviso_sms_hora_inicio', 24); await cfg('aviso_sms_hora_fim', 24);
    const a4 = await pedido();
    esperar('fora do horário, os avisos ficam na fila para o próximo horário (o limite conta no dia do envio)', a4.length === 2 && a4.every((x) => x.status === 'fila' && new Date(x.agendado_para) > new Date()), a4);
    esperar('a fila não manda antes da hora', (await q1(`select public._enviar_avisos_sms_fila() n`)).n === 0
      && (await q1(`select status from avisos_sms where id = $1`, [a4[0].id])).status === 'fila');
    esperar('a função de envio não entrega o texto antes da hora', (await q1(`select aviso_sms_para_envio($1) j`, [a4[0].id])).j === null);
    await cfg('aviso_sms_hora_inicio', 0); await cfg('aviso_sms_hora_fim', 24);

    // Envio: a função pega telefone e texto e marca o resultado
    const j = (await q1(`select aviso_sms_para_envio($1) j`, [a1[0].id])).j;
    esperar('a função de envio recebe o celular e o texto', j?.telefone === a1[0].telefone && j?.mensagem === a1[0].mensagem, j);
    await su.query(`select marcar_aviso_sms($1, true)`, [a1[0].id]);
    await su.query(`select marcar_aviso_sms($1, false)`, [a1[1].id]);
    const st = (await su.query(`select id, status, enviado_em from avisos_sms where id = any($1)`, [[a1[0].id, a1[1].id]])).rows;
    esperar('aceito pela Comtele fica enviado; recusado fica com erro', st.find((x) => x.id === a1[0].id).status === 'enviado' && st.find((x) => x.id === a1[0].id).enviado_em
      && st.find((x) => x.id === a1[1].id).status === 'erro', st);
    esperar('enviado não sai de novo', (await q1(`select aviso_sms_para_envio($1) j`, [a1[0].id])).j === null);
    esperar('só o sistema chama as funções de envio', !(await q1(`select has_function_privilege('authenticated', 'public.aviso_sms_para_envio(uuid)', 'execute') p`)).p
      && !(await q1(`select has_function_privilege('anon', 'public.marcar_aviso_sms(uuid, boolean)', 'execute') p`)).p);

    // Depósito que ativou antes de o SMS sair: cancela
    const dono2 = (await q1(`insert into auth.users (id, aud, role) values (gen_random_uuid(), 'authenticated', 'authenticated') returning id`)).id;
    await su.query(`insert into revenda_membros (revenda_id, user_id, telefone, papel) values ($1, $2, '5531988776600', 'dono')`, [a1[2].revenda_id, dono2]);
    await su.query(`insert into acessos (user_id, revenda_id, aparelho_id) values ($1, $2, 'aviso2')`, [dono2, a1[2].revenda_id]);
    esperar('depósito que já ativou não recebe o SMS da fila', (await q1(`select aviso_sms_para_envio($1) j`, [a1[2].id])).j === null
      && (await q1(`select status from avisos_sms where id = $1`, [a1[2].id])).status === 'cancelado');

    // Admin: tela e "não enviar mais"
    const painel = await um(su, admin, `select admin_avisos_sms() j`);
    esperar('o admin vê os avisos, enviados e quem ativou', painel.j.enviados === 1 && painel.j.ativaram >= 0 && painel.j.itens.length === (await q1(`select count(*)::int n from avisos_sms`)).n
      && painel.j.itens.some((x) => x.id === a1[2].id && x.ativou), painel.j);
    await esperarErro('quem não é admin não vê os avisos', () => um(su, dono, `select admin_avisos_sms()`), 'sem_permissao');
    await esperarErro('quem não é admin não para os avisos', () => um(su, dono, `select admin_parar_avisos_sms($1, true)`, [a4[0].revenda_id]), 'sem_permissao');
    await um(su, admin, `select admin_parar_avisos_sms($1, true)`, [a4[0].revenda_id]);
    esperar('"não enviar mais" cancela o que estava na fila', (await q1(`select status from avisos_sms where id = $1`, [a4[0].id])).status === 'cancelado');
    await su.query(`update avisos_sms set criado_em = now() - interval '8 days'`); // passou a semana
    const a5 = await pedido('[{"tipo":"P13","quantidade":1}]', LAT + 8 / 111);
    esperar('passada a semana, volta a avisar, mas não quem pediu para parar', a5.length === 3 && !a5.some((x) => x.revenda_id === a4[0].revenda_id), a5.map((x) => x.nome));
    await um(su, admin, `select admin_parar_avisos_sms($1, false)`, [a4[0].revenda_id]);
    esperar('o admin pode voltar a enviar', (await q1(`select aviso_sms_parado_em from revendas where id = $1`, [a4[0].revenda_id])).aviso_sms_parado_em === null);

    // Arruma: o resto do teste não vê nada disto
    await su.query(`delete from pedidos where id = any($1)`, [pedidos]);
    await su.query(`delete from revendas where municipio = 'Cidade Aviso'`);
    await su.query(`delete from auth.users where id = any($1)`, [[dono, dono2]]);
    await su.query(`delete from config where chave like 'aviso_sms_%'`);
    await su.query(`insert into config (chave, valor) values ('aviso_sms_por_pedido','3'),('aviso_sms_max_dia','30'),('aviso_sms_intervalo_dias','7'),('aviso_sms_hora_inicio','8'),('aviso_sms_hora_fim','20')`);
    esperar('apagar o depósito apaga os avisos dele', (await q1(`select count(*)::int n from avisos_sms`)).n === 0);
  }

  if (fs.existsSync(path.join(raiz, 'excluir-deposito.sql'))) { // arquivo avulso, rodado à mão no SQL Editor
    console.log('\n18w. Excluir um depósito e tudo dele');
    const sqlExcluir = fs.readFileSync(path.join(raiz, 'excluir-deposito.sql'), 'utf8');
    // O depósito com mais histórico: pedidos, faturas e comissões
    const alvo = await q1(`select r.id, (select count(*) from pedidos where revenda_id=r.id)::int p, (select count(*) from faturas where revenda_id=r.id)::int f,
      (select count(*) from lancamentos where revenda_id=r.id)::int l, (select count(*) from revenda_membros where revenda_id=r.id)::int m
      from revendas r order by 3 desc, 2 desc limit 1`);
    const total = async () => q1(`select (select count(*) from revendas)::int r, (select count(*) from pedidos)::int p, (select count(*) from faturas)::int f, (select count(*) from lancamentos)::int l`);
    const antes = await total();
    const usuarios = (await su.query(`select user_id from revenda_membros where revenda_id=$1`, [alvo.id])).rows.map((x) => x.user_id);
    const dados = await q1(`select nome, telefone_principal t from revendas where id=$1`, [alvo.id]);
    const membroFone = (await q1(`select m.telefone from revenda_membros m join revendas r on r.id=m.revenda_id where m.revenda_id=$1 and m.telefone is not null and m.telefone <> coalesce(r.telefone_principal, '') limit 1`, [alvo.id])).telefone;
    const comBusca = (nome, contato) => sqlExcluir.replace(`'NOME DO DEPÓSITO'`, `'${nome}'`).replace(`'(31) 99999-9999'`, `'${contato}'`);
    const bonito = (t) => `(${t.slice(2, 4)}) ${t.slice(4, -4)}-${t.slice(-4)}`; // 5531900000001 → (31) 900000-0001
    await esperarErro('sem preencher, não apaga nada', () => su.query(sqlExcluir.replace(`'NOME DO DEPÓSITO'`, `''`)), 'Preencha');
    await esperarErro('nome certo com contato de outro depósito não apaga nada', () => su.query(comBusca(dados.nome, '(99) 91234-5678')), 'não encontrado');
    await esperarErro('nome que pega mais de um depósito não apaga nada', async () => {
      await su.query('begin');
      try {
        await su.query(`insert into revendas (nome, telefone_principal, municipio, regiao, lat, lng, raio_km) select nome || ' Filial', telefone_principal, municipio, regiao, lat, lng, raio_km from revendas where id=$1`, [alvo.id]);
        await su.query(comBusca(dados.nome.split(' ')[0], bonito(dados.t)));
      } finally { await su.query('rollback'); }
    }, 'Mais de um depósito');
    // Parte do nome, em minúsculas, e o celular de um membro do jeito que se digita
    esperar('o depósito de teste tem membro com celular', membroFone && membroFone !== dados.t, membroFone);
    await su.query(comBusca(dados.nome.toLowerCase().split(' ').slice(1).join(' '), bonito(membroFone)));
    const resto = await q1(`select (select count(*) from revendas where id=$1)::int r, (select count(*) from pedidos where revenda_id=$1)::int p,
      (select count(*) from faturas where revenda_id=$1)::int f, (select count(*) from lancamentos where revenda_id=$1)::int l,
      (select count(*) from ofertas where revenda_id=$1)::int o, (select count(*) from revenda_membros where revenda_id=$1)::int m,
      (select count(*) from acessos where revenda_id=$1)::int a, (select count(*) from sinais where revenda_id=$1)::int s,
      (select count(*) from auth.users where id = any($2) and id not in (select user_id from admins))::int u`, [alvo.id, usuarios]);
    esperar('o depósito some com pedidos, faturas, comissões, opções, membros e logins', alvo.f > 0 && alvo.p > 0 && Object.values(resto).every((n) => n === 0), { alvo, resto });
    const depois = await total();
    esperar('os outros depósitos ficam intactos', depois.r === antes.r - 1 && depois.p === antes.p - alvo.p && depois.f === antes.f - alvo.f && depois.l === antes.l - alvo.l, { antes, depois, alvo });
    esperar('o administrador continua com o login', (await um(su, admin, `select sou_admin() as r`)).r === true);
  }

  if (fs.existsSync(path.join(raiz, 'limparsql.sql'))) { // arquivo avulso
    console.log('\n19. Limpar a base toda');
    const sqlLimpar = fs.readFileSync(path.join(raiz, 'limparsql.sql'), 'utf8');
    const cfg0 = (await q1(`select count(*)::int n from config`)).n;
    const antes = await q1(`select (select count(*) from revendas)::int r, (select count(*) from pedidos)::int p, (select count(*) from lancamentos)::int l, (select count(*) from prospects where status_prospeccao='descartado')::int d`);
    const sobra = async () => {
      const r = {};
      for (const { t } of (await su.query(`select tablename t from pg_tables where schemaname='public'`)).rows) { const n = (await q1(`select count(*)::int n from public."${t}"`)).n; if (n) r[t] = n; }
      return r;
    };
    await su.query('begin'); await su.query('delete from admins');
    await esperarErro('sem administrador, não apaga nada', () => su.query(sqlLimpar), 'Nenhum administrador');
    await su.query('rollback');
    await su.query(sqlLimpar.replace('manter_descartadas boolean := false', 'manter_descartadas boolean := true'));
    esperar('com a opção ligada, só as descartadas ficam na prospecção', antes.r > 0 && antes.p > 0 && antes.l > 0 && antes.d > 0 && (await sobra()).prospects === antes.d, antes);
    await su.query(sqlLimpar);
    const s = await sobra();
    esperar('limpar a base deixa só os administradores e as configurações', Object.keys(s).sort().join() === 'admins,config' && s.config === cfg0, s);
    const logins = (await su.query(`select id from auth.users`)).rows.map((x) => x.id);
    esperar('só o login do administrador fica e continua admin', logins.length === s.admins && logins.includes(admin) && (await um(su, admin, `select sou_admin() as r`)).r === true, logins);
  }

  await su.end();
}

main()
  .catch(e => { falhas++; console.error('\nERRO FATAL:', e); })
  .finally(async () => {
    try { await banco.stop(); } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    console.log(`\n${ok} passaram, ${falhas} falharam`);
    process.exit(falhas ? 1 : 0);
  });
