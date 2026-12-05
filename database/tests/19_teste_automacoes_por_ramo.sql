-- =====================================================================
-- Suíte 19 — migration 24: modelos de automação pelo ramo e pelo funil.
-- Empresas criadas pelo app (provisionar_tenant), como no cadastro real.
-- =====================================================================
\set ON_ERROR_STOP on

-- ---------------------------------------------------------------------
-- R1 — empresa nova recebe os modelos do seu ramo e do seu funil
-- ---------------------------------------------------------------------
do $$
declare
    v_caso record;
    v_user uuid;
    v_tenant uuid;
    v_ganho record;
    v_tarefa text;
    v_aviso text;
begin
    for v_caso in
        select * from (values
            ('energia_solar', 'Negócio ganho: agendar instalação', 'Agendar instalação', 'Negócio ganho: acompanhar a instalação'),
            ('software', 'Negócio ganho: agendar a implantação', 'Agendar a implantação com o cliente', 'Negócio ganho: acompanhar a implantação'),
            ('consultoria', 'Negócio ganho: agendar a reunião de início', 'Agendar a reunião de início do projeto', 'Negócio ganho: acompanhar o início do projeto'),
            ('outro', 'Negócio ganho: combinar a entrega', 'Combinar a entrega e os próximos passos com o cliente', 'Negócio ganho: acompanhar a entrega')
        ) as t(segmento, nome, tarefa, aviso)
    loop
        v_user := gen_random_uuid();
        insert into auth.users (id, email) values (v_user, 'ramo.' || v_caso.segmento || '@teste.com');
        perform public.login_como(v_user, 'ramo.' || v_caso.segmento || '@teste.com');
        v_tenant := public.provisionar_tenant('Ramo ' || v_caso.segmento, v_caso.segmento);
        perform public.login_admin();

        select * into v_ganho from public.automacoes where tenant_id = v_tenant and modelo_chave = 'ganho';
        select titulo into v_tarefa from public.automacoes_acoes where automacao_id = v_ganho.id and tipo = 'criar_tarefa';
        select titulo into v_aviso from public.automacoes_acoes where automacao_id = v_ganho.id and tipo = 'notificar_gerente';
        perform public.assert(v_ganho.nome = v_caso.nome and v_tarefa = v_caso.tarefa and v_aviso = v_caso.aviso,
            format('R1: ramo %s → "%s" / tarefa "%s" / aviso "%s" (veio: %s / %s / %s)',
                   v_caso.segmento, v_caso.nome, v_caso.tarefa, v_caso.aviso, v_ganho.nome, v_tarefa, v_aviso));

        perform public.assert(
            (select count(*) from public.automacoes where tenant_id = v_tenant and modelo_chave is not null and not ativo) = 6
            and not exists (select 1 from public.automacoes where tenant_id = v_tenant and modelo_chave = 'visita_agendada'),
            'R1: ramo ' || v_caso.segmento || ': 6 modelos desativados, nenhum de visita sem etapa');
        perform public.assert(
            (select a.gatilho_etapa_id from public.automacoes a where a.tenant_id = v_tenant and a.modelo_chave = 'contato_feito')
                = (select id from public.pipeline_stages where tenant_id = v_tenant and nome = 'Contato Feito')
            and (select a.nome from public.automacoes a where a.tenant_id = v_tenant and a.modelo_chave = 'contato_feito')
                = 'Primeiro contato feito: agendar a próxima conversa'
            and (select ac.titulo from public.automacoes a join public.automacoes_acoes ac on ac.automacao_id = a.id
                 where a.tenant_id = v_tenant and a.modelo_chave = 'contato_feito' and ac.tipo = 'criar_tarefa')
                = 'Agendar a próxima conversa',
            'R1: ramo ' || v_caso.segmento || ': "Primeiro contato feito" ligado à etapa "Contato Feito", tarefa "Agendar a próxima conversa"');
        perform public.assert(
            (select a.gatilho_etapa_id from public.automacoes a where a.tenant_id = v_tenant and a.modelo_chave = 'proposta_enviada')
                = (select id from public.pipeline_stages where tenant_id = v_tenant and nome = 'Proposta Enviada'),
            'R1: ramo ' || v_caso.segmento || ': "Proposta enviada" ligado à etapa "Proposta Enviada"');

        perform crm_teste.aut_set('ramo_' || v_caso.segmento, v_tenant::text);
        perform crm_teste.aut_set('ramo_user_' || v_caso.segmento, v_user::text);
    end loop;
end $$;

-- ---------------------------------------------------------------------
-- R2 — empresa antiga: só o modelo intocado é corrigido
-- ---------------------------------------------------------------------
do $$
declare
    v_tenant uuid;
    v_pipeline uuid;
    v_ganho uuid;
    v_visita uuid;
    v_editado uuid;
    v_tenant2 uuid;
