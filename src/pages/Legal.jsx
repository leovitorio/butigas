import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import RodapeLegal, { DOCS, identificacao } from '../components/RodapeLegal.jsx';
import Marca from '../components/Marca.jsx';
import { ATUALIZADO_EM, EMPRESA } from '../lib/empresa.js';
import './legal.css';

// Como falar com o Butigás: só o que já foi preenchido em lib/empresa.js
function Contato() {
  const itens = [
    EMPRESA.email && <>pelo e-mail <a href={`mailto:${EMPRESA.email}`}>{EMPRESA.email}</a></>,
    EMPRESA.whatsapp && <>pelo WhatsApp <a href={`https://wa.me/55${EMPRESA.whatsapp.replace(/\D/g, '')}`} target="_blank" rel="noreferrer">{EMPRESA.whatsapp}</a></>,
  ].filter(Boolean);
  if (!itens.length) return <>pelos canais de atendimento informados no site e pelo assistente Jãozin, na página inicial</>;
  return itens.reduce((a, b) => <>{a} ou {b}</>);
}

function Identificacao() {
  const id = identificacao(true);
  return id ? <>{id}.</> : null;
}

const PRIVACIDADE = [
  ['quem', 'Quem somos', <>
    <p>O {EMPRESA.marca} é uma plataforma que aproxima quem precisa de gás de cozinha (GLP) das revendas autorizadas mais próximas (os depósitos de gás). Nesta política explicamos, de forma simples, quais dados tratamos, para quê e quais são os seus direitos, conforme a Lei Geral de Proteção de Dados (Lei 13.709/2018, a LGPD).</p>
    <p>Em relação aos dados descritos aqui, o {EMPRESA.marca} é o controlador.{' '}<Identificacao /></p>
  </>],
  ['dados', 'Quais dados tratamos', <>
    <h3>De quem pede gás</h3>
    <ul>
      <li><strong>Nome e endereço de entrega</strong> (rua, número, complemento, bairro, cidade e CEP), que você informa no pedido.</li>
      <li><strong>Localização do aparelho</strong>, só se você tocar em “Usar minha localização” e permitir: serve para achar o endereço e calcular a distância até as revendas.</li>
      <li><strong>Dados dos pedidos</strong>: itens pedidos (botijões e galões de água), opções mostradas, revenda escolhida, valores, horários e o código de entrega.</li>
      <li><strong>Celular</strong>, confirmado por um código enviado por SMS no primeiro pedido do aparelho: serve para evitar pedidos falsos e para a revenda escolhida falar com você durante a entrega.</li>
      <li><strong>Um identificador anônimo</strong> criado para este aparelho: não pedimos e-mail nem senha de quem compra.</li>
    </ul>
    <h3>Das revendas e da equipe delas</h3>
    <ul>
      <li>Nome, endereço e localização da revenda, CNPJ, registro na ANP, raio de entrega, horários e itens vendidos (gás e água).</li>
      <li>Nome, papel (dono, atendente ou entregador) e celular de cada pessoa da equipe, usado para entrar no app com o código enviado por SMS. Quem entra por link de acesso tem só o nome do link e o papel, sem celular.</li>
      <li>Em cada entrega, o nome de quem entregou, como estava na hora da entrega. Ele continua no histórico e no desempenho da revenda mesmo se a pessoa for renomeada ou excluída da equipe.</li>
      <li>Respostas à pesquisa de parceria (se quer ser parceira, se concorda com a comissão proposta e o período da fatura), ligadas à revenda que respondeu.</li>
      <li>Opções mostradas, aceites e o tempo para aceitar, entregas, tempo de entrega, pontualidade, faturas e pagamentos. A posição do aparelho no momento em que a entrega é confirmada fica registrada como prova da entrega.</li>
      <li>No pagamento por Pix, os dados bancários ficam com o Mercado Pago e o seu banco: o {EMPRESA.marca} recebe só a confirmação do pagamento.</li>
    </ul>
    <h3>De empresas que pedem cadastro</h3>
    <p>Nome da revenda, cidade e WhatsApp enviados pelo assistente, para entrarmos em contato e fazer o cadastro.</p>
  </>],
  ['para-que', 'Para que usamos e com qual base legal', <>
    <ul>
      <li><strong>Fazer o pedido chegar</strong>: montar as opções de revendas da região, avisar a revenda escolhida, avisar cada etapa e confirmar a entrega (execução do serviço que você pediu, art. 7º, V da LGPD).</li>
      <li><strong>Usar a localização do aparelho</strong>: só com a sua permissão, que pode ser retirada no navegador a qualquer momento (consentimento, art. 7º, I).</li>
      <li><strong>Segurança e prevenção de abusos</strong>: limitar pedidos falsos, bloquear trotes e proteger contas (legítimo interesse, art. 7º, IX).</li>
      <li><strong>Cobrança das revendas e obrigações fiscais</strong>: comissões, faturas e registros financeiros (execução de contrato e cumprimento de obrigação legal, art. 7º, V e II).</li>
      <li><strong>Melhorar o serviço</strong>: indicadores gerais, como pontualidade e número de entregas.</li>
      <li><strong>Avisar revendas que ainda não ativaram o cadastro</strong>: quando há pedidos perto delas, um SMS ao celular cadastrado da revenda diz que há pedidos na região, no máximo um por semana e só em horário comercial. Basta responder SAIR ou pedir pelo contato para não receber mais (legítimo interesse, art. 7º, IX). O SMS não leva nenhum dado do cliente.</li>
    </ul>
    <p>Não vendemos dados, não usamos os seus dados para publicidade e não fazemos perfis de consumo.</p>
  </>],
  ['compartilhamento', 'Com quem compartilhamos', <>
    <ul>
      <li><strong>Revendas</strong>: as revendas da região veem só o bairro, a cidade, a distância e os itens pedidos. Só a revenda que você escolheu e que aceitou o pedido recebe o seu nome, o endereço completo e o celular, para entregar.</li>
      <li><strong>Supabase</strong>: banco de dados, contas e funções do app.</li>
      <li><strong>GitHub Pages</strong>: hospedagem do site.</li>
      <li><strong>Mercado Pago</strong>: cobranças Pix das faturas das revendas.</li>
      <li><strong>ViaCEP, AwesomeAPI e OpenStreetMap</strong>: o CEP, o endereço ou a posição informados são enviados a esses serviços para achar o endereço e o ponto no mapa (à AwesomeAPI vai só o CEP).</li>
      <li><strong>Comtele</strong>: envio por SMS dos códigos de confirmação do celular e de acesso das revendas e dos avisos de pedidos na região às revendas não ativadas (recebe só o número e o texto da mensagem).</li>
      <li><strong>WhatsApp</strong>: envio de códigos de acesso às revendas, quando o SMS não chega.</li>
      <li><strong>Autoridades</strong>, quando a lei exigir.</li>
    </ul>
    <p>Alguns desses serviços podem guardar dados em servidores fora do Brasil. Nesses casos, a transferência segue o que a LGPD permite (arts. 33 e seguintes), com fornecedores que adotam medidas de segurança adequadas.</p>
  </>],
  ['aparelho', 'O que fica guardado no seu aparelho', <>
    <p>O site guarda no navegador apenas o necessário para funcionar: a sessão de acesso, o identificador anônimo do aparelho, o endereço do último pedido (para sugerir no próximo) e a conversa com o assistente. Não usamos cookies de publicidade nem de rastreamento. Você pode apagar esses dados limpando os dados do site no navegador.</p>
  </>],
  ['prazo', 'Por quanto tempo guardamos', <>
    <p>Guardamos os seus dados pessoais só pelo tempo em que eles são úteis para a entrega, e a limpeza é automática, todos os dias:</p>
    <ul>
      <li><strong>Durante a entrega</strong>: a revenda escolhida vê o seu nome, o endereço e o celular. Assim que o pedido termina, ela deixa de ver.</li>
      <li><strong>90 dias depois da entrega</strong> (ou 30 dias depois de um pedido cancelado ou sem resposta): apagamos do pedido a localização, o código de entrega e os links de acompanhamento. Fica só o que não identifica você: bairro, cidade, botijões, valor e datas, que usamos nas faturas das revendas e na pontualidade.</li>
      <li><strong>12 meses sem pedir</strong>: apagamos o nome, o endereço e o celular guardados.</li>
      <li><strong>Códigos de confirmação por SMS</strong>: valem 10 minutos e são apagados em 1 dia.</li>
      <li><strong>Quando você quiser</strong>: o botão <strong>Excluir meus dados</strong>, em “Meus pedidos” (ou pedindo ao assistente Jãozin), apaga tudo isso na hora. Um pedido em andamento, com o endereço dele, fica até a entrega terminar.</li>
      <li>Registros financeiros das revendas (comissões e faturas): 5 anos, por obrigação fiscal. Eles não têm dados de quem pediu.</li>
      <li><strong>Pessoa excluída da equipe de uma revenda</strong>: perde o acesso na hora. Sem entregas feitas, o cadastro é apagado; com entregas, fica só o nome dela nas entregas, para o histórico da revenda.</li>
      <li>Notificações: apagadas 30 dias depois de lidas, ou em 90 dias. Registros de códigos de acesso: apagados em 2 dias.</li>
      <li>Endereços bloqueados por trotes ficam guardados enquanto o bloqueio valer.</li>
    </ul>
  </>],
  ['suporte', 'Acesso de suporte aos depósitos', <>
    <p>A equipe do {EMPRESA.marca} pode entrar no painel de um depósito, por tempo limitado, só para dar suporte: ajudar no uso do app e corrigir problemas (art. 6º, I e III, e art. 7º, V e IX, da LGPD). Nesse período, o suporte pode ver os dados que o próprio depósito vê, inclusive dos pedidos. O dono é avisado quando o suporte entra, pode encerrar o acesso e vê o registro das entradas, das saídas e das alterações feitas.</p>
  </>],
  ['seguranca', 'Como protegemos', <>
    <p>As conexões são criptografadas, o acesso aos dados é limitado por regras no próprio banco (cada pessoa só vê o que precisa), o código de entrega nunca é mostrado à revenda e os códigos de acesso travam depois de tentativas erradas. Nenhum sistema é 100% seguro: se acontecer um incidente que possa trazer risco a você, avisaremos você e a Autoridade Nacional de Proteção de Dados (ANPD), como manda a lei.</p>
  </>],
  ['direitos', 'Seus direitos', <>
    <p>Você pode, a qualquer momento: confirmar se tratamos seus dados, acessá-los, corrigir dados incompletos ou errados, pedir anonimização, bloqueio ou exclusão de dados desnecessários, pedir a portabilidade, saber com quem compartilhamos, retirar o consentimento e se opor a um tratamento (art. 18 da LGPD). Revendas que não queiram mais ser contatadas também podem pedir, e não serão contatadas de novo.</p>
    <p>Para apagar os seus dados na hora, use o botão <strong>Excluir meus dados</strong> em “Meus pedidos”. Para os demais direitos, fale com a gente <Contato />. Respondemos em até 15 dias. Você também pode reclamar à ANPD (gov.br/anpd).</p>
  </>],
  ['idade', 'Idade mínima', <><p>O {EMPRESA.marca} é destinado a maiores de 18 anos.</p></>],
  ['mudancas', 'Mudanças nesta política', <><p>Podemos atualizar esta política. A data da última atualização fica no topo da página e, em mudanças importantes, avisaremos no próprio app.</p></>],
];

