-- =====================================================================
-- Suíte 21 — migration 26: funis e etapas consistentes.
-- Empresa criada pelo app (provisionar_tenant), gerente e vendedor reais.
-- Para cada regra: o uso errado é recusado E o uso legítimo segue.
-- =====================================================================
\set ON_ERROR_STOP on

-- Cenário: gerente com empresa nova + um vendedor
do $$
declare
    v_user uuid := gen_random_uuid();
    v_tenant uuid;
    r jsonb;
begin
    insert into auth.users (id, email) values (v_user, 'funis.gerente@teste.com');
    perform public.login_como(v_user, 'funis.gerente@teste.com');
    v_tenant := public.provisionar_tenant('Funis Teste', 'outro');
    perform public.login_como(v_user, 'funis.gerente@teste.com', v_tenant);
    r := crm_teste.equipe_criar('funis.vendedor@teste.com', 'senhaforte123', 'Vendedor Funis', 'Vendedor', 'vendedor');
    perform public.login_admin();
    perform public.assert((r ->> 'success')::boolean, 'F0: cenário — empresa nova e vendedor criados');
    perform crm_teste.aut_set('funis_tenant', v_tenant::text);
    perform crm_teste.aut_set('funis_gerente', v_user::text);
    perform crm_teste.aut_set('funis_vendedor', r ->> 'user_id');
end $$;

-- ---------------------------------------------------------------------
-- F1 — regras da etapa: ganho XOR perda, cor hexadecimal, nome único
-- ---------------------------------------------------------------------
do $$
declare
    v_tenant uuid := crm_teste.aut_v('funis_tenant')::uuid;
    v_user uuid := crm_teste.aut_v('funis_gerente')::uuid;
    v_funil uuid;
    v_funil2 uuid;
    v_etapa bigint;
    v_ganho_e_perda boolean := false;
    v_cor_texto boolean := false;
    v_nome_repetido boolean := false;
    v_acento_repetido boolean := false;
begin
    select id into v_funil from public.pipelines where tenant_id = v_tenant order by ordem limit 1;
    select id into v_etapa from public.pipeline_stages
    where tenant_id = v_tenant and pipeline_id = v_funil and not ganho and not perdido order by ordem limit 1;

    perform public.login_como(v_user, 'funis.gerente@teste.com', v_tenant);
    begin
        update public.pipeline_stages set ganho = true, perdido = true where id = v_etapa;
    exception when check_violation then v_ganho_e_perda := true;
    end;
    begin
        update public.pipeline_stages set cor = 'azul' where id = v_etapa;
    exception when check_violation then v_cor_texto := true;
    end;
    update public.pipeline_stages set cor = '#14b8a6' where id = v_etapa;
    update public.pipeline_stages set ganho = true where id = v_etapa;
    update public.pipeline_stages set ganho = false where id = v_etapa;

    begin
        insert into public.pipeline_stages (pipeline_id, nome, ordem) values (v_funil, '  novo lead ', 99);
    exception when unique_violation then v_nome_repetido := true;
    end;
    begin
        insert into public.pipeline_stages (pipeline_id, nome, ordem) values (v_funil, 'Em Negociacao', 99);
    exception when unique_violation then v_acento_repetido := true;
    end;
    insert into public.pipelines (nome, ordem) values ('Pós-venda', 2) returning id into v_funil2;
    insert into public.pipeline_stages (pipeline_id, nome, ordem) values (v_funil2, 'Novo Lead', 1);
    perform public.login_admin();

    perform public.assert(v_ganho_e_perda, 'F1: etapa de ganho E de perda ao mesmo tempo é recusada');
    perform public.assert(v_cor_texto, 'F1: cor "azul" (fora do formato hexadecimal) é recusada');
    perform public.assert((select cor from public.pipeline_stages where id = v_etapa) = '#14b8a6'
        and not (select ganho from public.pipeline_stages where id = v_etapa),
        'F1: uso legítimo segue — cor #14b8a6 gravada, etapa marcada e desmarcada como ganho');
    perform public.assert(v_nome_repetido, 'F1: nome repetido no mesmo funil (maiúsculas/espaços diferentes) é recusado');
    perform public.assert(v_acento_repetido, 'F1: "Em Negociacao" repete "Em Negociação" (acento) e é recusado');
    perform public.assert(
        (select count(*) from public.pipeline_stages where tenant_id = v_tenant and nome = 'Novo Lead') = 2,
        'F1: o mesmo nome em OUTRO funil é aceito');
    perform crm_teste.aut_set('funis_funil', v_funil::text);
    perform crm_teste.aut_set('funis_funil2', v_funil2::text);
end $$;

-- ---------------------------------------------------------------------
-- F2 — reordenar_etapas: transação, lista exata, só gerente
-- ---------------------------------------------------------------------
do $$
declare
    v_tenant uuid := crm_teste.aut_v('funis_tenant')::uuid;
    v_user uuid := crm_teste.aut_v('funis_gerente')::uuid;
    v_vend uuid := crm_teste.aut_v('funis_vendedor')::uuid;
    v_funil uuid := crm_teste.aut_v('funis_funil')::uuid;
    v_ids bigint[];
    v_invertida bigint[];
    v_alheia bigint;
    v_incompleta boolean := false;
    v_repetida boolean := false;
    v_de_outro_tenant boolean := false;
    v_vendedor boolean := false;
    v_resultado bigint[];
