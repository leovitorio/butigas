# Butigás

Marketplace de gás de cozinha (GLP).
O cliente pede pelo site, recebe até 3 ofertas das revendas da região e escolhe.
O entregador confirma a entrega com o código de 4 dígitos que o cliente informa na porta.
O Butigás cobra uma comissão fixa por botijão, faturada toda semana.

Regiões de lançamento: **BH e região** e **Itabira e região** (MG).

## Estrutura

```
supabase/
  migrations/            SQL: tabelas, índices, RLS, RPCs, view, pg_cron, Realtime, grants
  instalar.sql           ARQUIVO ÚNICO: instala e atualiza o banco (para o SQL Editor)
  functions/
    enviar-otp/          Send SMS Hook (fase 1 manual, fase 2 WhatsApp Cloud API)
    encerrar-sessoes-membro/
    enviar-push/         Web Push de "novo pedido na sua região"
  tests/                 testes do banco, inclusive concorrência (Postgres embutido),
                         com dados fictícios próprios que nunca vão para o Supabase
scripts/
  importar-cnpj/         importação mensal da base de CNPJ da Receita Federal
  importar-anp/          cruzamento opcional com a lista de revendas da ANP
config/regioes.json      regiões, municípios e CNAEs (usado pelo script)
src/                     app React (cliente, empresa e admin)
public/                  manifest, service worker, ícones
```

Regra de negócio fica no banco: as telas só chamam RPCs `security definer`, e toda tabela tem RLS.

## 1. Configurar o Supabase

### 1.1 Banco

1. Abra o projeto no painel do Supabase e vá em **SQL Editor**.
2. Cole **todo** o conteúdo de `supabase/instalar.sql` e clique em **Run**.

É um arquivo só, e serve tanto para instalar quanto para atualizar. Pode rodar quantas vezes precisar:
o que já existe é mantido (dados, configurações e status) e o que falta é criado; as funções ficam na
versão mais nova. Sempre que o app ganhar algo novo no banco, basta rodar o `instalar.sql` de novo.
Com a Supabase CLI, o equivalente é `supabase link --project-ref SEU_REF` seguido de `supabase db push`.

**Atualização automática (sem copiar e colar).** Preencha uma vez, no `.env.local`:

- `SUPABASE_DB_URL`: painel do Supabase, botão **Connect**, opção **Session pooler**. Cole como está.
- `SUPABASE_DB_PASSWORD`: a senha do banco, entre aspas simples.

Depois, `npm run sql:aplicar` gera o `instalar.sql` e aplica no banco. É tudo ou nada: se der erro, nada muda.
Essas duas linhas nunca levam o prefixo `VITE_` nem vão para a Vercel.

Se você mudar alguma migration e preferir colar à mão, gere de novo o arquivo único:

```
npm run sql:instalar
```

### 1.2 pg_cron

1. Em **Database > Extensions**, habilite `pg_cron`.
2. Se o pg_cron foi habilitado **depois** de rodar o `instalar.sql`, agende os jobs no SQL Editor:

```sql
select cron.schedule('butigas-expirar-pedidos', '* * * * *',  'select public._expirar_pedidos()');
select cron.schedule('butigas-fechar-semana',   '0 6 * * 1',  'select public._fechar_semana()');
select cron.schedule('butigas-vencimentos',     '30 6 * * *', 'select public._atualizar_vencimentos()');
select cron.schedule('butigas-limpar-otp',      '0 7 * * *',  'select public._limpar_otp()');
select cron.schedule('butigas-limpar-notificacoes', '15 7 * * *', 'select public._limpar_notificacoes()');
```

Os horários estão em UTC. `0 6 * * 1` é segunda às 03:00 em Brasília.
O job de minuto em minuto também amplia o raio da busca (5 → 10 → 15 → 20 km e, se houver revenda que entregue mais longe, 30 → 50 → 100 km) quando o cliente fecha a página.

### 1.3 Autenticação

Em **Authentication > Sign In / Providers**:

1. Ligue **Allow anonymous sign-ins**. É o que dá um `user_id` ao cliente sem login visível.
   Recomendado: ative também o CAPTCHA (Turnstile ou hCaptcha) para conter abuso de contas anônimas.
2. Deixe o provedor **Email** ligado: o login da revenda usa ele. O provedor **Phone** não é necessário.

### 1.4 Usuário admin

1. Em **Authentication > Users > Add user**, crie seu usuário com e-mail e senha.
2. No SQL Editor:

