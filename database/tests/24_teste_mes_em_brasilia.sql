-- =====================================================================
-- Suíte 24 — migration 29: o mês dos relatórios no horário de Brasília.
-- Empresa criada pelo app, dois vendedores reais. As datas são gravadas
-- direto (como manutenção) para cair exatamente na virada do mês.
-- =====================================================================
\set ON_ERROR_STOP on

do $$
declare
    v_user uuid := gen_random_uuid();
    v_tenant uuid;
    v_funil uuid;
    v_ganho bigint;
    v_aberta bigint;
    v_ana uuid;
    v_bia uuid;
    r jsonb;
    v_mes_virada date;
    v_qtd_ana bigint;
    v_qtd_bia bigint;
    v_valor_ana numeric;
    v_mes_origem date;
    v_def text;
begin
    insert into auth.users (id, email) values (v_user, 'mes.gerente@teste.com');
    perform public.login_como(v_user, 'mes.gerente@teste.com');
    v_tenant := public.provisionar_tenant('Mês Brasília', 'outro');
    perform public.login_como(v_user, 'mes.gerente@teste.com', v_tenant);
    r := crm_teste.equipe_criar('ana.mes@teste.com', 'senhaforte123', 'Ana Mês', 'Vendedora', 'vendedor');
    r := crm_teste.equipe_criar('bia.mes@teste.com', 'senhaforte123', 'Bia Mês', 'Vendedora', 'vendedor');
    perform public.login_admin();

    select id into v_ana from public.funcionarios where tenant_id = v_tenant and nome = 'Ana Mês';
    select id into v_bia from public.funcionarios where tenant_id = v_tenant and nome = 'Bia Mês';
    select id into v_funil from public.pipelines where tenant_id = v_tenant order by ordem limit 1;
    select id into v_ganho from public.pipeline_stages where tenant_id = v_tenant and pipeline_id = v_funil and ganho limit 1;
    select id into v_aberta from public.pipeline_stages where tenant_id = v_tenant and pipeline_id = v_funil and not ganho and not perdido order by ordem limit 1;

    -- 1) Venda da Ana às 22h de 30/11 em Brasília (01/12 01h em UTC)
    insert into public.negocios (tenant_id, titulo, status, stage_id, pipeline_id, responsavel, responsavel_id, valor, fechado_em)
    values (v_tenant, 'Venda da virada', 'Fechado', v_ganho, v_funil, 'Ana Mês', v_ana, 1000, '2026-11-30 22:00:00-03');
    -- 2) Venda com o id da Ana e o NOME da Bia: conta só para a Ana (o id manda)
    insert into public.negocios (tenant_id, titulo, status, stage_id, pipeline_id, responsavel, responsavel_id, valor, fechado_em)
    values (v_tenant, 'Id da Ana, nome da Bia', 'Fechado', v_ganho, v_funil, 'Bia Mês', v_ana, 500, '2026-11-15 12:00:00-03');
    -- 3) Venda antiga, sem id: o nome acha a Bia
    insert into public.negocios (tenant_id, titulo, status, stage_id, pipeline_id, responsavel, valor, fechado_em)
    values (v_tenant, 'Só o nome', 'Fechado', v_ganho, v_funil, 'Bia Mês', 300, '2026-11-10 12:00:00-03');
    -- 4) Lead cadastrado às 23h30 de 30/11 em Brasília (origem)
    insert into public.negocios (tenant_id, titulo, status, stage_id, pipeline_id, responsavel, created_at, dados_extras)
    values (v_tenant, 'Cadastro da virada', 'Novo Lead', v_aberta, v_funil, 'Ana Mês', '2026-11-30 23:30:00-03', '{"origem":"Instagram"}');

    select mes_referencia into v_mes_virada from public.vw_performance_vendedores
    where tenant_id = v_tenant and funcionario_id = v_ana and mes_referencia <> '2026-11-01'
    limit 1;
    select coalesce(sum(vendas_qtd), 0), coalesce(sum(vendas_valor), 0) into v_qtd_ana, v_valor_ana
    from public.vw_performance_vendedores where tenant_id = v_tenant and funcionario_id = v_ana and mes_referencia = '2026-11-01';
    select coalesce(sum(vendas_qtd), 0) into v_qtd_bia
    from public.vw_performance_vendedores where tenant_id = v_tenant and funcionario_id = v_bia;
    select mes_cadastro into v_mes_origem from public.vw_vendas_por_origem
    where tenant_id = v_tenant and origem = 'Instagram';
    select pg_get_functiondef(p.oid) into v_def from pg_proc p
    where p.proname = 'salvar_membro_equipe' and p.pronamespace = 'public'::regnamespace limit 1;

    perform public.assert(public.mes_em_brasilia('2026-12-01 01:00:00+00') = '2026-11-01'
        and public.mes_em_brasilia('2026-12-01 03:00:00+00') = '2026-12-01',
        'MB1: 01/12 01h UTC é novembro em Brasília; 01/12 03h UTC já é dezembro');
    perform public.assert(v_mes_virada is null and v_qtd_ana = 2 and v_valor_ana = 1500,
        'MB2: venda das 22h de 30/11 conta em NOVEMBRO na meta (Ana: 2 vendas, R$ 1500 em nov): '
        || v_qtd_ana || ' / ' || v_valor_ana || ' / outro mês: ' || coalesce(v_mes_virada::text, 'nenhum'));
    perform public.assert(v_qtd_bia = 1,
        'MB3: negócio com o id da Ana e o nome da Bia NÃO conta para a Bia; o antigo só com nome conta: ' || v_qtd_bia);
    perform public.assert(v_mes_origem = '2026-11-01',
        'MB4: lead cadastrado às 23h30 de 30/11 entra em novembro no relatório de origens: ' || coalesce(v_mes_origem::text, '(nada)'));
    perform public.assert(v_def like '%America/Sao_Paulo%' and v_def not like '%p_funcionario_id, current_date,%',
        'MB5: salvar_membro_equipe grava a meta do mês de Brasília');
    perform public.assert(not has_function_privilege('anon', 'public.mes_em_brasilia(timestamptz)', 'execute'),
        'MB6: visitante sem login não chama mes_em_brasilia');
end $$;
