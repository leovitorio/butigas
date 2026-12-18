// Escritório do Butigás: roda no computador do admin e faz os agentes trabalharem.
//   npm run escritorio
// Fica ligado esperando rotinas pedidas na tela Empresa do admin. Para cada uma:
// 1) lê os números no banco (só dados agregados: nada de nome, endereço ou celular de cliente);
// 2) roda o agente (~/.claude/agents/butigas-<agente>.md) pelo Claude Code, sem ferramentas;
// 3) grava o relatório e as sugestões, que esperam o admin aprovar.
// Usa o acesso ao banco do .env.local (nunca vai para o site) e o login do Claude Code deste computador.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const VERSAO = '1';
const MODELO = process.env.ESCRITORIO_MODELO || 'sonnet';
const LIMITE_MS = 8 * 60 * 1000;
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.loadEnvFile(path.join(raiz, '.env.local'));

const NOMES = { diretor: 'Diretor', depositos: 'Depósitos', atendimento: 'Atendimento', crescimento: 'Crescimento', financeiro: 'Financeiro', produto: 'Produto' };
const ETAPAS = {
  diretor: ['Lendo os relatórios da equipe…', 'Comparando com a semana passada…', 'Escolhendo as prioridades…', 'Escrevendo o resumo…'],
  depositos: ['Conferindo os depósitos ativos…', 'Vendo quem está parado…', 'Procurando bairros sem depósito…', 'Montando a lista de visitas…'],
  atendimento: ['Lendo os cancelamentos…', 'Vendo pedidos sem oferta…', 'Conferindo a confirmação por SMS…', 'Pensando em melhorias…'],
  crescimento: ['Contando pedidos por bairro…', 'Vendo quem pediu de novo…', 'Procurando oportunidades…', 'Escrevendo ideias de divulgação…'],
  financeiro: ['Somando as comissões…', 'Conferindo as faturas…', 'Calculando os custos de SMS…', 'Avaliando riscos…'],
  produto: ['Vendo onde os pedidos se perdem…', 'Analisando o primeiro pedido…', 'Comparando as semanas…', 'Priorizando melhorias…'],
};

// ---------------------------------------------------------------- banco
function conexao() {
  const e = process.env.SUPABASE_DB_URL || '';
  const m = e.trim().match(/^postgres(?:ql)?:\/\/([^:@/]+)(?::.*)?@([^:@/]+)(?::(\d+))?\/([^?]+)/);
  if (!m) throw new Error('SUPABASE_DB_URL ausente ou inválida no .env.local');
  const [, user, host, porta, database] = m;
  return new pg.Client({ host, port: Number(porta || 5432), user: decodeURIComponent(user), password: process.env.SUPABASE_DB_PASSWORD, database, ssl: { rejectUnauthorized: false } });
}
const db = conexao();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const q1 = async (sql, p = []) => (await q(sql, p))[0];

// ---------------------------------------------------------------- números (agregados)
// Uma semana de números, terminando 'atras' dias atrás. Depósitos de teste ficam de fora.
async function semana(atras = 0) {
  return q1(`
    with p as (
      select pe.* from pedidos pe
       where pe.criado_em >  now() - make_interval(days => $1 + 7)
         and pe.criado_em <= now() - make_interval(days => $1)
         and not exists (select 1 from revendas r where r.id = pe.revenda_id and r.teste)),
    f as (select o.pedido_id, min(o.criado_em) primeira from ofertas o where o.pedido_id in (select id from p) group by 1)
    select count(*)::int pedidos,
           count(*) filter (where p.status = 'entregue')::int entregues,
           count(*) filter (where p.status = 'cancelado')::int cancelados,
           count(*) filter (where p.status = 'expirado')::int expirados_sem_escolha,
           count(*) filter (where f.pedido_id is null and p.status <> 'aguardando_ofertas')::int sem_nenhuma_oferta,
           round(100.0 * count(f.pedido_id) / nullif(count(*) filter (where p.status <> 'aguardando_ofertas'), 0), 1) pct_com_oferta,
           round((percentile_cont(0.5) within group (order by extract(epoch from f.primeira - p.criado_em)) / 60)::numeric, 1) min_ate_primeira_oferta,
           round(100.0 * count(*) filter (where p.status = 'entregue' and p.entregue_em <= p.aceito_em + make_interval(mins => coalesce(p.tempo_prometido_min, 0)))
                 / nullif(count(*) filter (where p.status = 'entregue'), 0), 1) pct_no_prazo,
           round(avg(p.valor) filter (where p.status = 'entregue'), 2) ticket_medio,
           coalesce((select sum(l.valor) from lancamentos l where l.pedido_id in (select id from p)), 0) comissao
      from p left join f on f.pedido_id = p.id`, [atras]);
}

