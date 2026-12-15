// Gera uma amostra fictícia no formato da Receita (latin1, ';', sem cabeçalho, zipada)
// para testar o importador sem baixar os arquivos reais.
//   node importar-cnpj/teste/gerar-amostra.js [pasta-destino]
//   node importar-cnpj/index.js <pasta-destino> --sem-supabase
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yazl from 'yazl';
import iconv from 'iconv-lite';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const destino = path.resolve(process.argv[2] || path.join(aqui, 'amostra'));
fs.mkdirSync(destino, { recursive: true });

const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
const linha = (campos) => campos.map(q).join(';');

function zip(nomeZip, nomeInterno, linhas) {
  return new Promise((resolve) => {
    const z = new yazl.ZipFile();
    z.addBuffer(iconv.encode(linhas.join('\r\n') + '\r\n', 'latin1'), nomeInterno);
    z.outputStream.pipe(fs.createWriteStream(path.join(destino, nomeZip))).on('close', resolve);
    z.end();
  });
}

// Códigos fictícios de município da Receita (não são do IBGE)
const municipios = [
  ['4123', 'BELO HORIZONTE'], ['4371', 'JOÃO MONLEVADE'], ['4199', 'CAETÉ'],
  ['5555', 'SANTA LUZIA'], ['3911', 'SANTA LUZIA'], // mesmo nome em MG e BA
  ['4001', 'ITABIRA'], ['7107', 'SAO PAULO'],
];

// 30 colunas do layout de Estabelecimentos
function est({ basico, ordem = '0001', dv = '00', fantasia = '', situacao = '02', inicio = '20150310',
  principal = '4784900', secundarios = '', tipo = 'RUA', logradouro = 'EXEMPLO', numero = '10', complemento = '',
  bairro = 'CENTRO', cep = '30140000', uf = 'MG', municipio = '4123', ddd1 = '31', tel1 = '33334444', email = '' }) {
  return linha([basico, ordem, dv, '1', fantasia, situacao, '20150310', '00', '', '', inicio, principal, secundarios,
    tipo, logradouro, numero, complemento, bairro, cep, uf, municipio, ddd1, tel1, '', '', '', '', email, '', '']);
}

const estab0 = [
  est({ basico: '10000001', fantasia: 'GÁS DA PRAÇA', bairro: 'SAVASSI', email: 'CONTATO@GASPRACA.INVALID' }), // principal ✔
  est({ basico: '10000002', principal: '4711302', secundarios: '4729699,4784900', fantasia: 'MERCEARIA SÃO JOSÉ', municipio: '4199', ddd1: '', tel1: '' }), // secundário ✔ sem telefone
  est({ basico: '10000003', situacao: '08' }),                                   // baixada ✘
  est({ basico: '10000004', uf: 'BA', municipio: '3911' }),                       // Santa Luzia/BA ✘
  est({ basico: '10000005', principal: '4711302' }),                              // sem o CNAE ✘
  est({ basico: '10000006', municipio: '7107', uf: 'SP' }),                       // fora ✘
];
const estab1 = [
  est({ basico: '10000007', fantasia: 'GÁS "CHAMA; AZUL"', municipio: '4371', bairro: 'CARNEIRINHOS', complemento: 'LOJA 2' }), // aspas e ';' ✔
  est({ basico: '10000008', municipio: '5555', bairro: 'SÃO BENEDITO', situacao: '2' }), // Santa Luzia/MG ✔
  est({ basico: '10000001', ordem: '0002', dv: '81', fantasia: 'GÁS DA PRAÇA FILIAL', municipio: '4001', bairro: 'PENHA' }), // filial ✔
  est({ basico: '10000009', situacao: '04' }),                                   // inapta ✘
];
const empresas = [
  linha(['10000001', 'COMÉRCIO DE GÁS DA PRAÇA LTDA', '2062', '49', '10000,00', '01', '']),
  linha(['10000002', 'JOSÉ DA SILVA MERCEARIA', '2135', '50', '5000,00', '01', '']),
  linha(['10000007', 'CHAMA AZUL DISTRIBUIÇÃO DE GLP LTDA', '2062', '49', '1,00', '03', '']),
  linha(['10000008', 'GÁS SANTA LUZIA EIRELI', '2305', '65', '1,00', '01', '']),
  linha(['99999999', 'NÃO DEVE APARECER', '2062', '49', '1,00', '01', '']),
];

await zip('Municipios.zip', 'F.K03200$Z.D41012.MUNICCSV', municipios.map(linha));
await zip('Estabelecimentos0.zip', 'K3241.K03200Y0.D41012.ESTABELE', estab0);
await zip('Estabelecimentos1.zip', 'K3241.K03200Y1.D41012.ESTABELE', estab1);
await zip('Empresas0.zip', 'K3241.K03200Y0.D41012.EMPRECSV', empresas);
console.log(`Amostra gerada em ${destino}`);
