import { useId, useRef, useState } from 'react';
import { Check, Search } from 'lucide-react';
import { mascaraCep, soDigitos } from '../lib/formatar.js';
import { buscarCep } from '../lib/geo.js';
import { useCarregandoNoAssistente } from '../lib/carregando.js';
import { ehSemNumero, lerEndereco, separarNumero, simples } from '../lib/endereco.js';

/**
 * CEP com lupa, rua, número, bairro e cidade. O CEP preenche rua, bairro e cidade; o número é
 * digitado à mão; sem número, a pessoa toca em "Sem número" (vira "S/N"). Em branco não passa: quem usa
 * confere com faltaNumero().
 * valor: formato de ENDERECO_VAZIO. onMudar: o próprio setState (recebe uma função).
 * cidadeFixa: a cidade não muda, e um CEP de outra cidade é recusado.
 * colar: aceita colar no CEP o endereço completo do Google.
 */
export default function CamposEndereco({ valor, onMudar, cidadeFixa, colar, comComplemento }) {
  const [buscando, setBuscando] = useState(false);
  const [aviso, setAviso] = useState(null);
  const busca = useRef(0); // só a última busca vale
  const numero = useRef(null);
  const idNumero = useId();
  const semNumero = ehSemNumero(valor.numero);
  useCarregandoNoAssistente(buscando, 'Buscando o CEP…');

  const campo = (k) => (e) => { const v = e.target.value; onMudar((x) => ({ ...x, [k]: v })); };

  async function buscar(cep) {
    const vez = ++busca.current;
    if (soDigitos(cep).length !== 8) { setBuscando(false); setAviso('Digite os 8 números do CEP.'); return; }
    setAviso(null); setBuscando(true);
    try {
      const r = await buscarCep(cep);
      if (vez !== busca.current) return;
      if (!r) { setAviso('CEP não encontrado. Confira os números ou preencha o endereço à mão.'); return; }
      if (cidadeFixa && simples(r.municipio) !== simples(cidadeFixa)) { setAviso(`Esse CEP é de ${r.municipio}, não de ${cidadeFixa}.`); return; }
      // CEP único da cidade vem sem rua e bairro: fica o que já estava escrito
      onMudar((x) => ({
        ...x, logradouro: r.logradouro || x.logradouro, bairro: r.bairro || x.bairro, municipio: r.municipio || x.municipio,
      }));
      if (r.logradouro) numero.current?.focus();
      else setAviso('Esse CEP vale para a cidade toda. Escreva a rua e o bairro.');
    } catch {
      if (vez === busca.current) setAviso('A busca de CEP não respondeu. Tente de novo ou preencha à mão.');
    } finally {
      if (vez === busca.current) setBuscando(false);
    }
  }

  function mudarCep(e) {
    const cep = mascaraCep(e.target.value);
    const mudou = soDigitos(cep) !== soDigitos(valor.cep);
    onMudar((x) => ({ ...x, cep }));
    if (!mudou) return;
    if (soDigitos(cep).length === 8) buscar(cep);
    else { busca.current++; setBuscando(false); setAviso(null); }
  }

  function aoColar(e) {
    const texto = e.clipboardData.getData('text');
    if (!colar || !/[a-z]/i.test(texto)) return; // só números: segue como CEP digitado
    e.preventDefault();
    const lido = lerEndereco(texto);
    if (!lido) { setAviso('Não achei uma cidade atendida nesse endereço. Preencha à mão.'); return; }
    busca.current++; setBuscando(false); setAviso(null);
    onMudar((x) => ({
      ...x, ...separarNumero(lido.endereco), bairro: lido.bairro || '', municipio: lido.municipio, cep: lido.cep ? mascaraCep(lido.cep) : '',
    }));
  }

  return (
    <>
      <div className="grade-2">
        <label className="campo"><span>CEP</span>
          <div className="input-acao">
            <input
              aria-label="CEP" inputMode="numeric" autoComplete="postal-code" placeholder="00000-000"
              value={valor.cep} onChange={mudarCep} onPaste={aoColar}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); buscar(valor.cep); } }}
            />
            <button type="button" className="btn-icone" aria-label="Buscar endereço pelo CEP" onClick={() => buscar(valor.cep)} disabled={buscando}>
              {buscando ? <i className="girando-mini" /> : <Search size={20} />}
            </button>
          </div>
          {aviso ? <small className="aviso-campo" role="status">{aviso}</small>
            : <small className="suave">{colar ? 'Preenche rua, bairro e cidade. Também dá para colar aqui o endereço do Google.' : 'Preenche rua, bairro e cidade.'}</small>}
        </label>
        <div className="campo campo-numero">
          <label htmlFor={`${idNumero}`}>Número</label>
          <input id={`${idNumero}`} ref={numero} value={semNumero ? '' : valor.numero} onChange={campo('numero')} disabled={semNumero}
            placeholder={semNumero ? 'Sem número' : 'Ex.: 120'} inputMode="numeric" autoComplete="off" />
          <button type="button" role="checkbox" aria-checked={semNumero} className={`sem-numero${semNumero ? ' ativo' : ''}`}
            onClick={() => onMudar((x) => ({ ...x, numero: semNumero ? '' : 'S/N' }))}>
            <span className="sem-numero-caixa" aria-hidden="true">{semNumero && <Check size={14} strokeWidth={3} />}</span>Sem número (S/N)
          </button>
        </div>
      </div>
      <label className="campo"><span>Rua</span><input value={valor.logradouro} onChange={campo('logradouro')} autoComplete="address-line1" /></label>
      {comComplemento && (
        <label className="campo"><span>Complemento</span><input value={valor.complemento} onChange={campo('complemento')} placeholder="Apto, bloco, casa dos fundos…" /></label>
      )}
      <div className="grade-2">
        <label className="campo"><span>Bairro</span><input value={valor.bairro} onChange={campo('bairro')} /></label>
        <label className="campo"><span>Cidade</span><input value={cidadeFixa || valor.municipio} onChange={campo('municipio')} disabled={!!cidadeFixa} /></label>
      </div>
    </>
  );
}