```sql
insert into public.admins (user_id, nome)
select id, 'Admin' from auth.users where email = 'seu-email@exemplo.com';
```

Ou use o arquivo `supabase/criar-admin.sql`: troque o e-mail, a senha e o nome no topo e execute no SQL Editor.

O painel fica em `/admin`.

### 1.5 Edge Functions

Instale a [Supabase CLI](https://supabase.com/docs/guides/cli), faça `supabase login` e `supabase link --project-ref SEU_REF`. Depois:

```
supabase functions deploy enviar-otp --no-verify-jwt
supabase functions deploy enviar-push --no-verify-jwt
supabase functions deploy encerrar-sessoes-membro
```

`enviar-otp` e `enviar-push` são chamadas pelo próprio Supabase (hook e webhook), por isso não exigem JWT.
Elas validam um segredo próprio.

**Send SMS Hook (códigos OTP) sem publicar função:** em **Authentication > Hooks > Send SMS hook**, escolha **Postgres**,
schema `public`, função `hook_enviar_sms` (criada pelo `instalar.sql`). O código aparece em `/admin/otp` para você enviar pelo WhatsApp.

**Alternativa com a Edge Function (necessária só para o envio automático pela WhatsApp Cloud API):**

1. Em **Authentication > Hooks**, adicione o **Send SMS hook** do tipo HTTPS com a URL
   `https://SEU_REF.supabase.co/functions/v1/enviar-otp`.
2. Gere o segredo na mesma tela e grave-o nas variáveis da função:

```
supabase secrets set SEND_SMS_HOOK_SECRETS="v1,whsec_..." OTP_MODO=manual
```

Na fase 1 (`OTP_MODO=manual`) a função não envia nada.
Ela grava o código em `otp_pendentes`, e você o vê na hora em `/admin/otp`, com o botão "Abrir WhatsApp" e a mensagem pronta.
O limite é de 5 códigos por telefone por hora, configurável em `config.max_otp_hora_telefone`.

Para a fase 2, aprove um modelo de autenticação na WhatsApp Cloud API e troque o modo:

```
supabase secrets set OTP_MODO=whatsapp WHATSAPP_TOKEN=... WHATSAPP_PHONE_NUMBER_ID=... WHATSAPP_TEMPLATE=codigo_butigas
```

### 1.6 Notificações Web Push

1. Gere as chaves VAPID:

```
npx web-push generate-vapid-keys
```

2. Grave as chaves e um segredo do webhook:

```
supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:voce@exemplo.com PUSH_WEBHOOK_SECRET=um-segredo-longo
```

3. O aviso a cada pedido novo é feito pelo gatilho `push_pedido_novo` (migration 18), com pg_net. Guarde no Vault do banco
   (SQL Editor) o endereço da função e o mesmo segredo do passo 2:

```
select vault.create_secret('https://SEU_REF.supabase.co/functions/v1/enviar-push', 'butigas_push_url');
select vault.create_secret('um-segredo-longo', 'butigas_push_segredo');
```

   Publique a função com `supabase functions deploy enviar-push --no-verify-jwt`.
4. Coloque a chave pública também no frontend, em `VITE_VAPID_PUBLIC_KEY`.

No iPhone, o push só funciona com o app instalado na tela de início (iOS 16.4 ou mais novo).
Com o painel aberto, o app também fala "Ó o gás!" quando chega pedido novo.

### 1.7 Configurações de negócio

Ficam na tabela `config` e podem ser alteradas no SQL Editor ou pelo Table Editor:

| chave | padrão |
|---|---|
| comissao_percentual (% do valor de cada entrega) | 1, pela tela **Comissão** |
| limite_credito_padrao | 300 |
| janela_ofertas_min | 3 |
| escolha_ofertas_min | 10 |
| max_pendentes_revenda | 5 |
| tolerancia_atraso_min | 15 |
| vencimento_dias / carencia_dias | 3 / 2 |
| chave_pix | (preencha) |

### 1.8 Pagamento das faturas por Pix (Mercado Pago)

A fatura fecha toda segunda. Depois disso, o dono da revenda toca em **Gerar Pix** no Financeiro, paga pelo app do banco
e a fatura fica paga sozinha quando o Mercado Pago confirma (sem comprovante). O token do Mercado Pago fica só nos
secrets das Edge Functions: nunca no `.env`, no site ou no git.

1. Na conta Mercado Pago que vai receber, cadastre uma chave Pix.
2. Em Mercado Pago Developers > Suas integrações, crie uma aplicação e copie o **Access Token** das credenciais de produção
   (para testar antes, use o das credenciais de teste).
3. No terminal, com a Supabase CLI ligada ao projeto:

```
supabase secrets set MERCADOPAGO_ACCESS_TOKEN=APP_USR-...
supabase functions deploy gerar-pix-fatura
supabase functions deploy webhook-mercadopago --no-verify-jwt
```

4. Recomendado: em Suas integrações > Webhooks, cadastre `https://SEU_REF.supabase.co/functions/v1/webhook-mercadopago`
   com o evento **Pagamentos**, copie a assinatura secreta e rode `supabase secrets set MERCADOPAGO_WEBHOOK_SECRET=...`.

O webhook não confia no aviso: ele consulta o pagamento na API e só baixa a fatura se o Pix estiver aprovado, for o
gerado para ela e tiver o valor completo. O Pix vale 24 horas; depois, o botão gera outro.

## 2. Rodar o app

```
npm install
cp .env.example .env.local    # preencha VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY
npm run dev
```

Build de produção: `npm run build` gera a pasta `dist/`.
Qualquer hospedagem estática serve, desde que todas as rotas caiam no `index.html`.
O projeto já traz `vercel.json` (Vercel) e `public/_redirects` (Netlify/Cloudflare Pages).
O service worker só é registrado no build de produção e exige HTTPS.

Rotas principais:

| rota | quem usa |
|---|---|
| `/t/CODIGO` | cliente: pedido em etapas e ofertas |
| `/p/TOKEN` | acompanhamento público do pedido |
| `/empresa` | revendas (login por WhatsApp) |
| `/admin` | administração |

## 2.1 Revenda de teste

1. No painel, **Revendas > Nova revenda de teste**, com um número seu como WhatsApp do dono.
2. Na linha dela, clique no ícone da chave. Entre em `/empresa/login` com o número e o código.
3. Ao terminar, clique na lixeira em **Ações**: a revenda de teste sai com os pedidos e cobranças dela.
   Revendas reais só podem ser excluídas se nunca tiveram pedido nem cobrança; nos outros casos, desative.

O login da revenda não usa o provedor Phone nem o hook de SMS (só o provedor Email ligado). O **cliente** também não: ele informa só nome e endereço.

## 3. Cadastro manual de revendas

1. Em **Revendas > Nova revenda**, informe o nome, o endereço e o WhatsApp. O CEP (lupa) preenche rua, bairro e cidade; o número é manual e, em branco, fica "S/N".
   Ela já nasce ativa, com raio de 20 km. CNPJ e registro ANP aparecem como "Dados pendentes": complete no lápis.
2. Clique no ícone da chave para enviar o código de acesso pelo WhatsApp (6 dígitos, vale até pedirem outro, trava em 5 erros seguidos).
   O link da mensagem usa `VITE_SITE_URL`. O banco gera o código e a empresa digita em `/empresa/login`.
3. O botão **Receber código** do login gera um código novo e põe o pedido em **Códigos OTP**, com a mensagem pronta para enviar.
   Se o número não puder receber código (não cadastrado, desativado, descartado), o motivo aparece na mesma lista e no sininho.

A tela de Prospecção foi retirada. A tabela `prospects` continua no banco: guarda quem pediu para não ser contatado
("descartado"), que não pode ser cadastrado.

## 3.1 Importar as revendas da Receita Federal (script opcional, hoje sem tela no painel)

1. Baixe os dados abertos do CNPJ. O conjunto "Cadastro Nacional da Pessoa Jurídica - CNPJ" está no portal dados.gov.br,
   que aponta para a pasta mensal da Receita (hoje em `arquivos.receitafederal.gov.br`).
   Confira o endereço atual no portal, porque ele muda às vezes.
2. Da pasta do mês mais recente, baixe `Municipios.zip`, todos os `Estabelecimentos0.zip` a `Estabelecimentos9.zip` e todos os `Empresas0.zip` a `Empresas9.zip`.
   Coloque tudo numa pasta, sem descompactar.
3. Configure o acesso ao banco **só no seu computador**:

```
cd scripts
npm install
cp .env.example .env    # SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY
```

A `service_role` dá acesso total ao banco. Ela fica apenas em `scripts/.env`, que o git ignora, e nunca vai para o frontend.

4. Rode a importação:

```
npm run importar-cnpj -- C:\dados\cnpj
```

O script lê os arquivos em streaming, converte de ISO-8859-1 para UTF-8 e aplica os filtros:
CNAE 4784900 como principal ou secundário, situação ativa, UF MG e os municípios de `config/regioes.json`.
Ele gera `scripts/importar-cnpj/saida/prospects.csv` para conferência, faz upsert em `prospects` pelo CNPJ
e marca `ativo_receita = false` em quem saiu da base, sem apagar.
No fim, imprime o resumo por região e município.

Opções úteis:

- `--sem-supabase` só gera o CSV.
- `--sem-prefiltro` parseia todas as linhas, para auditoria (mais lento).

Para testar sem baixar nada, gere uma amostra fictícia:

```
npm run amostra-cnpj -- ./amostra
npm run importar-cnpj -- ./amostra --sem-supabase
```

Para incluir cidades ou CNAEs, edite só o `config/regioes.json`.
O script avisa se alguma cidade configurada não existir no arquivo de municípios.

### Cruzamento com a ANP (opcional)

Exporte a lista de revendas autorizadas da ANP em CSV e rode:

```
npm run importar-anp -- C:\dados\anp.csv
```

O script detecta as colunas de CNPJ e de número de autorização.
Se não detectar, use `--coluna-cnpj` e `--coluna-registro`.

## 4. Testes do banco

```
npm run test:db
```

Sobe um Postgres 17 embutido (sem Docker), aplica um shim do ambiente Supabase, as migrations e os dados fictícios de `supabase/tests/dados_teste.sql`, e roda mais de 300 verificações.
Esses dados existem só no banco temporário do teste.
Entre elas:

- 2 aceites simultâneos na mesma revenda com 4 pendentes: sempre 1 aceita e a outra recebe `revenda_lotada`, nunca 6 pendentes;
- 2 revendas disputando a 3ª vaga de oferta do mesmo pedido;
- 2 pedidos simultâneos na mesma tag;
- 5 tentativas erradas de código, que persistem e travam o pedido;
- RLS: `codigo_entrega` e `token_acompanhamento` nunca chegam à revenda, e `anon` não lê nenhuma tabela;
- faturamento semanal, vencimento, bloqueio por atraso e por limite de crédito.

## 5. LGPD na prospecção

- A lista de prospects é só para contato comercial com a própria empresa, com base no legítimo interesse.
- A mensagem pronta de WhatsApp já informa que o contato veio dos dados públicos do CNPJ.
- Quem pedir para não ser contatado vira `descartado`, com o motivo. O painel esconde os botões de contato dessas empresas.
- A tabela `prospects` só é lida pelo admin (RLS) e não aparece em nenhuma tela pública.

## Decisões de implementação

- **Login do cliente:** anônimo, sem celular nem código. Ele informa nome e endereço (pelo CEP ou pela localização) e digita o número da casa.
  Sem a localização, a posição no mapa vem do endereço. Num aparelho novo, o ímã já ativado não mostra nenhum dado e leva a `/pedir`.
- **Sessões separadas por área:** cliente, empresa e admin guardam sessões diferentes no aparelho, então o dono de uma revenda pode também ser cliente.
- **Escolha depois da janela:** com ofertas na mesa, o cliente tem mais 10 minutos para escolher (`escolha_ofertas_min`). Sem ofertas, o pedido expira ao fim dos 3 minutos.
- **Entregador:** o dono ou o atendente atribui cada entrega a um entregador na tela de entregas.
- **Bloqueio por crédito:** conta tudo o que ainda não foi pago, ou seja, lançamentos não faturados mais faturas abertas ou vencidas. Assim, o bloqueio só sai com o pagamento.
- **Membros novos:** o cadastro cria o usuário de Auth com o telefone já confirmado, para que o login com `shouldCreateUser: false` funcione.
- **Desativar membro:** a Edge Function apaga as sessões e os refresh tokens pelo `user_id`. `auth.admin.signOut` exige o JWT do próprio usuário, por isso não serve aqui.
  O acesso cai na hora de qualquer forma, porque todas as RPCs checam se o membro está ativo.

## Link do entregador

- Em **Entregas**, o dono ou o atendente toca em **Enviar link ao entregador**: o WhatsApp abre com o link `/e/:token`.
- Sem login, o entregador marca **Saiu para entrega**, **Chegou no local** (o cliente é avisado) e **Confirmar entrega**, com o código do cliente.
- O link nunca mostra o código de entrega. Ele deixa de mostrar os dados quando a entrega termina e muda se o entregador for trocado.

## Pedido pelo site e busca por raio

- Em `/`, o botão **Pedir gás agora** leva a `/pedir`. Quem já tem endereço neste aparelho vai direto para ele.
  Em **Meus pedidos** (`/meus-pedidos`) o cliente revê os pedidos feitos no aparelho e o código de entrega.
  O endereço fica na tabela `tags` com `origem = 'site'`.
- O pedido é feito em etapas, no site e no ímã: **botijão** (P5, P8, P13 e P45, um ou mais tipos), **quantidade** de cada tipo (até 20 no total), **nome**, **endereço**
  (já vem o do último pedido) e **resumo**. Dá para voltar e alterar; só o **Confirmar pedido** do resumo envia
  (`fazer_pedido`). Os tipos ficam em `src/lib/botijoes.js` e em `_conferir_itens`, no banco.
  A comissão de cada tipo é definida em **Valores por entrega** (`/admin/valores`) e vale para as entregas confirmadas dali em diante.
- A tela de tags (ímãs) saiu do painel. As funções e a tabela `tags` continuam no banco, porque guardam o endereço dos pedidos do site.
- A busca começa pelas revendas **abertas** a até 5 km. Se nenhuma ofertar em 45 s, ela passa para 10 km,
  depois 15 e 20 km, e cada anel novo ganha pelo menos 1 minuto. As revendas do anel novo recebem o aviso no
  sininho. Os raios e o tempo de cada passo estão em `config`: `raios_busca_km` e `passo_raio_seg`.
- O raio de cada revenda (`revendas.raio_km`) é até onde ela aceita entregar. A revenda só vê o pedido quando
  ele está dentro do raio da busca **e** do raio dela. Revendas novas começam com 20 km, e o dono pode ir até 100 km.
  Acima de 20 km, a busca só continua se houver revenda aberta que aceite entregar a essa distância.
- Em **Solicitações** (`/empresa/solicitacoes`) a revenda acompanha os pedidos feitos dentro do raio dela, e o dono
  muda esse raio (de 1 a 100 km) e o endereço da revenda, com busca pelo CEP.
- Em **Botijões** (`/empresa/botijoes`) o dono marca os tipos que vende (`revendas.tipos_botijao`). A revenda só recebe
  pedidos que atende inteiros: P13 e P45 no mesmo pedido chega só a quem vende os dois. Sem escolha, recebe todos.
- Uma revenda está aberta quando está dentro dos **dias e horários**
  que o dono configurou em **Horários** (`/empresa/horarios`), dia por dia (horário de Brasília). Sem horário configurado, ela atende
  a qualquer hora. Cada dia tem um botão **24h** (grava 00:00 às 00:00).

## Notificações (sininho)

As telas se atualizam sozinhas: cada mudança no banco grava um sinal em `sinais` (só o assunto e para quem, sem dados) e a tela busca de novo (`src/lib/aoVivo.js`).
Os links sem login (`/p` e `/e`) consultam a cada 4 segundos, porque nenhuma tabela é aberta para visitantes.

O sino no topo mostra os avisos de cada pessoa e recebe os novos na hora, pelo Realtime:

- **cliente:** oferta nova, saiu para entrega, entregue, cancelado e pedido expirado;
- **revenda:** pedido novo perto, oferta aceita ou não escolhida, cancelamento, entrega atribuída ao
  entregador, fatura fechada, vencida e paga, bloqueio e desbloqueio;
- **admin:** código OTP para enviar, entrega travada, cliente bloqueado por trotes, fatura vencida e revenda bloqueada.

Os avisos são criados por gatilhos no banco (`supabase/migrations/20261214000700_notificacoes.sql`).
Cada pessoa só lê os próprios. Os lidos há mais de 30 dias e qualquer aviso com mais de 90 dias são apagados.

## Publicar no GitHub

`npm run publicar` (ou `npm run publicar -- "mensagem"`) confere se não há senha nos arquivos, faz o build, o commit e envia o código para a branch `main`.
O site pronto vai para a branch `gh-pages`, que o GitHub Pages mostra em https://leovitorio.github.io/butigas/ (**Settings > Pages > Branch: gh-pages**).
Para usar domínio próprio, troque `SITE` em `scripts/publicar.mjs` antes de imprimir os ímãs: o QR code leva o endereço do site.
Se algo falhar, nada é enviado; nunca usa `--force`. Os arquivos `.env` ficam só no computador.
O banco não é atualizado por aqui: para isso, use `npm run sql:aplicar`.
