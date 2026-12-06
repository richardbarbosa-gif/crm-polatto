-- =====================================================================
-- CRM Polatto — Migration 29: o mês dos relatórios no horário de Brasília.
--
-- Achado no teste de Dashboard e Relatórios: o banco roda em UTC e o
-- recorte por mês usava a data UTC. Uma venda fechada em 30/11 às 22h
-- (Brasília) é 01/12 01h em UTC: contava como venda de DEZEMBRO — na meta
-- do mês, no Dashboard e na Equipe. O mesmo valia para o mês de cadastro
-- do relatório de origens e para a meta gravada ao salvar um membro da
-- equipe depois das 21h do último dia do mês.
--
--   vw_performance_vendedores  mês da venda em Brasília; e o vendedor é
--                              achado pelo responsavel_id, com o nome só
--                              como reserva (antes "id OU nome": o mesmo
--                              negócio podia contar para duas pessoas)
--   vw_vendas_por_origem       mês de cadastro em Brasília
--   salvar_membro_equipe       meta mensal do mês de Brasília
--
-- As colunas das views não mudam (nome, tipo e ordem): o front não muda.
-- Idempotente.
-- =====================================================================

create or replace function public.mes_em_brasilia(p_quando timestamptz)
returns date
language sql
immutable
parallel safe
set search_path = ''
as $$
    select pg_catalog.date_trunc('month', p_quando at time zone 'America/Sao_Paulo')::date;
$$;

comment on function public.mes_em_brasilia(timestamptz) is
    'Primeiro dia do mês do instante no horário de Brasília (o banco roda em UTC).';

do $$
begin
    execute $view$
        create or replace view public.vw_performance_vendedores as
        select
            n.tenant_id,
            f.id as funcionario_id,
            public.mes_em_brasilia(coalesce(n.fechado_em, n.updated_at, n.created_at)) as mes_referencia,
            count(*)::bigint as vendas_qtd,
            coalesce(sum(
                coalesce(n.valor, public.to_numeric_seguro(n.dados_extras->>'conta_energia_media'))
            ), 0)::numeric as vendas_valor
        from public.negocios n
        join public.funcionarios f
          on f.tenant_id = n.tenant_id
         and (
             f.id = n.responsavel_id
             -- Nome só quando o id não aponta para ninguém da equipe
             -- (negócio antigo, importado, ou membro removido).
             or (
                 lower(btrim(f.nome)) = lower(btrim(coalesce(n.responsavel, '')))
                 and not exists (
                     select 1 from public.funcionarios f2
                     where f2.tenant_id = n.tenant_id and f2.id = n.responsavel_id
                 )
             )
         )
        left join public.pipeline_stages ps on ps.id = n.stage_id
        where n.deleted_at is null
          and coalesce(ps.ganho, false) = true
        group by
            n.tenant_id,
            f.id,
            public.mes_em_brasilia(coalesce(n.fechado_em, n.updated_at, n.created_at))
    $view$;
    execute 'alter view public.vw_performance_vendedores set (security_invoker = on)';
    execute 'grant select on public.vw_performance_vendedores to authenticated';
end $$;

do $$
begin
    if to_regclass('public.canais_origem') is not null then
        execute $view$
            create or replace view public.vw_vendas_por_origem
            with (security_invoker = on)
            as
            select
                n.tenant_id,
                coalesce(co.nome, nullif(btrim(n.dados_extras ->> 'origem'), ''), 'Não informado') as origem,
                n.stage_id,
                coalesce(ps.nome, n.status) as status,
                n.responsavel,
                public.mes_em_brasilia(n.created_at) as mes_cadastro,
                count(*)::bigint as total_leads,
                coalesce(sum(coalesce(nullif(n.valor, 0), public.to_numeric_seguro(n.dados_extras ->> 'conta_energia_media'))), 0)::numeric as valor_total
            from public.negocios n
            left join public.canais_origem co
                on co.tenant_id = n.tenant_id and co.id::text = n.dados_extras ->> 'origem_id'
            left join public.pipeline_stages ps on ps.id = n.stage_id
            where n.deleted_at is null
            group by 1, 2, 3, 4, 5, 6
        $view$;
    end if;
end $$;

-- salvar_membro_equipe: troca só a data de referência da meta, mantendo o
-- resto da função exatamente como está (migration 19).
do $$
declare
    v_def text;
begin
    select pg_get_functiondef(p.oid) into v_def
    from pg_proc p where p.proname = 'salvar_membro_equipe' and p.pronamespace = 'public'::regnamespace
    limit 1;
    if v_def is not null and v_def like '%definir_meta_mensal(p_funcionario_id, current_date,%' then
        execute replace(v_def,
            'definir_meta_mensal(p_funcionario_id, current_date,',
            'definir_meta_mensal(p_funcionario_id, (now() at time zone ''America/Sao_Paulo'')::date,');
    end if;
end $$;

revoke all on function public.mes_em_brasilia(timestamptz) from public;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'anon') then
        revoke all on function public.mes_em_brasilia(timestamptz) from anon;
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
        grant execute on function public.mes_em_brasilia(timestamptz) to authenticated;
    end if;
end $$;
