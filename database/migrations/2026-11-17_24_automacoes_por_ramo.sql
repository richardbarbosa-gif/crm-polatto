-- =====================================================================
-- CRM Polatto — Migration 24: modelos de automação que fazem sentido
-- para o ramo e para o funil de cada empresa.
--
-- Dois defeitos dos 6 modelos prontos (migration 17):
--
--  1. "Negócio ganho: agendar instalação" (e o aviso "acompanhar a
--     instalação") apareciam para qualquer ramo — mercado, software,
--     consultoria. Agora o texto segue empresas.segmento:
--       energia_solar  agendar a instalação
--       software       agendar a implantação
--       consultoria    agendar a reunião de início do projeto
--       outros         combinar a entrega
--
--  2. "Visita agendada: confirmar no dia seguinte" dependia de uma etapa
--     com "visita" no nome. O funil padrão de empresa nova (Novo Lead →
--     Contato Feito → Proposta Enviada → …) não tem essa etapa: o modelo
--     nascia SEM etapa e não servia para nada. Sem etapa de visita, ele
--     vira "Primeiro contato feito: agendar a próxima conversa", ligado à
--     etapa "Contato Feito". Funil com etapa de visita mantém o de visita.
--
-- Só mexe em modelo intocado: desativado, não personalizado pelo gerente
-- e com o texto original. Regra editada pelo gerente nunca é alterada.
--
-- Redefine provisionar_automacoes_modelo e automacoes_vincular_etapas_modelo
-- (migration 17): se a 17 for reexecutada, rode esta de novo.
-- Idempotente.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Textos do modelo de ganho por ramo
-- ---------------------------------------------------------------------
create or replace function public.automacao_textos_ganho(
    p_segmento text,
    out nome text,
    out tarefa text,
    out aviso text
)
language sql
immutable
set search_path = ''
as $$
    select
        case p_segmento
            when 'energia_solar' then 'Negócio ganho: agendar instalação'
            when 'software' then 'Negócio ganho: agendar a implantação'
            when 'consultoria' then 'Negócio ganho: agendar a reunião de início'
            else 'Negócio ganho: combinar a entrega'
        end,
        case p_segmento
            when 'energia_solar' then 'Agendar instalação'
            when 'software' then 'Agendar a implantação com o cliente'
            when 'consultoria' then 'Agendar a reunião de início do projeto'
            else 'Combinar a entrega e os próximos passos com o cliente'
        end,
        case p_segmento
            when 'energia_solar' then 'Negócio ganho: acompanhar a instalação'
            when 'software' then 'Negócio ganho: acompanhar a implantação'
            when 'consultoria' then 'Negócio ganho: acompanhar o início do projeto'
            else 'Negócio ganho: acompanhar a entrega'
        end;
$$;

comment on function public.automacao_textos_ganho(text) is
    'Nome da regra, título da tarefa e aviso ao gerente do modelo "Negócio ganho" conforme o ramo da empresa.';

-- ---------------------------------------------------------------------
-- 2. Semeadura dos modelos (empresa nova): texto de ganho pelo ramo
-- ---------------------------------------------------------------------
create or replace function public.provisionar_automacoes_modelo(p_tenant_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_contexto jsonb;
    v_ligacao uuid;
    v_tarefa uuid;
    v_followup uuid;
    v_id uuid;
    v_ganho record;
    m record;
begin
    if p_tenant_id is null then
        return;
    end if;
    insert into public.crm_seeds_aplicados (tenant_id, chave)
    values (p_tenant_id, 'automacoes_modelos_v1')
    on conflict do nothing;
    if not found then
        return;
    end if;

    -- Contexto de sistema: o tenant é o informado (nunca o da sessão)
    v_contexto := public.automacao_entrar_contexto_sistema();

    select * into v_ganho
    from public.automacao_textos_ganho((select e.segmento from public.empresas e where e.id = p_tenant_id));

    select id into v_ligacao from public.tipos_atividade
    where tenant_id = p_tenant_id and lower(nome) in ('ligação', 'ligacao') order by ordem limit 1;
    select id into v_tarefa from public.tipos_atividade
    where tenant_id = p_tenant_id and lower(nome) = 'tarefa' order by ordem limit 1;
    select id into v_followup from public.tipos_atividade
    where tenant_id = p_tenant_id and lower(nome) in ('follow-up', 'followup') order by ordem limit 1;

    for m in
        select * from (values
            ('visita_agendada', 'Visita agendada: confirmar no dia seguinte', 'etapa_entrou', null::text, null::integer,
             'Confirmar visita com o cliente', v_ligacao, 1, 'dias', null::text),
            ('proposta_enviada', 'Proposta enviada: ligar em 2 dias', 'etapa_entrou', null, null,
             'Ligar para saber o que achou', v_ligacao, 2, 'dias', null),
            ('ganho', v_ganho.nome, 'negocio_ganho', null, null,
             v_ganho.tarefa, v_tarefa, 1, 'dias', v_ganho.aviso),
            ('perdido', 'Negócio perdido: retomar em 180 dias', 'negocio_perdido', null, null,
             'Retomar contato', v_followup, 180, 'dias', null),
            ('entrou_quente', 'Lead quente: ligar em até 1 hora', 'temperatura_mudou', 'quente', null,
             'Ligar em até 1 hora', v_ligacao, 1, 'horas', null),
            ('proposta_sem_resposta', 'Proposta sem resposta há 3 dias: follow-up', 'proposta_sem_resposta', null, 3,
             'Fazer follow-up da proposta', v_followup, 2, 'horas', null)
        ) as t(chave, nome, gatilho, temperatura, dias, tarefa, tipo_id, prazo, unidade, aviso_gerente)
    loop
        if exists (
            select 1 from public.automacoes a
            where a.tenant_id = p_tenant_id and (a.modelo_chave = m.chave or a.nome = m.nome)
        ) then
            continue;
        end if;
        insert into public.automacoes (tenant_id, nome, ativo, gatilho, gatilho_temperatura, gatilho_dias, modelo_chave, created_by)
        values (p_tenant_id, m.nome, false, m.gatilho, m.temperatura, m.dias, m.chave, null)
        returning id into v_id;
        insert into public.automacoes_acoes (tenant_id, automacao_id, ordem, tipo, titulo, tipo_atividade_id,
                                             prazo_quantidade, prazo_unidade, responsavel_modo)
        values (p_tenant_id, v_id, 1, 'criar_tarefa', m.tarefa, m.tipo_id, m.prazo, m.unidade, 'responsavel_negocio');
        if m.aviso_gerente is not null then
            insert into public.automacoes_acoes (tenant_id, automacao_id, ordem, tipo, titulo)
            values (p_tenant_id, v_id, 2, 'notificar_gerente', m.aviso_gerente);
        end if;
    end loop;

    perform public.automacoes_vincular_etapas_modelo(p_tenant_id);
    perform public.automacao_sair_contexto_sistema(v_contexto);
end;
$$;

comment on function public.provisionar_automacoes_modelo(uuid) is
    'Semeia os 6 modelos de automação (desativados) uma única vez por empresa (crm_seeds_aplicados), com o texto de ganho pelo ramo. Administrativa: sem EXECUTE para a API.';

-- ---------------------------------------------------------------------
-- 3. Ligação dos modelos às etapas (roda também a cada etapa nova)
-- ---------------------------------------------------------------------
create or replace function public.automacoes_vincular_etapas_modelo(p_tenant_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
    v_total integer;
    v_convertidas uuid[];
begin
    -- Funil sem etapa de visita, mas com etapa de contato: o modelo de
    -- visita (intocado) vira o de primeiro contato.
    with alvo as (
        update public.automacoes a
        set modelo_chave = 'contato_feito',
            nome = 'Primeiro contato feito: agendar a próxima conversa'
        where a.tenant_id = p_tenant_id
          and a.modelo_chave = 'visita_agendada'
          and a.nome = 'Visita agendada: confirmar no dia seguinte'
          and a.gatilho = 'etapa_entrou'
          and a.gatilho_etapa_id is null
          and not a.ativo
          and not a.personalizado
          and not exists (
              select 1 from public.pipeline_stages ps
              where ps.tenant_id = a.tenant_id
                and not coalesce(ps.ganho, false) and not coalesce(ps.perdido, false)
                and lower(coalesce(ps.nome, '')) ~ 'visita'
          )
          and exists (
              select 1 from public.pipeline_stages ps
              where ps.tenant_id = a.tenant_id
                and not coalesce(ps.ganho, false) and not coalesce(ps.perdido, false)
                and lower(coalesce(ps.nome, '')) ~ 'contato'
          )
        returning a.id
    )
    select coalesce(array_agg(id), '{}') into v_convertidas from alvo;

    if cardinality(v_convertidas) > 0 then
        update public.automacoes_acoes ac
        set titulo = 'Agendar a próxima conversa'
        where ac.automacao_id = any (v_convertidas)
          and ac.tipo = 'criar_tarefa'
          and ac.titulo = 'Confirmar visita com o cliente';
    end if;

    update public.automacoes a
    set gatilho_etapa_id = (
        select ps.id from public.pipeline_stages ps
        where ps.tenant_id = a.tenant_id
          and not coalesce(ps.ganho, false)
          and not coalesce(ps.perdido, false)
          and lower(coalesce(ps.nome, '')) ~ case a.modelo_chave
              when 'visita_agendada' then 'visita'
              when 'contato_feito' then 'contato'
              when 'proposta_enviada' then 'proposta'
          end
        order by ps.ordem nulls last, ps.id
        limit 1
    )
    where a.tenant_id = p_tenant_id
      and a.modelo_chave in ('visita_agendada', 'contato_feito', 'proposta_enviada')
      and a.gatilho = 'etapa_entrou'
      and a.gatilho_etapa_id is null
      and not a.ativo
      and not a.personalizado
      and exists (
          select 1 from public.pipeline_stages ps
          where ps.tenant_id = a.tenant_id
            and not coalesce(ps.ganho, false)
            and not coalesce(ps.perdido, false)
            and lower(coalesce(ps.nome, '')) ~ case a.modelo_chave
                when 'visita_agendada' then 'visita'
                when 'contato_feito' then 'contato'
                when 'proposta_enviada' then 'proposta'
            end
      );
    get diagnostics v_total = row_count;
    return v_total;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Empresas que já existem: corrige os modelos intocados
-- ---------------------------------------------------------------------
do $$
declare
    r record;
    v_ganho record;
    v_contexto jsonb;
begin
    v_contexto := public.automacao_entrar_contexto_sistema();
    for r in select e.id, e.segmento from public.empresas e loop
        select * into v_ganho from public.automacao_textos_ganho(r.segmento);

        update public.automacoes_acoes ac
        set titulo = case ac.tipo when 'criar_tarefa' then v_ganho.tarefa else v_ganho.aviso end
        from public.automacoes a
        where ac.automacao_id = a.id
          and a.tenant_id = r.id
          and a.modelo_chave = 'ganho'
          and a.nome = 'Negócio ganho: agendar instalação'
          and not a.ativo and not a.personalizado
          and ((ac.tipo = 'criar_tarefa' and ac.titulo = 'Agendar instalação')
               or (ac.tipo = 'notificar_gerente' and ac.titulo = 'Negócio ganho: acompanhar a instalação'));

        update public.automacoes a
        set nome = v_ganho.nome
        where a.tenant_id = r.id
          and a.modelo_chave = 'ganho'
          and a.nome = 'Negócio ganho: agendar instalação'
          and not a.ativo and not a.personalizado;

        perform public.automacoes_vincular_etapas_modelo(r.id);
    end loop;
    perform public.automacao_sair_contexto_sistema(v_contexto);
end $$;

-- ---------------------------------------------------------------------
-- 5. Privilégios: funções internas, fora da API
-- ---------------------------------------------------------------------
revoke all on function public.automacao_textos_ganho(text) from public;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'anon') then
        revoke all on function public.automacao_textos_ganho(text) from anon;
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
        revoke all on function public.automacao_textos_ganho(text) from authenticated;
        revoke all on function public.automacoes_vincular_etapas_modelo(uuid) from authenticated;
        revoke all on function public.provisionar_automacoes_modelo(uuid) from authenticated;
    end if;
end $$;
revoke all on function public.automacoes_vincular_etapas_modelo(uuid) from public;
revoke all on function public.provisionar_automacoes_modelo(uuid) from public;
