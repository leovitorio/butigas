import { Component } from 'react';
import { House, RotateCw, TriangleAlert } from 'lucide-react';
import { ehErroDeVersao, recarregarUmaVez } from '../lib/carregarTela.js';
import { BASE } from '../lib/site.js';

// Se uma tela quebrar, mostra um aviso com saída em vez da página toda em branco
export default class ProtecaoErro extends Component {
  constructor(props) { super(props); this.state = { erro: null }; }

  static getDerivedStateFromError(erro) { return { erro }; }

  // Mudou de tela: tenta de novo, sem recriar o resto do app
  componentDidUpdate(antes) {
    if (this.state.erro && antes.chave !== this.props.chave) this.setState({ erro: null });
  }

  componentDidCatch(erro) {
    if (ehErroDeVersao(erro)) recarregarUmaVez();
    console.error(erro); // eslint-disable-line no-console
  }

  render() {
    if (!this.state.erro) return this.props.children;
    const versao = ehErroDeVersao(this.state.erro);
    return (
      <div className="pagina">
        <div className="estado" role="alert">
          <span className="estado-icone" aria-hidden="true"><TriangleAlert size={30} strokeWidth={1.75} /></span>
          <strong className="estado-titulo">{versao ? 'Tem uma versão nova do Butigás' : 'Algo deu errado nesta tela'}</strong>
          <div>{versao ? 'Toque em recarregar para abrir a versão mais nova.' : 'Recarregue a página. Se continuar, volte ao início e tente de novo.'}</div>
          <div className="linha mt" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={() => window.location.reload()}><RotateCw size={17} />Recarregar</button>
            <a className="btn btn-sec" href={BASE}><House size={17} />Ir para o início</a>
          </div>
        </div>
      </div>
    );
  }
}