begin
    select array_agg(id order by ordem) into v_ids from public.pipeline_stages where pipeline_id = v_funil;
    select array_agg(x order by o desc) into v_invertida from unnest(v_ids) with ordinality as t(x, o);
    select id into v_alheia from public.pipeline_stages where tenant_id <> v_tenant limit 1;

    perform public.login_como(v_user, 'funis.gerente@teste.com', v_tenant);
    begin perform public.reordenar_etapas(v_funil, v_ids[1:cardinality(v_ids) - 1]);
    exception when raise_exception then v_incompleta := true; end;
    begin perform public.reordenar_etapas(v_funil, v_ids[1:cardinality(v_ids) - 1] || v_ids[1]);
    exception when raise_exception then v_repetida := true; end;
    begin perform public.reordenar_etapas(v_funil, v_ids[1:cardinality(v_ids) - 1] || v_alheia);
    exception when raise_exception then v_de_outro_tenant := true; end;
    perform public.reordenar_etapas(v_funil, v_invertida);
    perform public.login_admin();

    perform public.login_como(v_vend, 'funis.vendedor@teste.com', v_tenant);
    begin perform public.reordenar_etapas(v_funil, v_ids);
    exception when insufficient_privilege then v_vendedor := true; end;
    perform public.login_admin();

    select array_agg(id order by ordem) into v_resultado from public.pipeline_stages where pipeline_id = v_funil;
    perform public.assert(v_incompleta and v_repetida and v_de_outro_tenant,
        'F2: lista incompleta, com etapa repetida ou com etapa de outra empresa é recusada');
    perform public.assert(v_vendedor, 'F2: vendedor NÃO reordena as etapas');
    perform public.assert(v_resultado = v_invertida
        and (select array_agg(ordem order by ordem) from public.pipeline_stages where pipeline_id = v_funil)
            = (select array_agg(g) from generate_series(1, cardinality(v_ids)) g),
        'F2: gerente reordena — a ordem nova vale e fica 1..N, sem empate');
    perform public.assert(not has_function_privilege('anon', 'public.reordenar_etapas(uuid, bigint[])', 'execute'),
        'F2: visitante sem login não chama reordenar_etapas');
end $$;

-- ---------------------------------------------------------------------
-- F3 — excluir funil: nunca deixa etapa órfã nem negócio sem funil
-- ---------------------------------------------------------------------
do $$
declare
    v_tenant uuid := crm_teste.aut_v('funis_tenant')::uuid;
    v_user uuid := crm_teste.aut_v('funis_gerente')::uuid;
    v_vend uuid := crm_teste.aut_v('funis_vendedor')::uuid;
    v_funil uuid := crm_teste.aut_v('funis_funil')::uuid;
    v_funil2 uuid := crm_teste.aut_v('funis_funil2')::uuid;
    v_etapa2 bigint;
    v_destino bigint;
    v_negocio uuid;
    v_msg_negocio text;
    v_msg_lixeira text;
    v_msg_unico text;
    v_vendedor boolean := false;
begin
    select id into v_etapa2 from public.pipeline_stages where pipeline_id = v_funil2;
    select id into v_destino from public.pipeline_stages where pipeline_id = v_funil and not ganho and not perdido order by ordem limit 1;

    perform public.login_como(v_user, 'funis.gerente@teste.com', v_tenant);
    insert into public.clientes (nome, status, stage_id, pipeline_id, responsavel)
    values ('Negócio do pós-venda', 'Novo Lead', v_etapa2, v_funil2, 'Gerente') returning id into v_negocio;

    begin delete from public.pipelines where id = v_funil2;
    exception when raise_exception then v_msg_negocio := sqlerrm; end;

    update public.negocios set deleted_at = now() where id = v_negocio;   -- lixeira
    begin delete from public.pipelines where id = v_funil2;
    exception when raise_exception then v_msg_lixeira := sqlerrm; end;
    perform public.login_admin();

    perform public.login_como(v_vend, 'funis.vendedor@teste.com', v_tenant);
    begin delete from public.pipelines where id = v_funil2;
    exception when insufficient_privilege then v_vendedor := true; end;
    perform public.login_admin();

    -- uso legítimo: move o negócio para o outro funil e exclui
    perform public.login_como(v_user, 'funis.gerente@teste.com', v_tenant);
    perform public.restaurar_registro('negocios', v_negocio::text);   -- como a Lixeira faz
    update public.negocios set stage_id = v_destino, pipeline_id = v_funil where id = v_negocio;
    delete from public.pipelines where id = v_funil2;
    begin delete from public.pipelines where id = v_funil;
    exception when raise_exception then v_msg_unico := sqlerrm; end;
    perform public.login_admin();

    perform public.assert(v_msg_negocio = 'Este funil ainda tem 1 negócio (contando os da lixeira). Mova-os para outro funil antes de excluir.',
        'F3: funil com negócio NÃO é excluído (mensagem clara): ' || coalesce(v_msg_negocio, '(aceitou)'));
    perform public.assert(v_msg_lixeira is not null,
        'F3: negócio na lixeira também segura o funil (restaurado, voltaria sem funil)');
    perform public.assert(v_vendedor, 'F3: vendedor NÃO exclui funil');
    perform public.assert(not exists (select 1 from public.pipelines where id = v_funil2)
        and not exists (select 1 from public.pipeline_stages where tenant_id = v_tenant and pipeline_id is null)
        and not exists (select 1 from public.pipeline_stages where id = v_etapa2),
        'F3: funil sem negócios é excluído JUNTO com as etapas — nenhuma etapa órfã');
    perform public.assert((select stage_id from public.negocios where id = v_negocio) = v_destino,
        'F3: o negócio movido continua no funil e na etapa de destino');
    perform public.assert(v_msg_unico like 'A empresa precisa de pelo menos um funil%'
        and exists (select 1 from public.pipelines where id = v_funil),
        'F3: o único funil da empresa NÃO é excluído');
end $$;
