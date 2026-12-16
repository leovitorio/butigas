# Registro das operações de tratamento de dados pessoais — Butigás

Modelo simplificado para agente de tratamento de pequeno porte (Resolução CD/ANPD nº 2/2022, art. 9º).
Responsável (controlador): Leonardo Ferreira de Souza Santos · Contagem/MG.
Canal do titular: leonardo_fsantos@hotmail.com · WhatsApp (31) 99208-1310.
Última revisão: 16/12/2026. Revisar a cada mudança no app e, no mínimo, uma vez por ano.

| # | Operação | Titulares | Dados | Finalidade | Base legal (LGPD) | Compartilhamento | Prazo de guarda | Segurança |
|---|---|---|---|---|---|---|---|---|
| 1 | Pedido de gás | Clientes | Nome, endereço, complemento, CEP, localização do endereço; identificador anônimo do aparelho | Encontrar revendas próximas, receber ofertas, entregar | Execução de contrato a pedido do titular (art. 7º, V) | Revenda escolhida (nome e endereço só durante a entrega); revendas da região (só bairro, cidade e distância antes da escolha) | Pedido anonimizado 90 dias após a entrega (30 dias se cancelado ou sem resposta); endereço guardado apagado após 12 meses sem pedir; exclusão imediata pelo botão "Excluir meus dados" | RLS no banco, revenda só vê o cliente enquanto a entrega está aberta |
| 2 | Localização do aparelho | Clientes | Latitude e longitude no momento do pedido | Achar o endereço e calcular distâncias | Consentimento (art. 7º, I), pedido pelo navegador | OpenStreetMap (Nominatim) para achar o endereço | Junto com o pedido (item 1) | Só é lida se a pessoa tocar em "Usar minha localização" |
| 3 | Confirmação da entrega | Clientes e entregadores | Código de 4 dígitos, posição do aparelho do entregador ao confirmar | Provar a entrega e evitar fraudes | Execução de contrato (art. 7º, V) e legítimo interesse (art. 7º, IX) | — | Apagados 90 dias após a entrega | Código nunca é mostrado à revenda; trava após 5 erros |
| 4 | Prevenção de trotes | Clientes | Contagem de trotes por endereço, bloqueio | Segurança das revendas | Legítimo interesse (art. 7º, IX) | — | Enquanto o bloqueio valer | Desbloqueio só pelo admin |
| 5 | Cadastro e acesso das revendas | Donos, atendentes e entregadores | Nome, papel, WhatsApp; nome, endereço, CNPJ, ANP da revenda | Dar acesso ao painel e mostrar a revenda nas ofertas | Execução de contrato (art. 7º, V) | WhatsApp (envio de códigos) | Enquanto a revenda estiver ativa; códigos apagados em 2 dias | Código de acesso trava após 5 erros |
| 6 | Comissões, faturas e Pix | Revendas | Valores, entregas, faturas, id do pagamento | Cobrar a comissão | Execução de contrato e obrigação legal (art. 7º, V e II) | Mercado Pago (cobrança Pix) | 5 anos (obrigação fiscal) | Token do Mercado Pago só nos secrets do servidor; baixa só após conferir o pagamento na API |
| 7 | Pedidos de cadastro pelo assistente | Representantes de revendas | Nome da revenda, cidade, WhatsApp | Entrar em contato para cadastrar | Procedimentos preliminares de contrato a pedido do titular (art. 7º, V) | — | Notificação apagada em até 90 dias | Limite de pedidos por hora |
| 8 | Lista de não contatar | Representantes de revendas | Telefone e nome de quem pediu para não ser contatado | Respeitar a oposição ao contato | Legítimo interesse e exercício de direito (art. 7º, IX; art. 18, § 2º) | — | Enquanto durar a oposição | Só o admin vê |
| 9 | Notificações | Clientes, revendas, admin | Texto do aviso, horário | Avisar as etapas do pedido e pendências | Execução de contrato (art. 7º, V) | — | 30 dias após lida, ou 90 dias | Cada pessoa só lê as suas |

## Operadores (fornecedores que tratam dados em nome do Butigás)

| Fornecedor | Uso | Local dos dados | Observação |
|---|---|---|---|
| Supabase | Banco de dados, contas, funções do servidor | Estados Unidos (região us-east-1) | Transferência internacional amparada nos termos de proteção de dados do fornecedor (art. 33) |
| GitHub Pages | Hospedagem do site (sem dados de clientes) | Estados Unidos | Só arquivos do site |
| Mercado Pago | Cobrança Pix das faturas das revendas | Brasil | Dados bancários ficam com o Mercado Pago |
| ViaCEP | Busca de endereço pelo CEP | Brasil | Recebe só o CEP |
| OpenStreetMap (Nominatim) | Achar o ponto no mapa | Europa | Recebe o endereço ou a posição informada |
| WhatsApp (Meta) | Envio de códigos de acesso às revendas | Global | Só telefones de revendas |

## Medidas gerais de segurança
- Conexões criptografadas (HTTPS); Row Level Security em todas as tabelas; acesso anônimo só por funções do banco.
- Chaves secretas (service_role, Mercado Pago) só no servidor, nunca no site ou no git.
- Verificação em duas etapas nas contas do Supabase, GitHub e Mercado Pago (responsável: o controlador).
- Limpeza automática diária (pg_cron `butigas-limpar-dados`) e exclusão imediata pelo titular.