async function gerais() {
  return {
    hoje: new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
    comissao_percentual: (await q1(`select valor from config where chave = 'comissao_percentual'`))?.valor,
    semana_atual: await semana(0),
    semana_anterior: await semana(7),
    ultimos_30_dias: await q1(`select count(*)::int pedidos, count(*) filter (where status = 'entregue')::int entregues,
                                coalesce((select sum(valor) from lancamentos where criado_em > now() - interval '30 days'), 0) comissao
                                 from pedidos where criado_em > now() - interval '30 days'`),
    depositos: await q1(`select count(*) filter (where ativa and not teste)::int ativos,
                                count(*) filter (where ativa and atendendo and not teste)::int recebendo_pedidos,
                                count(*) filter (where aguardando_validacao)::int aguardando_primeiro_acesso,
                                count(*) filter (where bloqueada_financeiro)::int bloqueados
                           from revendas where excluida_em is null`),
  };
}

const DADOS = {
  async depositos() {
    return {
      ativos: await q(`
        select r.nome, r.municipio, r.regiao, r.atendendo as recebendo_pedidos,
               public._documentos_completos(r.cnpj, r.registro_anp, r.tipos_botijao) documentos_ok,
               to_char(r.documentos_ate at time zone 'America/Sao_Paulo', 'DD/MM') prazo_documentos,
               r.bloqueada_financeiro bloqueado, r.raio_km, r.tipos_botijao vende,
               (select count(*) from ofertas o where o.revenda_id = r.id and o.criado_em > now() - interval '7 days')::int ofertas_7d,
               (select count(*) from ofertas o where o.revenda_id = r.id and o.status = 'aceita' and o.criado_em > now() - interval '7 days')::int ganhas_7d,
               (select count(*) from pedidos p where p.revenda_id = r.id and p.status = 'entregue' and p.entregue_em > now() - interval '30 days')::int entregas_30d,
               (select to_char(max(o.criado_em) at time zone 'America/Sao_Paulo', 'DD/MM') from ofertas o where o.revenda_id = r.id) ultima_oferta,
               r.visitado_em is not null visitado
          from revendas r where r.ativa and not r.teste and r.excluida_em is null
         order by r.municipio, r.nome limit 300`),
      aguardando_ou_prospeccao_por_cidade: await q(`
        select municipio, count(*)::int total, count(*) filter (where visitado_em is null)::int nao_visitados,
               count(*) filter (where origem = 'importado')::int da_prospeccao
          from revendas where aguardando_validacao and excluida_em is null group by 1 order by 2 desc limit 40`),
      // Quem visitar primeiro: mais pedidos por perto e mais depósitos vizinhos (rota que rende)
      candidatos_a_visita: await q(`
        with alvo as (select r.id, r.nome, r.municipio, r.regiao, r.endereco, r.lat, r.lng from revendas r
                       where r.aguardando_validacao and r.visitado_em is null and r.excluida_em is null and r.lat is not null),
             dem as (select lat, lng from pedidos where criado_em > now() - interval '60 days' and lat is not null),
             ativos as (select lat, lng from revendas where ativa and not teste and excluida_em is null and lat is not null)
        select a.nome, a.municipio, a.regiao, a.endereco,
               (select count(*) from dem d where public.distancia_km(a.lat, a.lng, d.lat, d.lng) <= 5)::int pedidos_ate_5km_60d,
               (select count(*) from alvo b where b.id <> a.id and public.distancia_km(a.lat, a.lng, b.lat, b.lng) <= 2)::int vizinhos_nao_visitados_ate_2km,
               round((select min(public.distancia_km(a.lat, a.lng, x.lat, x.lng)) from ativos x)::numeric, 1) km_ate_deposito_ativo
          from alvo a order by 5 desc, 6 desc limit 40`),
      // Visitados que ainda não entraram: pedem retorno (ligação ou nova visita)
      visitados_sem_entrar: await q(`
        select nome, municipio, regiao, (current_date - (visitado_em at time zone 'America/Sao_Paulo')::date) dias_desde_a_visita
          from revendas where aguardando_validacao and visitado_em is not null and excluida_em is null
         order by visitado_em limit 30`),
      resultado_das_visitas: await q1(`
        select count(*) filter (where visitado_em is not null)::int visitados,
               count(*) filter (where visitado_em is not null and not aguardando_validacao and ativa)::int visitados_que_entraram,
               count(*) filter (where visitado_em is not null and visitado_em > now() - interval '7 days')::int visitas_7d
          from revendas where excluida_em is null and not teste`),
      pedidos_sem_oferta_por_bairro_30d: await q(`
        select p.municipio, p.bairro, count(*)::int pedidos
          from pedidos p where p.criado_em > now() - interval '30 days' and p.status in ('expirado', 'cancelado')
           and not exists (select 1 from ofertas o where o.pedido_id = p.id)
         group by 1, 2 order by 3 desc limit 20`),
    };
  },
  async atendimento() {
    return {
      cancelamentos_30d: await q(`select coalesce(cancelado_por, '-') por, coalesce(motivo_cancelamento, '-') motivo, count(*)::int n
                                    from pedidos where status = 'cancelado' and criado_em > now() - interval '30 days' group by 1, 2 order by 3 desc limit 20`),
      pedidos_por_status_30d: await q(`select status, count(*)::int n from pedidos where criado_em > now() - interval '30 days' group by 1 order by 2 desc`),
      trotes: await q1(`select count(*) filter (where status = 'bloqueada')::int enderecos_bloqueados, coalesce(sum(trotes), 0)::int trotes_registrados from tags`),
      confirmacao_celular_7d: await q1(`select (select count(*) from codigos_cliente where criado_em > now() - interval '7 days')::int codigos_pedidos_agora_na_tabela,
                                              (select count(*) from celulares_cliente where verificado_em > now() - interval '7 days')::int celulares_confirmados`),
      verificacao_ligada: (await q1(`select valor from config where chave = 'verificar_celular_cliente'`))?.valor,
    };
  },
  async crescimento() {
    return {
      pedidos_por_cidade_bairro_30d: await q(`select municipio, bairro, count(*)::int pedidos, count(*) filter (where status = 'entregue')::int entregues
                                                from pedidos where criado_em > now() - interval '30 days' group by 1, 2 order by 3 desc limit 30`),
      por_dia_da_semana_60d: await q(`select to_char(criado_em at time zone 'America/Sao_Paulo', 'ID-Dy') dia, count(*)::int n
                                        from pedidos where criado_em > now() - interval '60 days' group by 1 order by 1`),
      por_hora_60d: await q(`select extract(hour from criado_em at time zone 'America/Sao_Paulo')::int hora, count(*)::int n
                               from pedidos where criado_em > now() - interval '60 days' group by 1 order by 1`),
      clientes: await q1(`with t as (select tag_id, count(*) n from pedidos where status = 'entregue' group by 1)
                          select (select count(*) from tags where ativada_em > now() - interval '30 days')::int novos_enderecos_30d,
                                 count(*)::int clientes_com_entrega, count(*) filter (where n > 1)::int pediram_mais_de_uma_vez from t`),
      lembretes_recompra_30d: (await q1(`select count(*)::int n from pedidos where lembrete_recompra_em > now() - interval '30 days'`)).n,
      depositos_por_cidade: await q(`select municipio, count(*) filter (where atendendo)::int recebendo_pedidos from revendas
                                       where ativa and not teste and excluida_em is null group by 1 order by 2 desc limit 30`),
    };
  },
  async financeiro() {
    return {
      faturas_por_status: await q(`select status, count(*)::int n, coalesce(sum(valor_total), 0) valor from faturas group by 1`),
      faturas_vencidas: await q(`select r.nome, r.municipio, f.valor_total, to_char(f.vencimento, 'DD/MM') vencimento, r.bloqueada_financeiro bloqueado
                                   from faturas f join revendas r on r.id = f.revenda_id
                                  where f.status = 'vencida' or (f.status = 'aberta' and f.vencimento < current_date) order by f.vencimento limit 30`),
      a_faturar: (await q1(`select coalesce(sum(valor), 0) v from lancamentos where fatura_id is null`)).v,
      comissao_por_cidade_30d: await q(`select r.municipio, count(*)::int entregas, coalesce(sum(l.valor), 0) comissao
                                          from lancamentos l join revendas r on r.id = l.revenda_id
                                         where l.criado_em > now() - interval '30 days' group by 1 order by 3 desc`),
      sms_30d: await q1(`select (select count(*) from otp_pendentes where enviado_via = 'sms' and criado_em > now() - interval '30 days')::int depositos,
                                (select count(*) from codigos_cliente where enviado_em is not null)::int clientes_ultimas_24h,
                                (select count(*) from celulares_cliente where verificado_em > now() - interval '30 days')::int clientes_confirmados_30d,
                                (select count(*) from codigos_admin where enviado_em is not null)::int admin_ultimas_24h`),
      documentos: await q1(`select count(*) filter (where not public._documentos_completos(cnpj, registro_anp, tipos_botijao) and documentos_ate > now())::int no_prazo,
                                   count(*) filter (where not public._documentos_completos(cnpj, registro_anp, tipos_botijao) and documentos_ate <= now())::int vencidos
                              from revendas where ativa and not teste and excluida_em is null`),
    };
  },
  async produto() {
    return {
      pedidos_por_status_30d: await q(`select status, count(*)::int n from pedidos where criado_em > now() - interval '30 days' group by 1 order by 2 desc`),
      raio_final_dos_pedidos_30d: await q(`select raio_km, count(*)::int n from pedidos where criado_em > now() - interval '30 days' group by 1 order by 1`),
      primeiro_pedido_sms: await q1(`select (select count(*) from codigos_cliente)::int codigos_ultimas_24h,
                                            (select count(*) from celulares_cliente where verificado_em > now() - interval '7 days')::int confirmados_7d`),
      depositos_travados: await q1(`select count(*) filter (where aguardando_validacao)::int sem_primeiro_acesso,
                                           count(*) filter (where ativa and not atendendo)::int ativos_sem_receber
                                      from revendas where not teste and excluida_em is null`),
      notificacoes_ativadas: await q1(`select count(distinct user_id)::int pessoas from push_subscriptions`).catch(() => null),
    };
  },
};

