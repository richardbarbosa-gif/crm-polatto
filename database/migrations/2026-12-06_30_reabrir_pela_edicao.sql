-- =====================================================================
-- CRM Polatto — Migration 30: reabrir ou trocar o desfecho pela tela de
-- edição deixa o negócio coerente.
--
-- Achado no teste do Kanban (grupo 8): pelo Kanban tudo certo, porque o
-- card manda data_fechamento e motivo_perda. Pela tela "Editar lead",
-- trocar a etapa NÃO manda esses campos — e no gatilho INSTEAD OF da view
-- clientes o campo não enviado chega com o valor antigo. Resultado:
--
--   Fechado -> Novo Lead   negócio aberto ficava com fechado_em = agora
--                          (o gatilho abaixo via "saiu do ganho" e carimbava)
--   Perdido -> aberto      o motivo da perda antigo continuava no negócio
--   Perdido -> Fechado     venda ganha com motivo de perda
--
-- Regra (no banco, vale para qualquer tela, importação ou integração):
-- quando a ETAPA muda,
--   etapa aberta (nem ganho nem perdido) ... fechado_em nulo, motivo nulo
--   etapa de ganho ......................... motivo nulo
--   etapa de perda ......................... motivo como veio
-- A data de quando fechou segue a regra da migration 19 (o servidor
-- carimba; mesma etapa ou mesmo desfecho mantém a data original).
-- O motivo antigo não se perde: fica no histórico do lead (atividades).
-- Contexto administrativo (SQL Editor, migração de dados) não é afetado.
-- Idempotente.
-- =====================================================================

create or replace function public.fn_negocios_fechamento_servidor()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_desfecho_novo text;
    v_desfecho_antigo text;
    v_etapa_existe boolean;
begin
    if not public.requisicao_api_publica() then
        return new;
    end if;

    -- Troca de etapa: a etapa nova decide se o negócio está aberto e se o
    -- motivo da perda ainda vale (antes, o valor antigo vindo da view passava).
    if tg_op = 'UPDATE' and new.stage_id is distinct from old.stage_id and new.stage_id is not null then
        select true, case when s.ganho then 'ganho' when s.perdido then 'perda' end
          into v_etapa_existe, v_desfecho_novo
        from public.pipeline_stages s where s.id = new.stage_id;

        if v_etapa_existe then
            if v_desfecho_novo is distinct from 'perda' then
                new.motivo_perda := null;
            end if;
            if v_desfecho_novo is null then
                new.fechado_em := null;
                return new;
            end if;
        end if;
    end if;

    if new.fechado_em is null then
        return new;
    end if;

    if tg_op = 'INSERT' or old.fechado_em is null then
        new.fechado_em := now();
        return new;
    end if;

    if new.stage_id is distinct from old.stage_id then
        select case when s.ganho then 'ganho' when s.perdido then 'perda' end into v_desfecho_novo
        from public.pipeline_stages s where s.id = new.stage_id;
        select case when s.ganho then 'ganho' when s.perdido then 'perda' end into v_desfecho_antigo
        from public.pipeline_stages s where s.id = old.stage_id;
        if v_desfecho_novo is distinct from v_desfecho_antigo then
            new.fechado_em := now();
            return new;
        end if;
    end if;

    new.fechado_em := old.fechado_em;
    return new;
end;
$$;

-- Função de gatilho: ninguém chama pela API.
revoke all on function public.fn_negocios_fechamento_servidor() from public;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'anon') then
        revoke all on function public.fn_negocios_fechamento_servidor() from anon;
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
        revoke all on function public.fn_negocios_fechamento_servidor() from authenticated;
    end if;
end $$;