const TERMOS = [
  ['servico', 'O que é o ' + EMPRESA.marca, <>
    <p>O {EMPRESA.marca} é uma plataforma de intermediação: ajuda você a encontrar revendas de gás de cozinha (GLP), os depósitos de gás, perto de você, comparar preço e prazo e acompanhar a entrega. <strong>Quem vende, entrega e emite a nota fiscal é a revenda escolhida</strong>, que é autorizada pela Agência Nacional do Petróleo (ANP) e responde pelo produto, pelo preço e pela entrega.</p>
    <p>Ao usar o site, você concorda com estes termos e com a <Link to="/privacidade">política de privacidade</Link>.</p>
    <p className="suave">Quem oferece a plataforma: <Identificacao /> Atendimento: <Contato />.</p>
  </>],
  ['uso', 'Quem pode usar', <>
    <ul>
      <li>Maiores de 18 anos.</li>
      <li>Informe nome e endereço verdadeiros e esteja no local para receber o gás.</li>
      <li>Por enquanto atendemos Belo Horizonte, a região metropolitana e Itabira (MG).</li>
    </ul>
  </>],
  ['pedido', 'Como funciona o pedido', <>
    <ol>
      <li>Você escolhe os itens (gás, água ou os dois), a quantidade e o endereço e confirma o pedido.</li>
      <li>A plataforma mostra até 3 opções de revendas abertas que atendem o seu endereço, com o preço cadastrado pela revenda, a distância e o prazo estimado, calculado a partir das entregas já feitas.</li>
      <li>Se você já recebeu um pedido de uma revenda, ela pode mostrar a opção dela com um desconto fidelidade. O desconto é dado e definido pela própria revenda, e o valor mostrado na opção já vem com ele.</li>
      <li>Você escolhe uma opção dentro do tempo indicado na tela. A revenda escolhida tem 2 minutos para aceitar; se não aceitar, você recebe novas opções. Sem escolha a tempo, o pedido se encerra sem custo.</li>
      <li>A revenda leva o gás. <strong>O pagamento é feito diretamente à revenda, na entrega</strong>, pelas formas que ela aceitar. O {EMPRESA.marca} não cobra nada de quem pede.</li>
      <li>O prazo mostrado é uma estimativa, contada do aceite da revenda até a entrega, e pode variar por trânsito, clima ou outros imprevistos.</li>
    </ol>
  </>],
  ['codigo', 'Código de entrega', <>
    <p>Cada pedido tem um código de 4 números que só você vê. Informe-o ao entregador <strong>apenas quando estiver com o botijão</strong>: é ele que confirma a entrega. Não compartilhe o código antes disso.</p>
  </>],
  ['cancelamento', 'Cancelamento', <>
    <ul>
      <li>Você pode cancelar enquanto escolhe a revenda e depois de escolher, até a revenda sair para a entrega.</li>
      <li>Depois que o pedido saiu, o cancelamento fica liberado se o prazo estimado passar da tolerância mostrada na tela.</li>
      <li>Como o pagamento é na entrega, não há valor a devolver em pedidos cancelados.</li>
    </ul>
  </>],
  ['abusos', 'Uso correto', <>
    <p>É proibido fazer pedidos falsos (trotes), usar dados de outras pessoas ou tentar burlar o funcionamento do site. Quando a revenda informa que não encontrou o pedido, isso conta como trote: depois de 3, o endereço é bloqueado. Se houve engano, fale com a gente.</p>
  </>],
  ['seguranca-gas', 'Segurança com o gás', <>
    <ul>
      <li>Confira o lacre do botijão e a identificação da distribuidora antes de pagar.</li>
      <li>Recuse botijões amassados, enferrujados ou com vazamento.</li>
      <li>Instale em local ventilado, longe de fontes de calor, e verifique a validade da mangueira e do regulador.</li>
      <li>Sentiu cheiro de gás? Não acenda luzes nem fósforos, abra portas e janelas, feche o registro e ligue para o Corpo de Bombeiros (193).</li>
    </ul>
  </>],
  ['responsabilidades', 'Responsabilidades', <>
    <p>A revenda é responsável pela qualidade e segurança do produto, pelo preço cobrado, pela nota fiscal e pela entrega. O {EMPRESA.marca} é responsável pelo funcionamento da plataforma, por mostrar as informações com clareza e por ajudar a resolver problemas entre você e a revenda. Nada nestes termos limita os direitos garantidos pelo Código de Defesa do Consumidor.</p>
    <p>Podemos interromper o site para manutenção ou por falhas de serviços de terceiros; nesses casos, faremos o possível para restabelecer rápido.</p>
  </>],
  ['atendimento', 'Atendimento', <><p>Dúvidas, reclamações ou problemas com um pedido: fale com a gente <Contato />.</p></>],
  ['geral', 'Disposições gerais', <>
    <p>Podemos atualizar estes termos; a data da última atualização fica no topo da página. Valem as leis do Brasil. Para quem é consumidor, o foro é o do seu domicílio.</p>
  </>],
];

