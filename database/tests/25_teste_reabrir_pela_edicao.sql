-- =====================================================================
-- Suíte 25 — migration 30: trocar a etapa pela tela de edição.
-- A tela "Editar lead" atualiza a view clientes SEM mandar data_fechamento
-- nem motivo_perda (os UPDATEs abaixo são o que ela gera). O negócio tem
-- de ficar coerente do mesmo jeito que pelo Kanban.
-- =====================================================================
\set ON_ERROR_STOP on

do $$
declare
    v_gerente uuid := gen_random_uuid();
    v_tenant uuid;
    v_vend uuid;
    r jsonb;
    v_funil uuid;
    v_aberta bigint;
    v_ganho bigint;
    v_perda bigint;
    v_lead uuid;
    n record;
    v_fechou timestamptz;
begin
    insert into auth.users (id, email) values (v_gerente, 'reabrir.gerente@teste.com');
    perform public.login_como(v_gerente, 'reabrir.gerente@teste.com');
    v_tenant := public.provisionar_tenant('Reabrir pela Edição', 'outro');
    perform public.login_como(v_gerente, 'reabrir.gerente@teste.com', v_tenant);
    r := crm_teste.equipe_criar('reabrir.vend@teste.com', 'senhaforte123', 'Vend Reabre', 'Vendedor', 'vendedor');
    v_vend := (r ->> 'user_id')::uuid;

    select id into v_funil from public.pipelines where tenant_id = v_tenant order by ordem limit 1;
    select id into v_aberta from public.pipeline_stages where pipeline_id = v_funil and not ganho and not perdido order by ordem limit 1;
    select id into v_ganho from public.pipeline_stages where pipeline_id = v_funil and ganho limit 1;
    select id into v_perda from public.pipeline_stages where pipeline_id = v_funil and perdido limit 1;

    perform public.login_como(v_vend, 'reabrir.vend@teste.com', v_tenant);
    insert into public.clientes (nome, status, stage_id, responsavel)
    values ('Lead reabre', 'Novo Lead', v_aberta, 'Vend Reabre') returning id into v_lead;

    -- RE1: ganhar pela edição (sem data_fechamento) fecha com a hora do servidor
    update public.clientes set stage_id = v_ganho, status = 'Fechado' where id = v_lead;
    select fechado_em, motivo_perda into n from public.negocios where id = v_lead;
    perform public.assert(n.fechado_em > now() - interval '1 minute',
        'RE1: ganhar pela tela de edição carimba a data de fechamento');

    -- RE2: reabrir pela edição (a view repassa a data antiga) deixa o negócio aberto
    update public.clientes set stage_id = v_aberta, status = 'Novo Lead' where id = v_lead;
    select fechado_em into n from public.negocios where id = v_lead;
    perform public.assert(n.fechado_em is null,
        'RE2: reabrir pela edição limpa a data de fechamento (antes: data de agora num negócio aberto)');

    -- RE3: perder com motivo
    update public.clientes set stage_id = v_perda, status = 'Perdido', motivo_perda = 'Preço' where id = v_lead;
    select fechado_em, motivo_perda into n from public.negocios where id = v_lead;
    v_fechou := n.fechado_em;
    perform public.assert(n.fechado_em is not null and n.motivo_perda = 'Preço', 'RE3: perder grava data e motivo');

    -- RE4: editar outro campo de um perdido não mexe em motivo nem data
    update public.clientes set nome = 'Lead reabre (editado)' where id = v_lead;
    select fechado_em, motivo_perda into n from public.negocios where id = v_lead;
    perform public.assert(n.fechado_em = v_fechou and n.motivo_perda = 'Preço',
        'RE4: editar outro campo de um negócio perdido mantém motivo e data');

    -- RE5: perdido -> ganho pela edição: venda ganha sem motivo de perda
    update public.clientes set stage_id = v_ganho, status = 'Fechado' where id = v_lead;
    select fechado_em, motivo_perda into n from public.negocios where id = v_lead;
    perform public.assert(n.motivo_perda is null and n.fechado_em >= v_fechou,
        'RE5: perdido virando ganho pela edição perde o motivo de perda e registra o novo desfecho');

    -- RE6: perdido -> aberto pela edição: sem motivo e sem data
    update public.clientes set stage_id = v_perda, status = 'Perdido', motivo_perda = 'Sem resposta' where id = v_lead;
    update public.clientes set stage_id = v_aberta, status = 'Novo Lead' where id = v_lead;
    select fechado_em, motivo_perda into n from public.negocios where id = v_lead;
    perform public.assert(n.motivo_perda is null and n.fechado_em is null,
        'RE6: reabrir um perdido pela edição limpa o motivo e a data (antes o motivo antigo ficava)');

    perform public.login_admin();
    -- RE7: o motivo antigo não se perde — segue no histórico do lead
    perform public.assert(
        (select count(*) from public.atividades_lead a
         where a.cliente_id = v_lead::text and a.tipo = 'perda' and a.descricao in ('Preço', 'Sem resposta')) = 2,
        'RE7: os motivos de perda anteriores continuam no histórico do lead');

    -- RE8: contexto administrativo não é afetado (correção de dados pelo SQL)
    update public.negocios set stage_id = v_perda, status = 'Perdido', motivo_perda = 'Ajuste', fechado_em = '2026-01-10 12:00+00' where id = v_lead;
    update public.negocios set stage_id = v_aberta, status = 'Novo Lead' where id = v_lead;
    select fechado_em, motivo_perda into n from public.negocios where id = v_lead;
    perform public.assert(n.motivo_perda = 'Ajuste' and n.fechado_em = '2026-01-10 12:00+00',
        'RE8: manutenção pelo SQL Editor não é alterada pela regra');
end $$;