begin
    insert into public.empresas (nome, segmento) values ('Ramo Antigo Mercado', 'outro') returning id into v_tenant;
    insert into public.pipelines (tenant_id, nome, ordem) values (v_tenant, 'Vendas', 1) returning id into v_pipeline;
    insert into public.pipeline_stages (tenant_id, pipeline_id, nome, ordem) values
        (v_tenant, v_pipeline, 'Novo Lead', 1), (v_tenant, v_pipeline, 'Contato Feito', 2), (v_tenant, v_pipeline, 'Proposta Enviada', 3);

    -- Estado de antes da migration 24 (modelos da 17, texto solar, visita solta)
    insert into public.automacoes (tenant_id, nome, ativo, gatilho, modelo_chave)
    values (v_tenant, 'Negócio ganho: agendar instalação', false, 'negocio_ganho', 'ganho') returning id into v_ganho;
    insert into public.automacoes_acoes (tenant_id, automacao_id, ordem, tipo, titulo, prazo_quantidade, prazo_unidade, responsavel_modo)
    values (v_tenant, v_ganho, 1, 'criar_tarefa', 'Agendar instalação', 1, 'dias', 'responsavel_negocio');
    insert into public.automacoes_acoes (tenant_id, automacao_id, ordem, tipo, titulo)
    values (v_tenant, v_ganho, 2, 'notificar_gerente', 'Negócio ganho: acompanhar a instalação');

    insert into public.automacoes (tenant_id, nome, ativo, gatilho, modelo_chave)
    values (v_tenant, 'Visita agendada: confirmar no dia seguinte', false, 'etapa_entrou', 'visita_agendada') returning id into v_visita;
    insert into public.automacoes_acoes (tenant_id, automacao_id, ordem, tipo, titulo, prazo_quantidade, prazo_unidade, responsavel_modo)
    values (v_tenant, v_visita, 1, 'criar_tarefa', 'Confirmar visita com o cliente', 1, 'dias', 'responsavel_negocio');

    -- Outra empresa antiga, em que o gerente já editou o modelo: nunca é tocado
    insert into public.empresas (nome, segmento) values ('Ramo Antigo Editado', 'outro') returning id into v_tenant2;
    insert into public.automacoes (tenant_id, nome, ativo, gatilho, modelo_chave, personalizado)
    values (v_tenant2, 'Negócio ganho: agendar instalação', false, 'negocio_ganho', 'ganho', true) returning id into v_editado;
    insert into public.automacoes_acoes (tenant_id, automacao_id, ordem, tipo, titulo, prazo_quantidade, prazo_unidade, responsavel_modo)
    values (v_tenant2, v_editado, 1, 'criar_tarefa', 'Agendar instalação', 1, 'dias', 'responsavel_negocio');

    perform crm_teste.aut_set('antigo', v_tenant::text);
    perform crm_teste.aut_set('antigo_ganho', v_ganho::text);
    perform crm_teste.aut_set('antigo_visita', v_visita::text);
    perform crm_teste.aut_set('antigo_editado', v_editado::text);
end $$;

\ir ../migrations/2026-11-17_24_automacoes_por_ramo.sql

do $$
declare
    v_tenant uuid := crm_teste.aut_v('antigo')::uuid;
    v_ganho uuid := crm_teste.aut_v('antigo_ganho')::uuid;
    v_visita uuid := crm_teste.aut_v('antigo_visita')::uuid;
    v_editado uuid := crm_teste.aut_v('antigo_editado')::uuid;
begin
    perform public.assert(
        (select nome from public.automacoes where id = v_ganho) = 'Negócio ganho: combinar a entrega'
        and (select titulo from public.automacoes_acoes where automacao_id = v_ganho and tipo = 'criar_tarefa')
            = 'Combinar a entrega e os próximos passos com o cliente'
        and (select titulo from public.automacoes_acoes where automacao_id = v_ganho and tipo = 'notificar_gerente')
            = 'Negócio ganho: acompanhar a entrega',
        'R2: empresa antiga de outro ramo: modelo de ganho intocado deixa de falar em instalação');
    perform public.assert(
        (select modelo_chave from public.automacoes where id = v_visita) = 'contato_feito'
        and (select nome from public.automacoes where id = v_visita) = 'Primeiro contato feito: agendar a próxima conversa'
        and (select gatilho_etapa_id from public.automacoes where id = v_visita)
            = (select id from public.pipeline_stages where tenant_id = v_tenant and nome = 'Contato Feito')
        and (select titulo from public.automacoes_acoes where automacao_id = v_visita) = 'Agendar a próxima conversa',
        'R2: empresa antiga: modelo de visita solto vira "Primeiro contato feito", já ligado à etapa');
    perform public.assert(
        (select nome from public.automacoes where id = v_editado) = 'Negócio ganho: agendar instalação'
        and (select titulo from public.automacoes_acoes where automacao_id = v_editado) = 'Agendar instalação',
        'R2: regra personalizada pelo gerente NÃO é alterada');
    perform public.assert(
        (select nome from public.automacoes where tenant_id = crm_teste.aut_v('tx')::uuid and modelo_chave = 'ganho') = 'Negócio ganho: agendar instalação'
        and (select gatilho_etapa_id from public.automacoes where tenant_id = crm_teste.aut_v('tx')::uuid and modelo_chave = 'visita_agendada')
            = crm_teste.aut_v('e_visita')::bigint,
        'R2: empresa solar com etapa de visita mantém os modelos de visita e de instalação');