const TERMOS_REVENDA = [
  ['adesao', 'Adesão', <>
    <p>Estes termos valem entre o {EMPRESA.marca} e a revenda de GLP (o depósito de gás) cadastrada na plataforma. Ao entrar no painel da revenda, você declara ter poderes para representar a empresa e concorda com estes termos e com a <Link to="/privacidade">política de privacidade</Link>.</p>
    <p className="suave">Quem oferece a plataforma: <Identificacao /></p>
  </>],
  ['requisitos', 'Requisitos', <>
    <ul>
      <li>Ter CNPJ ativo e autorização da ANP para revenda de GLP, e mantê-los válidos.</li>
      <li>Cumprir as normas da ANP, do Inmetro, do Corpo de Bombeiros e o Código de Defesa do Consumidor.</li>
      <li>Emitir nota fiscal ao consumidor em cada venda.</li>
      <li>Vender só botijões dentro das normas de segurança e de distribuidoras autorizadas, e água mineral lacrada e dentro da validade.</li>
    </ul>
    <p>O {EMPRESA.marca} pode pedir comprovantes e suspender a revenda enquanto os dados estiverem pendentes.</p>
  </>],
  ['acesso', 'Acesso e equipe', <>
    <p>A entrada no painel é feita com o celular cadastrado e o código de acesso enviado por SMS, ou por um link de acesso pessoal que o dono cria para cada atendente ou entregador. O dono é responsável pelo uso que a equipe faz do painel.</p>
    <ul>
      <li>O link de acesso é pessoal e não deve ser repassado. O papel do link (atendente ou entregador) é definido na criação e não muda: para outro papel, crie um novo link.</li>
      <li>Desative ou exclua na hora quem sair da equipe: a pessoa é desconectada de todos os aparelhos. A exclusão não pode ser desfeita, e as entregas que a pessoa fez continuam no histórico com o nome dela.</li>
    </ul>
  </>],
  ['suporte', 'Acesso de suporte', <>
    <p>Para ajudar no uso do app e corrigir problemas, a equipe do {EMPRESA.marca} pode entrar no painel do depósito, mesmo sem um pedido do dono. O dono também pode chamar o suporte no menu Suporte do painel. Nunca pedimos a senha ou o código de acesso de ninguém.</p>
    <ul>
      <li>O suporte usa o acesso só para dar suporte, entra com a própria conta, identificada como “Suporte Butigás”, e não pode excluir o depósito.</li>
      <li>O dono recebe um aviso a cada entrada. O acesso tem prazo, de no máximo 24 horas, e o dono pode encerrar antes a qualquer momento.</li>
      <li>A entrada, a saída e cada alteração feita pelo suporte ficam registradas e aparecem para o dono no menu Suporte por 30 dias.</li>
    </ul>
  </>],
  ['ofertas', 'Opções, aceite e entregas', <>
    <ul>
      <li>A revenda aparece nas opções dos clientes com os valores que cadastrou. Ao aceitar um pedido, ela se compromete com esse preço e com o prazo estimado mostrado ao cliente.</li>
      <li>A revenda pode cadastrar, em cada produto, um desconto fidelidade para quem já recebeu um pedido dela. O desconto é da revenda, aparece já aplicado na opção do cliente e precisa ser respeitado na cobrança.</li>
      <li>O pedido escolhido pelo cliente deve ser aceito em até 2 minutos. Sem aceite, o pedido passa para outra revenda.</li>
      <li>Cada entregador leva até 3 entregas ao mesmo tempo; para pegar outra, precisa finalizar uma delas.</li>
      <li>Mantenha atualizados o endereço, o raio de entrega, os horários de atendimento e os itens vendidos (gás e água).</li>
      <li>A entrega só se conclui com o código de 4 números informado pelo cliente. Nunca peça o código antes de entregar o botijão.</li>
      <li>A pontualidade, o número de entregas e a taxa de aceite podem aparecer para os clientes e influenciar a ordem das opções.</li>
      <li>Há um limite de entregas pendentes ao mesmo tempo, mostrado no painel.</li>
      <li>Só informe “não encontrei o cliente” quando for verdade: esse aviso pode bloquear o cliente.</li>
    </ul>
  </>],
  ['comissao', 'Comissão e faturas', <>
    <ul>
      <li>Pela intermediação, a revenda paga ao {EMPRESA.marca} uma comissão sobre o valor de cada entrega confirmada pelo app. O percentual vigente aparece sempre no Financeiro do painel. Com desconto fidelidade, a comissão é calculada sobre o valor com desconto.</li>
      <li>Mudanças no percentual valem só para entregas futuras e são avisadas no app com pelo menos 15 dias de antecedência.</li>
      <li>As comissões da semana formam uma fatura, que fecha toda segunda-feira e vence em 3 dias.</li>
      <li>O pagamento é por Pix gerado no Financeiro, pelo Mercado Pago, e a confirmação é automática.</li>
      <li>Com fatura em atraso além da carência mostrada no painel, ou acima do limite de crédito, a revenda deixa de receber pedidos novos até o pagamento.</li>
      <li>O {EMPRESA.marca} não cobra mensalidade nem taxa de adesão.</li>
    </ul>
  </>],
  ['dados', 'Dados dos clientes', <>
    <p>O nome e o endereço do cliente são entregues à revenda só para fazer aquela entrega. É proibido usar esses dados para propaganda, repassá-los a terceiros ou guardá-los além do necessário. A revenda responde pelo uso que fizer dos dados recebidos, conforme a LGPD.</p>
  </>],
  ['conduta', 'Conduta, suspensão e encerramento', <>
    <ul>
      <li>Podemos suspender ou encerrar o acesso em caso de fraude, ofertas enganosas, maus-tratos a clientes, entregas não feitas, falta de pagamento ou descumprimento destes termos.</li>
      <li>A revenda pode sair quando quiser, pedindo pelo atendimento. As faturas já geradas continuam devidas.</li>
    </ul>
  </>],
  ['responsabilidades', 'Responsabilidades', <>
    <p>A revenda responde pelo produto, pela entrega, pelos seus entregadores, pela nota fiscal e pelos tributos das suas vendas. O {EMPRESA.marca} responde pelo funcionamento da plataforma e não garante um número mínimo de pedidos.</p>
  </>],
  ['geral', 'Disposições gerais', <>
    <p>Podemos atualizar estes termos, avisando no app; a data da última atualização fica no topo da página. Valem as leis do Brasil e fica eleito o foro de {EMPRESA.foro}. Atendimento: <Contato />.</p>
  </>],
];