async function dadosDo(r) {
  const base = await gerais();
  if (r.agente !== 'diretor') return { ...base, ...(await DADOS[r.agente]()) };
  // O Diretor lê os relatórios mais recentes dos outros (os da mesma rotina, quando é a da empresa)
  const rel = await q(`select distinct on (agente) agente, resumo, relatorio, sugestoes, concluido_em
                         from agentes_rotinas where agente <> 'diretor' and status = 'pronto'
                          and ($1::uuid is null or grupo = $1 or concluido_em > now() - interval '7 days')
                        order by agente, (grupo is not distinct from $1) desc, concluido_em desc`, [r.grupo]);
  return { ...base, relatorios_da_equipe: rel.map((x) => ({ agente: NOMES[x.agente], resumo: x.resumo, relatorio: x.relatorio, sugestoes: x.sugestoes })) };
}

// ---------------------------------------------------------------- Claude Code
function acharClaude() {
  if (process.env.ESCRITORIO_CLAUDE) return process.env.ESCRITORIO_CLAUDE;
  try { const p = execSync(process.platform === 'win32' ? 'where claude' : 'which claude', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().split(/\r?\n/)[0].trim(); if (p) return p; } catch { /* não está no PATH */ }
  const ext = path.join(os.homedir(), '.vscode', 'extensions');
  const achados = (fs.existsSync(ext) ? fs.readdirSync(ext) : []).filter((d) => d.startsWith('anthropic.claude-code-'))
    .map((d) => path.join(ext, d, 'resources', 'native-binary', process.platform === 'win32' ? 'claude.exe' : 'claude'))
    .filter((p) => fs.existsSync(p)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  if (achados[0]) return achados[0];
  throw new Error('Não achei o Claude Code. Instale o Claude Code ou defina ESCRITORIO_CLAUDE com o caminho do claude.exe.');
}
const CLAUDE = acharClaude();
const pastaVazia = fs.mkdtempSync(path.join(os.tmpdir(), 'butigas-escritorio-'));

function rodarAgente(agente, dados) {
  const pedido = `Rotina de trabalho de ${new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.
Estes são os números atuais do Butigás (JSON, agregados, sem dados pessoais de clientes):

${JSON.stringify(dados, null, 1)}

Faça a sua análise e responda só com o JSON no formato combinado.`;
  return new Promise((ok, falha) => {
    const filho = spawn(CLAUDE, ['-p', '--agent', `butigas-${agente}`, '--tools', '', '--model', MODELO, '--output-format', 'json',
      '--no-session-persistence', '--strict-mcp-config', '--setting-sources', 'user'], { cwd: pastaVazia, windowsHide: true });
    let saida = '', erros = '';
    const relogio = setTimeout(() => { filho.kill(); falha(new Error('O agente demorou demais (mais de 8 minutos).')); }, LIMITE_MS);
    filho.stdout.on('data', (d) => { saida += d; });
    filho.stderr.on('data', (d) => { erros += d; });
    filho.on('error', (e) => { clearTimeout(relogio); falha(e); });
    filho.on('close', (codigo) => {
      clearTimeout(relogio);
      if (codigo !== 0 && !saida) { falha(new Error(`O Claude Code parou (código ${codigo}). ${erros.slice(0, 300)}`)); return; }
      try { ok(JSON.parse(saida)); } catch { falha(new Error('Resposta do Claude Code ilegível: ' + saida.slice(0, 300))); }
    });
    filho.stdin.end(pedido);
  });
}

// Tira o JSON do texto do agente e deixa no formato que a tela espera
function lerRelatorio(texto) {
  const i = texto.indexOf('{'), f = texto.lastIndexOf('}');
  if (i < 0 || f < i) throw new Error('O agente não devolveu o relatório no formato combinado.');
  const r = JSON.parse(texto.slice(i, f + 1));
  const sugestoes = (Array.isArray(r.sugestoes) ? r.sugestoes : []).slice(0, 8).map((s, n) => ({
    id: `s${n + 1}`, titulo: String(s.titulo || '').slice(0, 160), detalhe: String(s.detalhe || '').slice(0, 1200),
    prioridade: ['alta', 'media', 'baixa'].includes(s.prioridade) ? s.prioridade : 'media', status: 'pendente',
  })).filter((s) => s.titulo);
  return { resumo: String(r.resumo || '').slice(0, 600), relatorio: String(r.relatorio || '').slice(0, 20000), sugestoes };
}

// ---------------------------------------------------------------- fila
async function proxima() {
  return q1(`
    update agentes_rotinas set status = 'trabalhando', iniciado_em = now(), etapa = 'Chegando à mesa…'
     where id = (
       select r.id from agentes_rotinas r
        where r.status = 'na_fila'
          and (r.agente <> 'diretor' or r.grupo is null or not exists (
                select 1 from agentes_rotinas o where o.grupo = r.grupo and o.agente <> 'diretor' and o.status in ('na_fila', 'trabalhando')))
        order by r.pedido_em, (r.agente = 'diretor')
        limit 1 for update skip locked)
    returning *`);
}

async function trabalhar(r) {
  const nome = NOMES[r.agente];
  console.log(`▶ ${nome}: começou`);
  const etapas = ETAPAS[r.agente];
  let n = 0;
  const etapa = (t) => db.query('update agentes_rotinas set etapa = $2 where id = $1', [r.id, t]).catch(() => {});
  await etapa(etapas[0]);
  const giro = setInterval(() => { n = (n + 1) % etapas.length; etapa(etapas[n]); }, 25000);
  try {
    const dados = await dadosDo(r);
    const res = await rodarAgente(r.agente, dados);
    if (res.is_error) throw new Error(String(res.result || 'erro no Claude Code').slice(0, 300));
    const rel = lerRelatorio(String(res.result || ''));
    await db.query(`update agentes_rotinas set status = 'pronto', concluido_em = now(), etapa = null, resumo = $2, relatorio = $3, sugestoes = $4, erro = null where id = $1`,
      [r.id, rel.resumo, rel.relatorio, JSON.stringify(rel.sugestoes)]);
    console.log(`✔ ${nome}: relatório pronto (${rel.sugestoes.length} sugestões)`);
  } catch (e) {
    await db.query(`update agentes_rotinas set status = 'erro', concluido_em = now(), etapa = null, erro = $2 where id = $1`, [r.id, String(e.message).slice(0, 500)]);
    console.log(`✘ ${nome}: ${e.message}`);
  } finally { clearInterval(giro); }
}

async function sinalDeVida() {
  await db.query(`insert into escritorio_status (id, visto_em, versao) values (1, now(), $1)
                  on conflict (id) do update set visto_em = now(), versao = excluded.versao`, [VERSAO]);
}

async function main() {
  await db.connect();
  // Teste: npm run escritorio -- --dados financeiro  (mostra os números que o agente receberia)
  const i = process.argv.indexOf('--dados');
  if (i > 0) { console.log(JSON.stringify(await dadosDo({ agente: process.argv[i + 1], grupo: null }), null, 1)); await db.end(); return; }
  // Rotina que ficou pela metade (o computador desligou no meio): volta para a fila
  await db.query(`update agentes_rotinas set status = 'na_fila', iniciado_em = null, etapa = null where status = 'trabalhando'`);
  await sinalDeVida();
  console.log(`Escritório do Butigás aberto. Claude Code: ${CLAUDE}\nModelo: ${MODELO}. Esperando rotinas da tela Empresa (Ctrl+C para fechar).`);
  const vida = setInterval(() => sinalDeVida().catch((e) => console.log('sinal de vida falhou:', e.message)), 15000);
  let aberto = true;
  const fechar = async () => {
    if (!aberto) return; aberto = false; clearInterval(vida);
    await db.query('update escritorio_status set visto_em = null where id = 1').catch(() => {});
    await db.end().catch(() => {}); console.log('Escritório fechado.'); process.exit(0);
  };
  process.on('SIGINT', fechar); process.on('SIGTERM', fechar);
  while (aberto) {
    try {
      const r = await proxima();
      if (r) { await trabalhar(r); continue; }
    } catch (e) { console.log('erro na fila:', e.message); }
    await new Promise((ok) => setTimeout(ok, 4000));
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
