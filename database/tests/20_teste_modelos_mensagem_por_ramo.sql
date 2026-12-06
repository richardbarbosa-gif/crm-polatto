-- =====================================================================
-- Suíte 20 — migration 25: modelos de mensagem pelo ramo da empresa.
-- =====================================================================
\set ON_ERROR_STOP on

-- M1 — empresa nova: textos do ramo (cadastro real, provisionar_tenant)
do $$
declare
    v_caso record;
    v_user uuid;
    v_tenant uuid;
    v_textos text;
begin
    for v_caso in select * from (values ('energia_solar', true), ('software', false), ('outro', false)) as t(segmento, solar)
    loop
        v_user := gen_random_uuid();
        insert into auth.users (id, email) values (v_user, 'msg.' || v_caso.segmento || '@teste.com');
        perform public.login_como(v_user, 'msg.' || v_caso.segmento || '@teste.com');
        v_tenant := public.provisionar_tenant('Msg ' || v_caso.segmento, v_caso.segmento);
        perform public.login_admin();

        select string_agg(coalesce(assunto, '') || ' ' || texto, ' ') into v_textos
        from public.modelos_mensagem where tenant_id = v_tenant;
        perform public.assert(
            (select count(*) from public.modelos_mensagem where tenant_id = v_tenant and padrao) = 3,
            'M1: ramo ' || v_caso.segmento || ': nasce com os 3 modelos prontos');
        perform public.assert(
            (v_textos ilike '%energia solar%') = v_caso.solar and (v_textos ilike '%conta de luz%') = v_caso.solar,
            'M1: ramo ' || v_caso.segmento || (case when v_caso.solar then ': fala de energia solar' else ': NÃO fala de energia solar nem de conta de luz' end));
        perform public.assert(
            v_textos like '%{primeiro_nome}%' and v_textos like '%{proposta_numero}%' and v_textos like '%{valor}%'
            and v_textos like '%{validade}%' and v_textos like '%{vendedor}%' and v_textos like '%{empresa}%',
            'M1: ramo ' || v_caso.segmento || ': usa as mesmas variáveis ({primeiro_nome}, {valor}, …)');
    end loop;
end $$;

-- M2 — empresa antiga de outro ramo: só o modelo intocado é trocado
do $$
declare
    v_tenant uuid;
    v_solar record;
begin
    insert into public.empresas (nome, segmento) values ('Msg Antiga Mercado', 'outro') returning id into v_tenant;
    for v_solar in select * from public.modelos_mensagem_padrao('energia_solar') loop
        insert into public.modelos_mensagem (tenant_id, nome, canal, assunto, texto, ordem, padrao)
        values (v_tenant, v_solar.nome, v_solar.canal, v_solar.assunto,
                case when v_solar.nome = 'Envio da proposta' then v_solar.texto || ' Abraços da loja!' else v_solar.texto end,
                v_solar.ordem, true);
    end loop;
    perform crm_teste.aut_set('msg_antiga', v_tenant::text);
end $$;

\ir ../migrations/2026-11-18_25_modelos_mensagem_por_ramo.sql

do $$
declare
    v_tenant uuid := crm_teste.aut_v('msg_antiga')::uuid;
begin
    perform public.assert(
        (select texto from public.modelos_mensagem where tenant_id = v_tenant and nome = 'Primeiro contato') not ilike '%energia solar%'
        and (select assunto from public.modelos_mensagem where tenant_id = v_tenant and nome = 'Retorno da proposta') = 'Sua proposta - {empresa}',
        'M2: empresa antiga de outro ramo: modelos intocados passam aos textos neutros');
    perform public.assert(
        (select texto from public.modelos_mensagem where tenant_id = v_tenant and nome = 'Envio da proposta') like '%energia solar%Abraços da loja!',
        'M2: modelo editado pela empresa NÃO é alterado');
    perform public.assert(
        not exists (select 1 from public.modelos_mensagem mm join public.empresas e on e.id = mm.tenant_id
                    where e.segmento = 'energia_solar' and mm.padrao and mm.nome = 'Primeiro contato'
                      and mm.texto not ilike '%energia solar%'),
        'M2: empresas de energia solar continuam com os textos de energia solar');
    perform public.assert(
        not has_function_privilege('authenticated', 'public.modelos_mensagem_padrao(text)', 'execute')
        and not has_function_privilege('authenticated', 'public.provisionar_modelos_mensagem(uuid)', 'execute')
        and not exists (select 1 from public.relatorio_privilegios() where objeto like '%modelos_mensagem%'),
        'M3: funções internas fora da API; linter de privilégios sem achados');
end $$;
