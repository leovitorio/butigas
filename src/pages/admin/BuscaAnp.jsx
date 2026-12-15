import { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, CircleStop, DatabaseZap, Download, Search } from 'lucide-react';
import Selecao from '../../components/Selecao.jsx';
import { Aviso, Vazio } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { cnpjBonito, telefoneBonito } from '../../lib/formatar.js';
import { esperar } from '../../lib/geo.js';
import { buscarRevendasAnp } from '../../lib/anp.js';
import { ativaNaReceita, camposDaReceita, consultarCnpj, origemCnaeGlp } from '../../lib/receita.js';
import regioes from '../../../config/regioes.json';
import { rotuloStatus } from './prospects-comum.js';

// Situação de cada empresa encontrada
const SITUACAO = {
  consultando: { rotulo: 'Consultando…', classe: '' },
  apta: { rotulo: 'Nova · CNAE 4784-9/00', classe: 'selo-ok' },
  existente: { rotulo: 'Já nos prospects', classe: 'selo-info' },
  fora_cnae: { rotulo: 'Sem o CNAE 4784-9/00', classe: 'selo-alerta' },
  inativa: { rotulo: 'Inativa na Receita', classe: 'selo-erro' },
  nao_encontrada: { rotulo: 'CNPJ não encontrado', classe: 'selo-erro' },
  parada: { rotulo: 'Não conferida', classe: '' },
  erro: { rotulo: 'Falha na consulta', classe: 'selo-erro' },
};

// Grava um lote. Se o banco ainda não tem a RPC, grava direto na tabela (a RLS só deixa o admin).
// Nos dois casos o status de quem já existe nunca muda (descartado continua descartado).
async function gravarLote(sb, lote) {
  try {
    return await rpc(sb, 'admin_importar_prospects', { p_itens: lote });
  } catch (e) {
    if (e.extra?.code !== 'PGRST202') throw e;
  }
  const linhas = lote.map((x) => ({
    ...Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v || null])),
    ativo_receita: true, anp_verificado: Boolean(x.registro_anp),
  }));
  const { data, error } = await sb.from('prospects')
    .upsert(linhas, { onConflict: 'cnpj', ignoreDuplicates: true }).select('cnpj');
  if (error) throw error;
  const novos = new Set(data.map((x) => x.cnpj));
  const jaExistiam = linhas.filter((x) => !novos.has(x.cnpj) && x.registro_anp);
  for (const x of jaExistiam) {
    const { error: e2 } = await sb.from('prospects')
      .update({ registro_anp: x.registro_anp, anp_verificado: true, ativo_receita: true }).eq('cnpj', x.cnpj);
    if (e2) throw e2;
  }
  return { inseridos: novos.size, atualizados: jaExistiam.length };
}

const TODAS = 'todas'; // busca em todas as cidades da região
const LOTE_AUTOMATICO = 5; // no automático, grava a cada 5 empresas confirmadas

// O que vai para o banco de cada empresa encontrada (a Receita tem preferência sobre a ANP)
const paraBanco = (x, regiao) => ({
  cnpj: x.cnpj,
  regiao,
  municipio: x.municipio,
  cnae_origem: x.cnae_origem,
  registro_anp: x.registro_anp,
  razao_social: x.receita?.razao_social || x.razao_social,
  nome_fantasia: x.receita?.nome_fantasia,
  endereco: x.receita?.endereco || x.endereco,
  bairro: x.receita?.bairro || x.bairro,
  cep: x.receita?.cep || x.cep,
  telefone1: x.receita?.telefone1,
  telefone2: x.receita?.telefone2,
  email: x.receita?.email,
  data_inicio_atividade: x.receita?.data_inicio_atividade,
});

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

/**
 * Busca gratuita de revendas de gás (CNAE 4784-9/00):
 * 1) ANP: revendas de GLP autorizadas em cada município (lib/anp.js);
 * 2) Receita (BrasilAPI): confirma CNAE 4784-9/00, situação ativa, telefone e e-mail;
 * 3) grava em prospects (admin_importar_prospects): sozinha, enquanto busca ("Prospectar e salvar"),
 *    ou só as que o admin escolher ("Só buscar").
 */
