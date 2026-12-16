# Plano de resposta a incidentes de segurança — Butigás

Base: LGPD art. 48 e Resolução CD/ANPD nº 15/2024. Responsável: Leonardo Ferreira de Souza Santos.

Um incidente é qualquer acesso, perda, vazamento ou alteração de dados pessoais sem autorização:
por exemplo, uma chave secreta publicada, um aparelho de revenda roubado, uma conta invadida ou um erro que mostre dados de um cliente a outra pessoa.

## 1. Conter (na primeira hora)
- Trocar na hora as chaves afetadas:
  - Supabase: em Settings > API, gerar novas chaves; trocar a senha do banco.
  - Mercado Pago: renovar o Access Token e rodar de novo `npx.cmd supabase secrets set MERCADOPAGO_ACCESS_TOKEN=...`.
  - GitHub: trocar a senha e revogar tokens.
- Aparelho de revenda perdido: no painel, Revendas > lápis > Desativar o membro (encerra as sessões).
- Se for falha no app, tirar a função do ar ou publicar a correção.

## 2. Avaliar (até 24 horas)
Anote numa página: o que aconteceu, quando começou, quando foi descoberto, quais dados e de quantas pessoas,
se os dados estavam protegidos e o que já foi feito.
Pergunta-chave: o incidente pode causar risco ou dano relevante às pessoas (fraude, constrangimento, exposição do endereço)?

## 3. Comunicar (até 3 dias úteis, se houver risco relevante)
- **ANPD**: pelo formulário de comunicação de incidente no site gov.br/anpd, com as informações do passo 2.
- **Pessoas afetadas**: mensagem simples e direta (aviso no app, WhatsApp ou e-mail), dizendo o que aconteceu,
  quais dados, o que já foi feito e o que a pessoa pode fazer. Modelo:

  > Olá! Aqui é do Butigás. No dia __/__ identificamos [o que aconteceu], que pode ter exposto [quais dados].
  > Já [o que foi feito]. Por segurança, [o que a pessoa pode fazer]. Dúvidas: leonardo_fsantos@hotmail.com ou (31) 99208-1310.

## 4. Registrar e aprender
- Guardar o registro do incidente por pelo menos 5 anos, mesmo que não tenha sido comunicado.
- Corrigir a causa e revisar este plano e o registro de operações.

## Contatos úteis
- ANPD: gov.br/anpd
- Supabase (suporte): supabase.com/dashboard/support
- Mercado Pago (segurança): pelo painel, em Ajuda
