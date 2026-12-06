-- =====================================================================
-- Suíte 23 — migration 28: busca por telefone, CPF e CNPJ só com números.
-- O front manda só os dígitos quando o termo é numérico; as consultas
-- abaixo são o SQL que o PostgREST gera para ?busca_sem_acento=ilike.*termo*.
-- Para cada fonte: os números acham o registro em QUALQUER formato gravado,
-- a busca antiga (nome, formato gravado) segue achando, e outra empresa não
-- aparece.
-- =====================================================================
\set ON_ERROR_STOP on

do $$
declare
    v_user uuid := gen_random_uuid();
    v_outro uuid := gen_random_uuid();
    v_tenant uuid;
    v_tenant_outro uuid;
    v_org uuid;
    v_org_outro uuid;
    v_pessoa uuid;
    v_lead_formatado uuid;
    v_lead_cru uuid;
    v_orc uuid;
    v_numero text;
    n_org_cnpj integer; n_org_cnpj_mascara integer; n_org_tel integer; n_org_nome integer; n_org_outro integer;
    n_pes_tel integer; n_pes_cpf integer; n_pes_cpf_mascara integer; n_pes_nome integer;
    n_cli integer; n_cli_saude integer; n_cli_antigo integer;
    n_orc integer;
begin
    insert into auth.users (id, email) values (v_user, 'busca.numeros@teste.com'), (v_outro, 'busca.outro@teste.com');
    perform public.login_como(v_outro, 'busca.outro@teste.com');
    v_tenant_outro := public.provisionar_tenant('Outra Empresa Busca', 'outro');
    perform public.login_como(v_outro, 'busca.outro@teste.com', v_tenant_outro);
    insert into public.organizacoes (razao_social, cnpj) values ('Empresa Alheia', '45.723.174/0001-10') returning id into v_org_outro;

    perform public.login_como(v_user, 'busca.numeros@teste.com');
    v_tenant := public.provisionar_tenant('Busca Números', 'outro');
    perform public.login_como(v_user, 'busca.numeros@teste.com', v_tenant);

    -- o mesmo tipo de dado gravado de jeitos diferentes
    insert into public.organizacoes (razao_social, nome_fantasia, cnpj, telefone)
    values ('Órgão Números Ltda', 'Órgão Números', '45.723.174/0001-10', '11987654321') returning id into v_org;
    insert into public.pessoas (nome, telefone, cpf)
    values ('Joana Números', '11 91234-5678', '529.982.247-25') returning id into v_pessoa;
    insert into public.clientes (nome, telefone, status) values ('Lead Formatado', '(21) 97531-8642', 'Novo Lead') returning id into v_lead_formatado;
    insert into public.clientes (nome, telefone, status) values ('Lead Cru', '5521975318642', 'Novo Lead') returning id into v_lead_cru;
    v_orc := public.salvar_orcamento(
        jsonb_build_object('negocio_id', v_lead_formatado, 'titulo', 'Proposta números'),
        jsonb_build_array(jsonb_build_object('descricao', 'Item', 'quantidade', 1, 'valor_unitario', 100)));
    select numero into v_numero from public.orcamentos where id = v_orc;

    -- Organizações: CNPJ só números, com máscara (busca antiga), telefone formatado→números, nome
    select count(*) into n_org_cnpj from public.organizacoes o where public.busca_sem_acento(o) ilike '%45723174%';
    select count(*) into n_org_cnpj_mascara from public.organizacoes o where public.busca_sem_acento(o) ilike '%45.723.174/0001-10%';
    select count(*) into n_org_tel from public.organizacoes o where o.id = v_org and public.busca_sem_acento(o) ilike '%11987654321%';
    select count(*) into n_org_nome from public.organizacoes o where o.id = v_org and public.busca_sem_acento(o) ilike '%' || public.sem_acento('orgao numeros') || '%';
    select count(*) into n_org_outro from public.organizacoes o where o.id = v_org_outro;

    -- Contatos: telefone gravado "11 91234-5678", buscado como "(11) 91234-5678" → dígitos
    select count(*) into n_pes_tel from public.pessoas p where p.id = v_pessoa and public.busca_sem_acento(p) ilike '%11912345678%';
    select count(*) into n_pes_cpf from public.pessoas p where p.id = v_pessoa and public.busca_sem_acento(p) ilike '%52998224725%';
    select count(*) into n_pes_cpf_mascara from public.pessoas p where p.id = v_pessoa and public.busca_sem_acento(p) ilike '%529.982.247-25%';
    select count(*) into n_pes_nome from public.pessoas p where p.id = v_pessoa and public.busca_sem_acento(p) ilike '%joana numeros%';

    -- Kanban/lista: o mesmo número gravado formatado e cru (com 55) — os dois aparecem
    select count(*) into n_cli from public.clientes c
    where c.id in (v_lead_formatado, v_lead_cru) and public.busca_sem_acento(c) ilike '%21975318642%';
    select count(*) into n_cli_saude from public.vw_negocios_saude s
    where s.id in (v_lead_formatado, v_lead_cru) and public.busca_sem_acento(s) ilike '%975318642%';
    select count(*) into n_cli_antigo from public.clientes c
    where c.id = v_lead_formatado and public.busca_sem_acento(c) ilike '%97531-86%';

    -- Orçamentos: número digitado sem o traço
    select count(*) into n_orc from public.vw_orcamentos_lista v
    where v.id = v_orc and public.busca_sem_acento(v) ilike '%' || public.so_numeros(v_numero) || '%';
    perform public.login_admin();

    perform public.assert(n_org_cnpj = 1 and n_org_outro = 0,
        'BN1: CNPJ só com números acha a organização (e a de outra empresa com o mesmo CNPJ não aparece): ' || n_org_cnpj);
    perform public.assert(n_org_cnpj_mascara = 1 and n_org_nome = 1,
        'BN1: a busca antiga segue achando (CNPJ com máscara, nome sem acento)');
    perform public.assert(n_org_tel = 1, 'BN1: telefone da organização entra na busca');
    perform public.assert(n_pes_tel = 1, 'BN2: telefone gravado "11 91234-5678" é achado pelos números 11912345678');
    perform public.assert(n_pes_cpf = 1 and n_pes_cpf_mascara = 1, 'BN2: CPF do contato é achado com e sem máscara');
    perform public.assert(n_pes_nome = 1, 'BN2: nome do contato segue achado sem acento');
    perform public.assert(n_cli = 2 and n_cli_saude = 2,
        'BN3: o mesmo telefone gravado formatado e cru (com 55) aparece nas duas buscas do Kanban: ' || n_cli || '/' || n_cli_saude);
    perform public.assert(n_cli_antigo = 1, 'BN3: trecho no formato gravado ("97531-86") segue achando');
    perform public.assert(n_orc = 1, 'BN4: número do orçamento sem o traço (' || v_numero || ') acha a proposta');
    perform public.assert(public.so_numeros('(11) 9-abc') = '119' and public.so_numeros('sem número') is null
        and public.so_numeros(null) is null, 'BN5: so_numeros devolve só os dígitos, nulo quando não há');
    perform public.assert(not has_function_privilege('anon', 'public.so_numeros(text)', 'execute'),
        'BN5: visitante sem login não chama so_numeros');
end $$;
