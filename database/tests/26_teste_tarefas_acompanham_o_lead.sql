-- =====================================================================
-- Suíte 26 — migration 31: as atividades pendentes acompanham o lead na
-- Lixeira (excluir, restaurar, apagar de vez), sem abrir a guarda de
-- exclusão para fora da cascata.
-- =====================================================================
\set ON_ERROR_STOP on

do $$
declare
    v_gerente uuid := gen_random_uuid();
    v_tenant uuid;
    r jsonb;
    v_ana uuid;
    v_aberta bigint;
    v_lead uuid;
    t_pendente bigint;     -- da Ana, pendente
    t_do_gerente bigint;   -- criada pelo gerente para outra pessoa, pendente
    t_concluida bigint;    -- da Ana, concluída (histórico)
    t_avulsa bigint;       -- da Ana, excluída antes, à parte
    v_lead_excluido timestamptz;
    v_avulsa_excluida timestamptz;
    v_bloqueou boolean := false;
    n_restauradas integer;
    v_restaurou boolean;
    q record;
begin
    insert into auth.users (id, email) values (v_gerente, 'lixeira.gerente@teste.com');
    perform public.login_como(v_gerente, 'lixeira.gerente@teste.com');
    v_tenant := public.provisionar_tenant('Lixeira em Cascata', 'outro');
    perform public.login_como(v_gerente, 'lixeira.gerente@teste.com', v_tenant);
    r := crm_teste.equipe_criar('ana.lixeira@teste.com', 'senhaforte123', 'Ana Lixeira', 'Vendedora', 'vendedor');
    v_ana := (r ->> 'user_id')::uuid;
    select id into v_aberta from public.pipeline_stages
    where tenant_id = v_tenant and not ganho and not perdido order by ordem limit 1;

    -- A Ana cadastra o lead e as atividades dela
    perform public.login_como(v_ana, 'ana.lixeira@teste.com', v_tenant);
    insert into public.clientes (nome, status, stage_id, responsavel)
    values ('Lead da cascata', 'Novo Lead', v_aberta, 'Ana Lixeira') returning id into v_lead;
    insert into public.tarefas (titulo, tipo, cliente_id, responsavel, data_vencimento)
    values ('Ligar', 'ligacao', v_lead::text, 'Ana Lixeira', now() - interval '1 day') returning id into t_pendente;
    insert into public.tarefas (titulo, tipo, cliente_id, responsavel, data_vencimento, concluido)
    values ('Primeiro contato', 'ligacao', v_lead::text, 'Ana Lixeira', now() - interval '3 day', true) returning id into t_concluida;
    insert into public.tarefas (titulo, tipo, cliente_id, responsavel, data_vencimento)
    values ('Visita cancelada', 'visita', v_lead::text, 'Ana Lixeira', now() + interval '2 day') returning id into t_avulsa;
    update public.tarefas set deleted_at = now() where id = t_avulsa;

    -- O gerente agenda algo no lead para outra pessoa
    perform public.login_como(v_gerente, 'lixeira.gerente@teste.com', v_tenant);
    insert into public.tarefas (titulo, tipo, cliente_id, responsavel, data_vencimento)
    values ('Aprovar desconto', 'tarefa', v_lead::text, 'Outra Pessoa', now()) returning id into t_do_gerente;
    perform public.login_admin();
    -- a avulsa foi excluída "antes" (hora diferente da do lead)
    update public.tarefas set deleted_at = now() - interval '1 hour' where id = t_avulsa;
    select deleted_at into v_avulsa_excluida from public.tarefas where id = t_avulsa;

    -- TL1: a Ana exclui o próprio lead, mesmo com atividade de outra pessoa nele
    perform public.login_como(v_ana, 'ana.lixeira@teste.com', v_tenant);
    delete from public.clientes where id = v_lead;
    perform public.login_admin();
    select deleted_at into v_lead_excluido from public.negocios where id = v_lead;
    perform public.assert(v_lead_excluido is not null,
        'TL1: vendedora exclui o próprio lead mesmo com atividade de outra pessoa nele (a cascata não barra)');

    -- TL2: pendentes foram junto, com a hora do lead; concluída e avulsa ficaram como estavam
    select
        (select deleted_at from public.tarefas where id = t_pendente) as pendente,
        (select deleted_at from public.tarefas where id = t_do_gerente) as do_gerente,
        (select deleted_at from public.tarefas where id = t_concluida) as concluida,
        (select deleted_at from public.tarefas where id = t_avulsa) as avulsa
    into q;
    perform public.assert(q.pendente = v_lead_excluido and q.do_gerente = v_lead_excluido,
        'TL2: as atividades pendentes vão para a Lixeira junto com o lead (mesma hora)');
    perform public.assert(q.concluida is null, 'TL2: atividade concluída fica (é histórico)');
    perform public.assert(q.avulsa = v_avulsa_excluida, 'TL2: atividade já excluída antes mantém a própria hora');

    -- TL3: fora da cascata, a guarda segue valendo (e o sinal não vazou na transação)
    perform public.login_como(v_ana, 'ana.lixeira@teste.com', v_tenant);
    begin
        perform public.restaurar_registro('tarefas', t_do_gerente::text);
    exception when insufficient_privilege then
        v_bloqueou := true;
    end;
    perform public.assert(v_bloqueou,
        'TL3: a vendedora não restaura sozinha a atividade de outra pessoa (a guarda só abre dentro da cascata)');

    -- TL4: restaurar o lead traz de volta só o que foi junto
    v_restaurou := public.restaurar_registro('negocios', v_lead::text);
    perform public.login_admin();
    select count(*) into n_restauradas from public.tarefas
    where id in (t_pendente, t_do_gerente) and deleted_at is null;
    perform public.assert(v_restaurou and n_restauradas = 2,
        'TL4: restaurar o lead traz de volta as atividades que foram junto: ' || n_restauradas);
    perform public.assert((select deleted_at from public.tarefas where id = t_avulsa) = v_avulsa_excluida,
        'TL4: a atividade excluída à parte continua na Lixeira');

    -- TL5: gerente exclui e apaga de vez: some o que foi junto, fica o resto
    perform public.login_como(v_gerente, 'lixeira.gerente@teste.com', v_tenant);
    delete from public.clientes where id = v_lead;
    delete from public.negocios where id = v_lead;
    perform public.login_admin();
    perform public.assert(
        not exists (select 1 from public.tarefas where id in (t_pendente, t_do_gerente))
        and exists (select 1 from public.tarefas where id = t_avulsa)
        and exists (select 1 from public.tarefas where id = t_concluida),
        'TL5: apagar o lead de vez apaga as atividades que foram com ele; as outras ficam');

    perform public.assert(not has_function_privilege('authenticated', 'public.fn_tarefas_acompanham_negocio()', 'execute'),
        'TL6: a função da cascata não é chamável pela API');
end $$;
