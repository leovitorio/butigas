// Marca no fim de uma lista com rolagem infinita: aparece enquanto ainda há itens para carregar
export default function FimDaLista({ marca, texto = 'Carregando mais…' }) {
  return (
    <div ref={marca} className="fim-da-lista" role="status">
      <span className="girando-mini" aria-hidden="true" />{texto}
    </div>
  );
}
