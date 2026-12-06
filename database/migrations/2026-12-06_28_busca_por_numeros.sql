-- =====================================================================
-- CRM Polatto — Migration 28: busca por telefone, CPF e CNPJ só com números.
--
-- Achado no teste de Organizações e Contatos: a coluna de busca
-- (busca_sem_acento, migration 23) guardava telefone e documento do jeito
-- que foram gravados. Quem digitava só os números não achava nada:
--   "45723174"     não achava o CNPJ 45.723.174/0001-10
--   "11912345678"  não achava o telefone (11) 91234-5678
-- E o mesmo número aparece gravado de vários jeitos (cadastro formata,
-- planilha importada vem crua), então nenhum formato digitado achava todos.
--
-- Agora cada fonte junta, numa linha a mais, a versão SÓ COM NÚMEROS desses
-- campos. O front (src/lib/buscaSemAcento.ts) manda só os dígitos quando o
-- termo é numérico ("(11) 91234-5678", "45.723.174/0001-10", "2026-0001"),
-- e isso acha o registro qualquer que seja o formato gravado.
--
--   clientes, vw_negocios_saude  + telefone (números)
--   pessoas                      + telefone (números), cpf, cpf (números)
--   organizacoes                 + cnpj (números), telefone, telefone (números)
--   vw_orcamentos_lista          + numero (números)
--
-- Tudo o que a busca encontrava continua sendo encontrado (as linhas
-- antigas ficam iguais; só entra linha nova). Separadas por quebra de linha,
-- como na 23: o termo nunca casa pedaço de um campo com pedaço de outro.
--
-- Idempotente. Não há índice sobre estas funções (nada a recriar).
-- =====================================================================

create or replace function public.so_numeros(p_texto text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
    select nullif(pg_catalog.regexp_replace(coalesce(p_texto, ''), '\D', '', 'g'), '');
$$;

comment on function public.so_numeros(text) is 'Só os dígitos do texto (nulo quando não há nenhum). Usada na busca por telefone/CPF/CNPJ.';

create or replace function public.busca_sem_acento(p_linha public.pessoas)
returns text
language sql
stable
set search_path = ''
as $$
    select public.sem_acento(pg_catalog.concat_ws(E'\n',
        p_linha.nome, p_linha.email, p_linha.telefone, p_linha.cargo,
        public.so_numeros(p_linha.telefone), p_linha.cpf, public.so_numeros(p_linha.cpf)));
$$;

create or replace function public.busca_sem_acento(p_linha public.organizacoes)
returns text
language sql
stable
set search_path = ''
as $$
    select public.sem_acento(pg_catalog.concat_ws(E'\n',
        p_linha.nome_fantasia, p_linha.razao_social, p_linha.cnpj, p_linha.setor,
        public.so_numeros(p_linha.cnpj), p_linha.telefone, public.so_numeros(p_linha.telefone)));
$$;

do $$
begin
    if to_regclass('public.vw_negocios_saude') is not null then
        execute $f$
            create or replace function public.busca_sem_acento(p_linha public.vw_negocios_saude)
            returns text
            language sql
            stable
            set search_path = ''
            as $body$
                select public.sem_acento(pg_catalog.concat_ws(E'\n',
                    p_linha.nome, p_linha.telefone, public.so_numeros(p_linha.telefone)));
            $body$
        $f$;
    end if;

    if to_regclass('public.vw_orcamentos_lista') is not null then
        execute $f$
            create or replace function public.busca_sem_acento(p_linha public.vw_orcamentos_lista)
            returns text
            language sql
            stable
            set search_path = ''
            as $body$
                select public.sem_acento(pg_catalog.concat_ws(E'\n',
                    p_linha.numero, p_linha.titulo, p_linha.cliente_nome, public.so_numeros(p_linha.numero)));
            $body$
        $f$;
    end if;

    -- Só depois da virada (clientes é a view do modelo novo), como na 23.
    if exists (
        select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname = 'clientes' and c.relkind = 'v'
    ) then
        execute $f$
            create or replace function public.busca_sem_acento(p_linha public.clientes)
            returns text
            language sql
            stable
            set search_path = ''
            as $body$
                select public.sem_acento(pg_catalog.concat_ws(E'\n',
                    p_linha.nome, p_linha.telefone, public.so_numeros(p_linha.telefone)));
            $body$
        $f$;
    end if;
end $$;

-- Privilégios: mesma regra da 23 (nada para a chave pública).
do $$
declare
    r record;
begin
    for r in
        select p.oid::regprocedure as fn
        from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
        where ns.nspname = 'public' and p.proname in ('so_numeros', 'busca_sem_acento')
    loop
        execute format('revoke execute on function %s from public', r.fn);
        if exists (select 1 from pg_roles where rolname = 'anon') then
            execute format('revoke execute on function %s from anon', r.fn);
        end if;
        if exists (select 1 from pg_roles where rolname = 'authenticated') then
            execute format('grant execute on function %s to authenticated', r.fn);
        end if;
    end loop;
end $$;
