import { useEffect } from 'react';
import { CircleMarker, MapContainer, Popup, TileLayer, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { telefoneBonito } from '../../lib/formatar.js';
import { CENTRO_REGIAO, STATUS, corStatus, nomeProspect, rotuloStatus } from './prospects-comum.js';

function Enquadrar({ pontos, regiao }) {
  const mapa = useMap();
  const chave = pontos.map((p) => `${p.lat},${p.lng}`).join(';'); // só reenquadra quando os pontos mudam
  useEffect(() => {
    if (pontos.length > 1) {
      mapa.fitBounds(pontos.map((p) => [p.lat, p.lng]), { padding: [30, 30], maxZoom: 15 });
    } else if (pontos.length === 1) {
      mapa.setView([pontos[0].lat, pontos[0].lng], 15);
    } else {
      const c = CENTRO_REGIAO[regiao] || CENTRO_REGIAO.BH;
      mapa.setView(c.centro, c.zoom);
    }
  }, [chave, regiao, mapa]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

export default function MapaProspects({ prospects, regiao, onAbrir }) {
  const pontos = prospects.filter((p) => p.lat != null && p.lng != null);
  const c = CENTRO_REGIAO[regiao] || CENTRO_REGIAO.BH;
  return (
    <div>
      <div className="legenda">
        {STATUS.map((s) => <span key={s.valor}><i style={{ background: s.cor }} />{s.rotulo}</span>)}
      </div>
      <p className="suave">
        {pontos.length} de {prospects.length} prospects filtrados estão no mapa. Use “Localizar no mapa” para os demais.
      </p>
      <MapContainer center={c.centro} zoom={c.zoom} className="mapa-prospects" scrollWheelZoom>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <Enquadrar pontos={pontos} regiao={regiao} />
        {pontos.map((p) => (
          <CircleMarker
            key={p.id} center={[p.lat, p.lng]} radius={9}
            pathOptions={{ color: '#fff', weight: 2, fillColor: corStatus(p.status_prospeccao), fillOpacity: 0.95 }}
          >
            <Popup>
              <strong>{nomeProspect(p)}</strong><br />
              {p.endereco}<br />{p.bairro} · {p.municipio}<br />
              {p.telefone1 && <>{telefoneBonito(p.telefone1)}<br /></>}
              <em>{rotuloStatus(p.status_prospeccao)}</em><br />
              <button type="button" className="btn btn-peq mt" onClick={() => onAbrir(p)}>Abrir</button>
            </Popup>
          </CircleMarker>
        ))}
      </MapContainer>
    </div>
  );
}
