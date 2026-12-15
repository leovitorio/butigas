-- =====================================================================
-- Butigás · dados fictícios usados SOMENTE pelos testes automáticos
-- (npm run test:db). Não aplicar no projeto Supabase.
-- =====================================================================

do $$
declare
  v_r1 uuid := '11111111-1111-4111-8111-111111111111';
  v_r2 uuid := '22222222-2222-4222-8222-222222222222';
  v_r3 uuid := '33333333-3333-4333-8333-333333333333';
  v_cli uuid;
  v_tag uuid;
  v_ped uuid;
  i int;
  v_aceito timestamptz;
  v_prom int;
  v_real int;
begin
  -- Revendas fictícias (todas em BH, raios cobrindo o centro-sul)
  insert into revendas (id, nome, cnpj, registro_anp, telefone_principal, endereco, municipio, regiao, lat, lng, raio_km)
  values
    (v_r1, 'Gás Teste Savassi',      '11111111000191', 'ANP-TESTE-0001', '5531900000001',
     'Rua Fictícia, 100 - Savassi, Belo Horizonte/MG', 'Belo Horizonte', 'BH', -19.9386, -43.9350, 8),
    (v_r2, 'Chama Teste Centro',     '22222222000192', 'ANP-TESTE-0002', '5531900000011',
     'Av. Imaginária, 200 - Centro, Belo Horizonte/MG', 'Belo Horizonte', 'BH', -19.9208, -43.9378, 8),
    (v_r3, 'Botijão Teste Pampulha', '33333333000193', 'ANP-TESTE-0003', '5531900000021',
     'Rua Exemplo, 300 - Pampulha, Belo Horizonte/MG', 'Belo Horizonte', 'BH', -19.8517, -43.9700, 15)
  on conflict (id) do nothing;

  perform public._adicionar_membro(v_r1, '5531900000001', 'dono',       'Dona Teste');
  perform public._adicionar_membro(v_r1, '5531900000002', 'atendente',  'Atendente Teste');
  perform public._adicionar_membro(v_r1, '5531900000003', 'entregador', 'Entregador Teste');
  perform public._adicionar_membro(v_r2, '5531900000011', 'dono',       'Dono Centro');
  perform public._adicionar_membro(v_r3, '5531900000021', 'dono',       'Dono Pampulha');

  -- 10 tags livres
  for i in 1..10 loop
    insert into tags (codigo, lote) values ('TESTE' || lpad(i::text, 3, '0'), 'SEED') on conflict (codigo) do nothing;
  end loop;

  -- Cliente fictício com uma tag ativa, usada para o histórico de entregas
  v_cli := public._garantir_usuario_telefone('5531900000099');
  insert into tags (codigo, status, user_id, endereco_completo, cep, logradouro, numero, bairro, municipio,
                    lat, lng, telefone_cliente, ativada_em, lote)
  values ('HIST0001', 'ativa', v_cli, 'Rua do Histórico, 1 - Funcionários, Belo Horizonte/MG - CEP 30140-000',
          '30140000', 'Rua do Histórico', '1', 'Funcionários', 'Belo Horizonte',
          -19.9320, -43.9290, '5531900000099', now() - interval '90 days', 'SEED')
  on conflict (codigo) do nothing;
  select id into v_tag from tags where codigo = 'HIST0001';

  -- Histórico: 15 entregas (Savassi), 12 (Centro), 3 (Pampulha → "Nova no app")
  if not exists (select 1 from pedidos where tag_id = v_tag) then
    for i in 1..30 loop
      v_aceito := now() - make_interval(days => 60 - i, hours => (i % 5));
      v_prom   := 30 + (i % 3) * 10;                   -- 30, 40 ou 50 min
      v_real   := v_prom - 8 + ((i * 7) % 20);         -- entre -8 e +11 min do prometido
      insert into pedidos (tag_id, quantidade, status, revenda_id, valor, tempo_prometido_min,
                           criado_em, ofertas_ate, aceito_em, saiu_em, entregue_em, entregue_por)
      values (v_tag, 1 + (i % 2), 'entregue',
              case when i <= 15 then v_r1 when i <= 27 then v_r2 else v_r3 end,
              (1 + (i % 2)) * 115.00, v_prom,
              v_aceito - interval '2 minutes', v_aceito + interval '1 minute', v_aceito,
              v_aceito + interval '5 minutes', v_aceito + make_interval(mins => v_real), null)
      returning id into v_ped;
    end loop;
  end if;

  -- Prospects de exemplo (dados fictícios)
  insert into prospects (cnpj, razao_social, nome_fantasia, cnae_origem, regiao, municipio, bairro, endereco, cep,
                         telefone1, telefone2, email, data_inicio_atividade, lat, lng, status_prospeccao, revenda_id, registro_anp, anp_verificado)
  values
    ('11111111000191', 'GAS TESTE SAVASSI LTDA', 'GÁS TESTE SAVASSI', 'principal', 'BH', 'Belo Horizonte', 'SAVASSI',
     'RUA FICTICIA, 100', '30140000', '3190000001', null, null, '2015-03-10', -19.9386, -43.9350, 'cadastrado', v_r1, 'ANP-TESTE-0001', true),
    ('44444444000194', 'DISTRIBUIDORA EXEMPLO DE GAS LTDA', 'EXEMPLO GAS', 'principal', 'BH', 'Belo Horizonte', 'BARREIRO',
     'AVENIDA EXEMPLO, 1500', '30640000', '3190000044', '31900000044', 'contato@exemplo.invalid', '2010-06-01', null, null, 'nao_visitado', null, null, false),
    ('55555555000195', 'MERCEARIA FICTICIA ME', null, 'secundario', 'BH', 'Contagem', 'ELDORADO',
     'RUA DOS TESTES, 45', '32310000', '3190000055', null, null, '2018-11-20', null, null, 'agendado', null, null, false),
    ('66666666000196', 'GAS IMAGINARIO EIRELI', 'GAS IMAGINARIO', 'principal', 'BH', 'Betim', 'CENTRO',
     'RUA SEM FIM, 10', '32600000', null, null, null, '2012-01-15', null, null, 'nao_visitado', null, null, false),
    ('77777777000197', 'REVENDA DEMO DE GLP LTDA', 'DEMO GLP', 'principal', 'Itabira', 'Itabira', 'CENTRO',
     'RUA DEMONSTRACAO, 77', '35900000', '3190000077', null, null, '2009-08-08', null, null, 'interessado', null, null, false),
    ('88888888000198', 'GAS MODELO MONLEVADE LTDA', 'GAS MODELO', 'principal', 'Itabira', 'João Monlevade', 'CARNEIRINHOS',
     'AVENIDA MODELO, 800', '35930000', '3190000088', null, null, '2016-04-04', null, null, 'visitado', null, null, false),
    ('99999999000199', 'ARMAZEM TESTE NOVA ERA ME', null, 'secundario', 'Itabira', 'Nova Era', 'CENTRO',
     'PRACA FICTICIA, 5', '35920000', null, null, null, '2020-02-02', null, null, 'recusou', null, null, false),
    ('12121212000112', 'GAS EXEMPLAR SABARA LTDA', 'GAS EXEMPLAR', 'principal', 'BH', 'Sabará', 'GENERAL CARNEIRO',
     'RUA EXEMPLAR, 12', '34515000', '3190000012', null, null, '2014-07-07', null, null, 'nao_visitado', null, null, false)
  on conflict (cnpj) do nothing;

  update revendas set prospect_id = (select id from prospects where cnpj = '11111111000191') where id = v_r1;
end $$;