end $$;

-- ---------------------------------------------------------------------
-- R3 — de ponta a ponta numa empresa "outro": o gerente liga os modelos
-- e o funil dispara as tarefas com o texto do ramo
-- ---------------------------------------------------------------------
do $$
declare
    v_tenant uuid := crm_teste.aut_v('ramo_outro')::uuid;
    v_user uuid := crm_teste.aut_v('ramo_user_outro')::uuid;
    v_email text := 'ramo.outro@teste.com';
    v_nome text;
    v_func uuid;
    v_novo bigint;
    v_contato bigint;
    v_fechado bigint;
    v_lead uuid;
    v_tarefa record;
    v_aviso record;
    v_timeline integer;
    v_log integer;
begin
    select id, nome into v_func, v_nome from public.funcionarios where user_id = v_user and tenant_id = v_tenant;
    select id into v_novo from public.pipeline_stages where tenant_id = v_tenant and nome = 'Novo Lead';
    select id into v_contato from public.pipeline_stages where tenant_id = v_tenant and nome = 'Contato Feito';
    select id into v_fechado from public.pipeline_stages where tenant_id = v_tenant and coalesce(ganho, false) order by ordem limit 1;

    -- O "1 clique" do gerente em Configurações > Automações
    perform public.login_como(v_user, v_email);
    update public.automacoes set ativo = true where modelo_chave in ('contato_feito', 'ganho');
    insert into public.clientes (nome, status, stage_id, responsavel, responsavel_id)
    values ('R3 Cliente Mercado', 'Novo Lead', v_novo, v_nome, v_func) returning id into v_lead;
    update public.clientes set stage_id = v_contato where id = v_lead;
    perform public.login_admin();

    select * into v_tarefa from public.tarefas where cliente_id = v_lead::text and titulo = 'Agendar a próxima conversa';
    perform public.assert(v_tarefa.id is not null and v_tarefa.tenant_id = v_tenant
        and v_tarefa.responsavel = v_nome and v_tarefa.concluido is false
        and v_tarefa.data_vencimento between now() + interval '1 day' - interval '1 minute' and now() + interval '1 day' + interval '1 minute',
        'R3: entrou em "Contato Feito" → tarefa "Agendar a próxima conversa" para o responsável, em 1 dia');

    perform public.login_como(v_user, v_email);
    update public.clientes set stage_id = v_fechado where id = v_lead;
    perform public.login_admin();

    perform public.assert(
        (select count(*) from public.tarefas where cliente_id = v_lead::text and titulo = 'Combinar a entrega e os próximos passos com o cliente' and deleted_at is null) = 1,
        'R3: negócio ganho → tarefa "Combinar a entrega e os próximos passos com o cliente"');
    select * into v_aviso from public.tarefas where cliente_id = v_lead::text and titulo = 'Negócio ganho: acompanhar a entrega';
    perform public.assert(v_aviso.id is not null and v_aviso.data_vencimento <= now(),
        'R3: negócio ganho → aviso ao gerente "acompanhar a entrega", vencendo agora (sino e Meu dia)');
    perform public.assert(
        not exists (select 1 from public.tarefas where cliente_id = v_lead::text and titulo ilike '%instala%'),
        'R3: nenhuma tarefa fala em instalação numa empresa que não é de energia solar');

    select count(*) into v_timeline from public.atividades_lead
    where cliente_id = v_lead::text and coalesce(tipo, activity_type) = 'automacao';
    select count(*) into v_log from public.automacoes_execucoes where negocio_id = v_lead and resultado = 'ok';
    perform public.assert(v_timeline = 3 and v_log = 2,
        format('R3: timeline com as 3 ações e histórico com as 2 execuções ok (veio: %s / %s)', v_timeline, v_log));

    -- Isolamento: nada disso aparece para outra empresa
    perform public.login_como(crm_teste.aut_v('ramo_user_software')::uuid, 'ramo.software@teste.com', v_tenant);
    perform public.assert(
        (select count(*) from public.tarefas where cliente_id = v_lead::text) = 0
        and (select count(*) from public.automacoes_execucoes where negocio_id = v_lead) = 0,
        'R3: gerente de outra empresa não vê as tarefas nem o histórico (nem com header forjado)');
    perform public.login_admin();

    perform public.assert(
        not has_function_privilege('authenticated', 'public.automacao_textos_ganho(text)', 'execute')
        and not has_function_privilege('authenticated', 'public.automacoes_vincular_etapas_modelo(uuid)', 'execute')
        and not exists (select 1 from public.relatorio_privilegios() where objeto like '%automac%'),
        'R4: funções internas fora da API; linter de privilégios sem achados');
end $$;
