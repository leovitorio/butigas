import { Link } from 'react-router-dom';
import { FileText, ShieldCheck, Store } from 'lucide-react';
import { EMPRESA } from '../lib/empresa.js';

export const DOCS = [
  { caminho: '/privacidade', Icone: ShieldCheck, nome: 'Política de privacidade' },
  { caminho: '/termos', Icone: FileText, nome: 'Termos de uso' },
  { caminho: '/termos-revendas', Icone: Store, nome: 'Termos para revendas' },
];

// Quem responde pelo Butigás. O documento (CPF ou CNPJ) só vai nas páginas legais, não no rodapé.
export function identificacao(comDocumento = false) {
  return [
    EMPRESA.razaoSocial || (EMPRESA.responsavel && `Responsável: ${EMPRESA.responsavel}`),
    comDocumento && (EMPRESA.cnpj ? `CNPJ ${EMPRESA.cnpj}` : EMPRESA.cpf && `CPF ${EMPRESA.cpf}`),
    EMPRESA.endereco || EMPRESA.cidade,
  ].filter(Boolean).join(' · ');
}

/** Links legais e identificação da empresa, para os rodapés do site. */
export default function RodapeLegal({ className = '' }) {
  const id = identificacao();
  return (
    <footer className={`rodape-legal ${className}`}>
      <nav aria-label="Documentos legais">
        {DOCS.map(({ caminho, nome }) => <Link key={caminho} to={caminho}>{nome}</Link>)}
      </nav>
      <small>{EMPRESA.marca} · Gás de cozinha do depósito mais perto{id && ` · ${id}`}</small>
    </footer>
  );
}

/** "Ao confirmar, você concorda com..." — abre em outra aba para não perder o que foi preenchido. */
export function Concordancia({ acao = 'continuar', revenda = false }) {
  const abrir = { target: '_blank', rel: 'noreferrer' };
  return (
    <small className="concordancia">
      Ao {acao}, você concorda com {revenda
        ? <Link to="/termos-revendas" {...abrir}>os Termos para revendas</Link>
        : <Link to="/termos" {...abrir}>os Termos de uso</Link>} e a <Link to="/privacidade" {...abrir}>Política de privacidade</Link>.
    </small>
  );
}
