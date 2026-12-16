// Junta as migrations num único arquivo para colar no SQL Editor do Supabase.
// Uso: npm run sql:instalar
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const aqui = path.dirname(fileURLToPath(import.meta.url));
const pasta = path.join(aqui, 'migrations');
const partes = fs.readdirSync(pasta).filter((f) => f.endsWith('.sql')).sort()
  .map((f) => `-- >>>>> ${f}\n${fs.readFileSync(path.join(pasta, f), 'utf8')}`);
const cab = `-- =====================================================================
-- Butigás · INSTALAÇÃO E ATUALIZAÇÃO COMPLETA (arquivo único)
-- Gerado de supabase/migrations por "npm run sql:instalar". Não edite à mão.
--
-- Cole tudo no SQL Editor do Supabase e clique em Run.
-- Serve para banco novo E para banco já instalado: pode rodar quantas vezes
-- quiser. O que já existe é mantido (dados, configurações, status) e o que
-- falta é criado; as funções são atualizadas para a versão mais nova.
-- =====================================================================

-- Pode rodar com o app aberto: reserva todas as tabelas do Butigás de uma vez, antes
-- de mudar qualquer coisa. Se alguma estiver em uso, solta tudo e tenta de novo (sem
-- isto, o app lendo ao mesmo tempo pode causar "deadlock detected").
do $$
declare v_tabelas text; v_antes text := current_setting('lock_timeout'); v_ok boolean := false;
begin
  select string_agg(format('%I.%I', n.nspname, c.relname), ', ' order by c.relkind desc, c.relname) into v_tabelas
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p', 'v')
     and pg_has_role(c.relowner, 'usage');
  if v_tabelas is null then return; end if;  -- banco novo
  -- Até 40 tentativas. Cada uma espera 4 s: mais que o detector de impasse do Postgres (1 s), que assim
  -- desfaz o impasse com o app lendo em outra ordem e a tentativa seguinte pega as tabelas.
  for i in 1..40 loop
    begin
      perform set_config('lock_timeout', '4s', true);
      execute 'lock table ' || v_tabelas || ' in access exclusive mode';
      v_ok := true;
    exception when lock_not_available or deadlock_detected then
      perform pg_sleep(0.1 + random() * 0.4);
    end;
    exit when v_ok;
  end loop;
  perform set_config('lock_timeout', v_antes, true);
  if not v_ok then
    raise exception 'O banco está em uso. Nada foi alterado: feche as abas do Butigás, espere 1 minuto e rode de novo.';
  end if;
end $$;

`;
fs.writeFileSync(path.join(aqui, 'instalar.sql'), cab + partes.join('\n\n'));
console.log('supabase/instalar.sql gerado');
