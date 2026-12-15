const MENSAGENS = {
  config_ausente: 'O app não está configurado. Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.',
  nao_autenticado: 'Sua sessão expirou. Entre de novo.',
  sem_permissao: 'Você não tem permissão para fazer isso.',
  sem_acesso_empresa: 'Este número não está ativo em nenhuma revenda.',
  tag_inexistente: 'Ímã não encontrado. Confira o QR code.',
  tag_bloqueada: 'Seu cadastro está bloqueado. Fale com o suporte do Butigás.',
  tag_nao_ativada: 'Este endereço ainda não foi cadastrado.',
  tag_ja_ativada: 'Este endereço já foi cadastrado.',
  aparelho_nao_verificado: 'Este endereço foi cadastrado em outro aparelho. Peça com seu nome e endereço por aqui.',
  nome_invalido: 'Informe seu nome.',
  telefone_invalido: 'Celular inválido. Use DDD + número.',
  cep_invalido: 'CEP inválido.',
  endereco_incompleto: 'Preencha rua, número, bairro e cidade.',
  localizacao_invalida: 'Não achamos esse endereço no mapa. Confira a rua e o bairro ou toque em “Usar minha localização”.',
  tipo_invalido: 'Escolha o tipo de botijão.',
  tipo_nao_vendido: 'Este pedido tem um tipo de botijão que sua revenda não vende.',
  quantidade_invalida: 'Escolha de 1 a 20 botijões no total.',
  pedido_em_aberto: 'Você já tem um pedido em andamento.',
  muitos_pedidos: 'Muitos pedidos em pouco tempo. Tente de novo mais tarde.',
  pedido_inexistente: 'Pedido não encontrado.',
  pedido_indisponivel: 'Este pedido não está mais disponível.',
  pedido_nao_cancelavel: 'Este pedido não pode mais ser cancelado.',
  pedido_nao_editavel: 'Este pedido não pode mais ser alterado.',
  ainda_no_prazo: 'O entregador ainda está no prazo. Você poderá cancelar se ele atrasar.',
  oferta_inexistente: 'Oferta não encontrada.',
  oferta_indisponivel: 'Esta oferta não está mais disponível. Escolha outra.',
  revenda_lotada: 'Essa revenda acabou de lotar. Escolha outra oferta.',
  revenda_indisponivel: 'Essa revenda não está disponível agora. Escolha outra oferta.',
  valor_invalido: 'Informe um valor válido.',
  tempo_invalido: 'Informe um tempo entre 5 e 240 minutos.',
  bloqueada_financeiro: 'Sua revenda está bloqueada por pendência financeira. Veja o Financeiro.',
  limite_pendentes: 'Você tem 5 entregas pendentes. Conclua uma para voltar a ofertar.',
  janela_encerrada: 'O tempo para ofertar neste pedido acabou.',
  fora_do_raio: 'Este pedido está fora do seu raio de entrega.',
  ja_ofertou: 'Sua revenda já ofertou neste pedido.',
  ofertas_esgotadas: 'Este pedido já recebeu 3 ofertas.',
  codigo_incorreto: 'Código incorreto.',
  acesso_incorreto: 'Número ou código incorreto. Confira os dois ou peça um novo código.',
  travado: 'Muitas tentativas erradas. O pedido foi travado: fale com o Butigás.',
  ja_entregue: 'Este pedido já foi entregue.',
  membro_inexistente: 'Membro não encontrado.',
  membro_desativado: 'Este número é de um membro desativado. Em Revendas, abra o lápis e toque em “Reativar”.',
  revenda_desativada: 'Esta revenda está desativada. Ative em Revendas para liberar o código.',
  papel_invalido: 'Papel inválido.',
  telefone_em_outra_revenda: 'Este número já está cadastrado em outra revenda.',
  ultimo_dono: 'A revenda precisa ter pelo menos um dono ativo.',
  nao_pode_desativar_a_si: 'Você não pode desativar o seu próprio número.',
  prospect_inexistente: 'Prospect não encontrado.',
  prospect_ja_convertido: 'Este prospect já virou revenda.',
  registro_anp_obrigatorio: 'Informe o registro da ANP.',
  telefone_dono_obrigatorio: 'Informe o WhatsApp do dono.',
  localizacao_obrigatoria: 'Localize a revenda no mapa antes de cadastrar.',
  fatura_inexistente: 'Fatura não encontrada ou já paga.',
  acao_invalida: 'Ação inválida.',
  muitas_tentativas: 'Muitas tentativas. Aguarde alguns minutos.',
  revenda_fechada: 'Sua revenda está fechada agora. Ajuste os dias e horários para ofertar.',
  horario_invalido: 'Confira os horários: use o formato HH:MM.',
  dados_invalidos: 'Dados inválidos.',
  codigo_vencido: 'Este código não vale mais. Peça um novo ao Butigás pelo WhatsApp.',
  telefone_de_outra_conta: 'Este número pertence a outra conta (por exemplo, a do administrador). Use outro número.',
  raio_invalido: 'Escolha um raio de 1 a 100 km.',
  cnpj_invalido: 'CNPJ inválido. Confira os números.',
  cnpj_ja_cadastrado: 'Este CNPJ já está cadastrado em outra revenda. Fale com o Butigás.',
  convite_inexistente: 'Não há convite para este número. Fale com o Butigás.',
  prospect_duplicado: 'Já existe uma empresa com este telefone.',
  prospect_descartado: 'Esta empresa pediu para não ser contatada e não pode ser cadastrada.',
  revenda_inexistente: 'Revenda não encontrada.',
  revenda_com_historico: 'Esta revenda já tem pedidos ou cobranças, e excluir apagaria esse histórico. Use “Desativar”.',
};

export function mensagemErro(e) {
  if (!e) return '';
  const bruto = String(e.codigo || e.message || e);
  if (MENSAGENS[bruto]) return MENSAGENS[bruto];
  if (/could not find the function/i.test(bruto)) return 'O banco ainda não foi atualizado. Administrador: rode o instalar.sql no Supabase.';
  if (/failed to fetch|network|load failed/i.test(bruto)) return 'Sem conexão com a internet. Tente de novo.';
  if (/anonymous sign-ins are disabled/i.test(bruto)) return 'Os pedidos estão desligados no servidor. Administrador: ligue “Allow anonymous sign-ins” no Supabase.';
  if (/signups not allowed|user not found/i.test(bruto)) return 'Este número não está cadastrado. Fale com o Butigás.';
  if (/token has expired|invalid|otp/i.test(bruto) && /token|otp|code/i.test(bruto)) return 'Código inválido ou expirado. Peça um novo.';
  if (/rate limit|too many|seconds/i.test(bruto)) return 'Muitas tentativas em pouco tempo. Aguarde um pouco e tente de novo.';
  if (/invalid login credentials/i.test(bruto)) return 'E-mail ou senha incorretos.';
  return 'Algo deu errado. Tente de novo.';
}