export default function BuscaAnp({ sb, prospects, regiaoInicial, onImportado }) {
  const [regiao, setRegiao] = useState(regiaoInicial || 'BH');
  const [municipio, setMunicipio] = useState(''); // '' = ainda não escolheu
  const [itens, setItens] = useState([]);
  const [fase, setFase] = useState('parado'); // parado | anp | receita | pronto
  const [progresso, setProgresso] = useState({ feitos: 0, total: 0 });
  const [sel, setSel] = useState(() => new Set());
  const [msg, setMsg] = useState(null);
  const [importando, setImportando] = useState(false);
  const [filtro, setFiltro] = useState('aptas');
  const [automatico, setAutomatico] = useState(false);
  const [salvas, setSalvas] = useState(0);
  const cancelar = useRef(false);

  // Saiu da tela: a busca para (o que já foi confirmado ainda é gravado)
  useEffect(() => () => { cancelar.current = true; }, []);

  const existentes = useMemo(() => new Map((prospects || []).map((p) => [p.cnpj, p])), [prospects]);
  const municipios = regioes.regioes[regiao]?.municipios || [];
  const ocupado = fase === 'anp' || fase === 'receita';

  const atualizar = (cnpj, mudanca) => setItens((lista) => lista.map((x) => (x.cnpj === cnpj ? { ...x, ...mudanca } : x)));

  const marcarGravadas = (cnpjs) => setItens((lista) => lista.map((x) => (cnpjs.has(x.cnpj)
    ? { ...x, situacao: 'existente', existente: { ...(x.existente || {}), anp_verificado: true, status_prospeccao: x.existente?.status_prospeccao || 'nao_visitado' } }
    : x)));

  async function buscar(salvarSozinho) {
    if (!municipio) return;
    setAutomatico(salvarSozinho); setSalvas(0);
    setMsg(null); setItens([]); setSel(new Set()); setFiltro('aptas');
    cancelar.current = false;
    const alvo = municipio === TODAS ? municipios : [municipio];

    // 1) ANP
    setFase('anp');
    let encontrados;
    try {
      encontrados = await buscarRevendasAnp(alvo, regioes.uf || 'MG');
    } catch {
      setFase('parado');
      setMsg({ tipo: 'erro', texto: 'A ANP não respondeu agora. Confira sua internet e tente de novo em alguns minutos.' });
      return;
    }
    if (cancelar.current) { setFase('parado'); return; }
    if (!encontrados.length) setMsg({ tipo: 'info', texto: `A ANP não tem revenda de gás autorizada em ${municipio === TODAS ? 'nenhuma cidade da região' : municipio}.` });

    // CNPJ repetido (mesma revenda em mais de uma distribuidora): fica o primeiro
    const unicos = [...new Map(encontrados.map((x) => [x.cnpj, x])).values()];
    const lista = unicos.map((x) => {
      const ex = existentes.get(x.cnpj);
      return ex ? { ...x, situacao: 'existente', existente: ex, cnae_origem: ex.cnae_origem } : { ...x, situacao: 'consultando' };
    });
    setItens(lista);

    // 2) Receita, uma consulta por vez (limite da BrasilAPI)
    const aConsultar = lista.filter((x) => x.situacao === 'consultando');
    setFase('receita');
    setProgresso({ feitos: 0, total: aConsultar.length });
    const novosSel = new Set(lista.filter((x) => x.situacao === 'existente' && !x.existente.anp_verificado).map((x) => x.cnpj));

    // No automático, o que é confirmado vai para a fila e é gravado em lotes pequenos
    let fila = [];
    let inseridos = 0; let atualizados = 0; let falha = null;
    const gravarFila = async () => {
      if (!fila.length) return;
      const corpo = fila.map((x) => paraBanco(x, regiao));
      let r;
      try { r = await gravarLote(sb, corpo); } catch {
        await esperar(3000); // oscilação da internet: mais uma tentativa
        r = await gravarLote(sb, corpo);
      }
      inseridos += r.inseridos; atualizados += r.atualizados;
      const gravadas = new Set(fila.map((x) => x.cnpj));
      gravadas.forEach((c) => novosSel.delete(c));
      fila = [];
      marcarGravadas(gravadas);
      setSalvas(inseridos);
    };
    if (salvarSozinho) {
      // Quem já está na base só ganha o registro ANP. Os inativos ficam de fora: gravar os marcaria como ativos.
      const semAnp = lista.filter((x) => x.situacao === 'existente' && !x.existente.anp_verificado && x.existente.ativo_receita);
      try {
        for (let i = 0; i < semAnp.length; i += 200) { fila = semAnp.slice(i, i + 200); await gravarFila(); }
      } catch (e) { falha = e; }
    }

    for (let i = 0; i < aConsultar.length && !falha; i++) {
      if (cancelar.current) break;
      const x = aConsultar[i];
      try {
        const d = await consultarCnpj(x.cnpj);
        if (!d) atualizar(x.cnpj, { situacao: 'nao_encontrada' });
        else {
          const origem = origemCnaeGlp(d);
          const situacao = !ativaNaReceita(d) ? 'inativa' : origem ? 'apta' : 'fora_cnae';
          atualizar(x.cnpj, { situacao, cnae_origem: origem, receita: camposDaReceita(d) });
          if (situacao === 'apta') {
            novosSel.add(x.cnpj);
            if (salvarSozinho) fila.push({ ...x, cnae_origem: origem, receita: camposDaReceita(d) });
          }
        }
      } catch {
        atualizar(x.cnpj, { situacao: 'erro' });
      }
      setProgresso({ feitos: i + 1, total: aConsultar.length });
      if (fila.length >= LOTE_AUTOMATICO) {
        try { await gravarFila(); } catch (e) { falha = e; break; }
      }
      await esperar(350);
    }
    if (salvarSozinho && !falha) {
      try { await gravarFila(); } catch (e) { falha = e; }
    }
    if (cancelar.current || falha) {
      setItens((l) => l.map((x) => (x.situacao === 'consultando' ? { ...x, situacao: 'parada' } : x)));
    }
    if (cancelar.current && !salvarSozinho) {
      setMsg({ tipo: 'info', texto: 'Busca parada. Você já pode importar as empresas conferidas; ao buscar de novo, as importadas não são consultadas outra vez.' });
    }
    if (salvarSozinho) {
      const resumo = `${plural(inseridos, 'empresa nova salva', 'empresas novas salvas')} no banco${atualizados ? ` e ${plural(atualizados, 'atualizada', 'atualizadas')} com o registro ANP` : ''}.`;
      if (falha) setMsg({ tipo: 'erro', texto: `Não consegui salvar no banco e parei a busca (${falha?.message || falha}). ${resumo} As confirmadas que faltaram estão marcadas abaixo para importar.` });
      else if (cancelar.current) setMsg({ tipo: 'info', texto: `Busca parada. ${resumo} Clique em “Prospectar e salvar” para continuar: as já salvas não são consultadas outra vez.` });
      else if (lista.length) setMsg({ tipo: 'ok', texto: `Prospecção concluída: ${resumo}` });
      setFiltro(falha ? 'aptas' : 'todas');
      if (inseridos || atualizados) onImportado?.();
    }
    setSel(new Set(novosSel));
    setFase('pronto');
  }

  async function importar() {
    const escolhidos = itens.filter((x) => sel.has(x.cnpj) && (x.situacao === 'apta' || x.situacao === 'existente'));
    if (!escolhidos.length) return;
    setImportando(true); setMsg(null);
    try {
      const corpo = escolhidos.map((x) => paraBanco(x, regiao));
      let inseridos = 0; let atualizados = 0;
      for (let i = 0; i < corpo.length; i += 200) {
        const r = await gravarLote(sb, corpo.slice(i, i + 200));
        inseridos += r.inseridos; atualizados += r.atualizados;
      }
      setMsg({ tipo: 'ok', texto: `${inseridos} prospects novos importados${atualizados ? ` e ${atualizados} atualizados com o registro ANP` : ''}.` });
      setSel(new Set());
      marcarGravadas(new Set(escolhidos.map((x) => x.cnpj)));
      onImportado?.();
    } catch (e) {
      setMsg({ tipo: 'erro', texto: `Falha ao importar: ${e?.message || e}` });
    } finally { setImportando(false); }
  }

  const contagem = useMemo(() => {
    const c = {};
    itens.forEach((x) => { c[x.situacao] = (c[x.situacao] || 0) + 1; });
    return c;
  }, [itens]);
  const visiveis = filtro === 'aptas' ? itens.filter((x) => x.situacao === 'apta' || x.situacao === 'consultando') : itens;
  const selecionaveis = visiveis.filter((x) => x.situacao === 'apta' || x.situacao === 'existente');
  const todasMarcadas = selecionaveis.length > 0 && selecionaveis.every((x) => sel.has(x.cnpj));

  function alternar(cnpj) {
    setSel((s) => { const n = new Set(s); if (n.has(cnpj)) n.delete(cnpj); else n.add(cnpj); return n; });
  }
  function alternarTodas() {
    setSel((s) => {
      const n = new Set(s);
      selecionaveis.forEach((x) => (todasMarcadas ? n.delete(x.cnpj) : n.add(x.cnpj)));
      return n;
    });
  }

  return (
    <div className="pilha">
      <div className="cartao">
        <div className="busca-anp-topo">
          <div>
            <h2 style={{ marginBottom: '0.25rem' }}>Buscar revendas de gás</h2>
            <p className="suave" style={{ margin: 0 }}>
              Gratuito: revendas de GLP autorizadas pela ANP, confirmadas na Receita com o CNAE <strong>4784-9/00</strong> e situação ativa.
            </p>
          </div>
        </div>
        <div className="filtros mt" style={{ marginBottom: 0 }}>
          <label className="campo"><span>Região</span>
            <Selecao value={regiao} disabled={ocupado} onChange={(e) => { setRegiao(e.target.value); setMunicipio(''); }}>
              {Object.entries(regioes.regioes).map(([k, r]) => <option key={k} value={k}>{r.nome}</option>)}
            </Selecao>
          </label>
          <label className="campo"><span>Cidade</span>
            <Selecao value={municipio} disabled={ocupado} onChange={(e) => setMunicipio(e.target.value)}>
              <option value="">Escolha a cidade</option>
              {municipios.map((m) => <option key={m} value={m}>{m}</option>)}
              <option value={TODAS}>Todas da região ({municipios.length})</option>
            </Selecao>
          </label>
          {ocupado ? (
            <button type="button" className="btn btn-perigo" onClick={() => { cancelar.current = true; }} disabled={fase === 'anp'}>
              <CircleStop />Parar
            </button>
          ) : (
            <>
              <button type="button" className="btn" onClick={() => buscar(true)} disabled={importando || !municipio}><DatabaseZap />Prospectar e salvar</button>
              <button type="button" className="btn btn-sec" onClick={() => buscar(false)} disabled={importando || !municipio}><Search />Só buscar</button>
            </>
          )}
        </div>
      </div>

      {fase === 'anp' && <Aviso tipo="info">Consultando a ANP em {municipio === TODAS ? `${municipios.length} cidades` : municipio}… Se ela estiver limitando os pedidos, pode levar até 1 minuto.</Aviso>}
      {fase === 'receita' && (
        <div className="cartao">
          <div className="linha-entre"><strong>Conferindo na Receita</strong><span className="suave">{progresso.feitos} de {progresso.total}{automatico && ` · ${plural(salvas, 'salva', 'salvas')} no banco`}</span></div>
          <div className="barra mt"><div style={{ width: `${progresso.total ? (100 * progresso.feitos) / progresso.total : 0}%` }} /></div>
          <small className="suave">{automatico
            ? 'As confirmadas são salvas no banco enquanto a busca anda. Deixe esta tela aberta; se parar no meio, as já salvas ficam guardadas.'
            : 'Uma consulta por vez, para respeitar o limite da BrasilAPI. Pode parar quando quiser e importar as que já foram conferidas.'}</small>
        </div>
      )}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}

      {itens.length > 0 && (
        <>
          <div className="linha-entre">
            <div className="abas" style={{ marginBottom: 0 }}>
              <button type="button" className={filtro === 'aptas' ? 'ativo' : ''} onClick={() => setFiltro('aptas')}>Novas aptas ({contagem.apta || 0})</button>
              <button type="button" className={filtro === 'todas' ? 'ativo' : ''} onClick={() => setFiltro('todas')}>Todas da ANP ({itens.length})</button>
            </div>
            <button type="button" className="btn" disabled={!sel.size || importando || ocupado} onClick={importar}>
              <Download />{importando ? 'Importando…' : `Importar selecionadas (${sel.size})`}
            </button>
          </div>
          <p className="suave" style={{ margin: 0, fontSize: '0.9rem' }}>
            {contagem.existente || 0} já nos prospects · {contagem.fora_cnae || 0} sem o CNAE · {contagem.inativa || 0} inativas
            {contagem.erro ? ` · ${contagem.erro} com falha na consulta` : ''}
          </p>

          {visiveis.length === 0 ? <Vazio icone={Building2} titulo="Nenhuma revenda nova apta">Veja a aba “Todas da ANP”.</Vazio> : (
            <div className="tabela-rolagem">
              <table className="tabela">
                <thead>
                  <tr>
                    <th style={{ width: 44 }}>
                      <input type="checkbox" aria-label="Selecionar todas" checked={todasMarcadas} onChange={alternarTodas} disabled={!selecionaveis.length} />
                    </th>
                    <th>Empresa</th><th>Local</th><th>Contato</th><th>ANP</th><th>Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {visiveis.map((x) => {
                    const s = SITUACAO[x.situacao];
                    const podeMarcar = x.situacao === 'apta' || x.situacao === 'existente';
                    const r = x.receita || {};
                    return (
                      <tr key={x.cnpj}>
                        <td>
                          <input type="checkbox" aria-label={`Selecionar ${x.razao_social}`} disabled={!podeMarcar}
                                 checked={sel.has(x.cnpj)} onChange={() => alternar(x.cnpj)} />
                        </td>
                        <td>
                          <strong>{r.nome_fantasia || x.existente?.nome_fantasia || x.razao_social}</strong>
                          <br /><small className="suave">{r.nome_fantasia ? `${x.razao_social} · ` : ''}{cnpjBonito(x.cnpj)}</small>
                        </td>
                        <td>{r.bairro || x.bairro || '—'}<br /><small className="suave">{x.municipio}</small></td>
                        <td>
                          {r.telefone1 ? telefoneBonito(r.telefone1) : <span className="suave">—</span>}
                          {r.telefone2 && <><br /><small>{telefoneBonito(r.telefone2)}</small></>}
                          {r.email && <><br /><small className="suave">{r.email}</small></>}
                        </td>
                        <td><small>{x.registro_anp || '—'}</small>{x.distribuidora && <><br /><small className="suave">{x.distribuidora}</small></>}</td>
                        <td>
                          <span className={`selo ${s.classe} ${x.situacao === 'consultando' ? 'pulsando' : ''}`}>{s.rotulo}</span>
                          {x.situacao === 'existente' && x.existente?.status_prospeccao && (
                            <><br /><small className="suave">{rotuloStatus(x.existente.status_prospeccao)}{x.existente.anp_verificado ? ' · ANP ok' : ' · marcar ANP'}</small></>
                          )}
                          {x.situacao === 'apta' && x.cnae_origem === 'secundario' && <><br /><small className="suave">CNAE secundário</small></>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {fase === 'parado' && !itens.length && !msg && (
        <Vazio icone={Search} titulo={municipio ? 'Clique em Prospectar e salvar' : 'Escolha a cidade da busca'}>
          As empresas confirmadas vão direto para o banco. Para escolher antes, use “Só buscar”. As novas entram como “não visitado”. Quem já está nos prospects não muda de status.
        </Vazio>
      )}
    </div>
  );
}
