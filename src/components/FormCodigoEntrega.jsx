import { useState } from 'react';
import { CampoCodigo } from './Campos.jsx';
import { Aviso } from './Estados.jsx';
import { minhaLocalizacao } from '../lib/geo.js';
import { mensagemErro } from '../lib/erros.js';

/**
 * O entregador digita o código de 4 dígitos que o cliente informa na porta.
 * confirmar(codigo, local) devolve {ok, erro, restantes}. gps: posição já obtida, false se negada, null se ainda buscando.
 */
export default function FormCodigoEntrega({ travado, gps, confirmar, onEntregue }) {
  const [cod, setCod] = useState('');
  const [resultado, setResultado] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function enviar(e) {
    e.preventDefault(); setResultado(null); setOcupado(true);
    try {
      const local = gps || await minhaLocalizacao({ timeout: 6000 }).catch(() => null);
      const r = await confirmar(cod, local);
      setResultado(r);
      if (r.ok) onEntregue(); else setCod('');
    } catch (err) { setResultado({ ok: false, erro: err.codigo || err.message }); } finally { setOcupado(false); }
  }

  if (travado || resultado?.erro === 'travado') return <Aviso tipo="erro">{mensagemErro('travado')}</Aviso>;
  return (
    <form noValidate onSubmit={enviar}>
      <p>Peça ao cliente o <strong>código de 4 dígitos</strong> que aparece no celular dele.</p>
      {resultado && !resultado.ok && (
        <Aviso tipo="erro">
          {mensagemErro(resultado.erro)}{resultado.erro === 'codigo_incorreto' && ` Restam ${resultado.restantes} tentativa(s).`}
        </Aviso>
      )}
      <CampoCodigo valor={cod} onMudar={setCod} digitos={4} rotulo="Código do cliente" />
      <button className="btn btn-ok btn-bloco btn-gigante" disabled={ocupado || cod.length !== 4}>{ocupado ? 'Confirmando…' : 'Confirmar entrega'}</button>
    </form>
  );
}