const CONTEUDO = {
  '/privacidade': { titulo: 'Política de privacidade', resumo: 'Quais dados o Butigás usa, para quê e como você controla os seus.', secoes: PRIVACIDADE },
  '/termos': { titulo: 'Termos de uso', resumo: 'As regras para pedir gás pelo Butigás.', secoes: TERMOS },
  '/termos-revendas': { titulo: 'Termos para revendas', resumo: 'As regras para a revenda receber pedidos pelo Butigás.', secoes: TERMOS_REVENDA },
};

export default function Legal() {
  const { pathname } = useLocation();
  const doc = CONTEUDO[pathname] || CONTEUDO['/privacidade'];
  return (
    <div className="pagina legal">
      <header className="cabecalho">
        <Marca />
        <Link to="/" className="btn btn-texto btn-peq"><ArrowLeft size={16} />Voltar ao início</Link>
      </header>
      <div className="legal-topo">
        <h1>{doc.titulo}</h1>
        <p>{doc.resumo}</p>
        <small>Última atualização: {ATUALIZADO_EM}</small>
      </div>
      <div className="legal-grade">
        <aside className="legal-lado">
          <nav aria-label="Documentos" className="legal-docs">
            {DOCS.map(({ caminho, Icone, nome }) => (
              <Link key={caminho} to={caminho} className={caminho === pathname ? 'ativo' : ''} aria-current={caminho === pathname ? 'page' : undefined}><Icone size={18} />{nome}</Link>
            ))}
          </nav>
          <nav aria-label="Nesta página" className="legal-sumario">
            <strong>Nesta página</strong>
            {doc.secoes.map(([id, titulo]) => <a key={id} href={`#${id}`}>{titulo}</a>)}
          </nav>
        </aside>
        <article className="legal-texto">
          {doc.secoes.map(([id, titulo, corpo], i) => (
            <section key={id} id={id} className="cartao">
              <h2><span>{i + 1}</span>{titulo}</h2>
              {corpo}
            </section>
          ))}
        </article>
      </div>
      <RodapeLegal />
    </div>
  );
}

