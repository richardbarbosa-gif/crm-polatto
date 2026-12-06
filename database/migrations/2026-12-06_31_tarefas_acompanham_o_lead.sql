-- =====================================================================
-- CRM Polatto — Migration 31: as atividades pendentes acompanham o lead
-- na Lixeira.
--
-- Achado no teste do Meu dia (grupo 8): o lead ia para a Lixeira e as
-- atividades pendentes dele continuavam ativas — "Atrasada" no Meu dia, na
-- Agenda e nos relatórios, com "Abrir lead" levando a um lead excluído.
--
-- Regra:
--   lead para a Lixeira ...... atividades PENDENTES vão junto, com a mesma
--                              hora de exclusão (concluídas ficam: histórico)
--   lead restaurado .......... voltam só as que foram junto (mesma hora);
--                              uma atividade excluída antes, à parte, fica
--   lead apagado de vez ...... as que foram junto também são apagadas
--
-- Quem exclui o próprio lead pode ter atividades de outra pessoa nele
-- (criadas por automação para o gerente, por exemplo). A guarda de
-- exclusão (migration 12) barraria essas e, com elas, a exclusão do lead.
-- Por isso a guarda aceita a troca de deleted_at de uma atividade quando
-- vem desta cascata — sinal local à transação, ligado e desligado aqui.
-- O sinal não é alcançável pela API (set_config não é exposto).
--
-- Dados: atividades pendentes de leads que JÁ estão na Lixeira vão para a
-- Lixeira com a hora do lead (assim restaurar o lead também as traz).
-- Idempotente.
-- =====================================================================

-- 1) Guarda de exclusão: igual à da migration 12, mais a exceção da cascata.
create or replace function public.fn_guarda_exclusao()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_old jsonb;
    v_new jsonb;
    v_gerente boolean;
    v_dono boolean;
begin
    if not public.requisicao_api_publica() then
        if tg_op = 'DELETE' then
            return old;
        end if;
        return new;
    end if;

    v_gerente := public.eh_admin_do_tenant();

    if tg_op = 'DELETE' then
        if v_gerente then
            return old;
        end if;
        raise exception 'Somente o gerente pode excluir definitivamente. Use Excluir (o registro vai para a lixeira).'
            using errcode = '42501';
    end if;

    v_old := to_jsonb(old);
    v_new := to_jsonb(new);

    if v_new -> 'created_by' is distinct from v_old -> 'created_by' then
        raise exception 'O autor do registro não pode ser alterado.' using errcode = '42501';
    end if;

    if v_new -> 'deleted_at' is distinct from v_old -> 'deleted_at' then
        if not v_gerente
           and not public.registro_eh_do_usuario(v_old)
           -- atividade indo para a Lixeira (ou voltando) junto com o lead
           and not (tg_table_name = 'tarefas'
                    and coalesce(current_setting('crm.lixeira_em_cascata', true), '') = 'on') then
            raise exception 'Você só pode excluir ou restaurar registros seus. Peça ao gerente.'
                using errcode = '42501';
        end if;
        -- quem excluiu (limpo ao restaurar)
        new.deleted_by := case when new.deleted_at is null then null else auth.uid() end;
    end if;

    if (v_new -> 'responsavel_id' is distinct from v_old -> 'responsavel_id'
        or v_new -> 'responsavel' is distinct from v_old -> 'responsavel')
       and not v_gerente
       and not public.registro_eh_do_usuario(v_old) then
        raise exception 'Só o gerente ou o responsável atual podem reatribuir este registro.'
            using errcode = '42501';
    end if;

    return new;
end;
$$;

-- 2) Cascata: o lead leva e traz as atividades pendentes.
create or replace function public.fn_tarefas_acompanham_negocio()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if tg_op = 'DELETE' then
        -- Apagado de vez (só gerente): some também o que foi junto para a Lixeira.
        if old.deleted_at is not null then
            delete from public.tarefas t
            where t.tenant_id = old.tenant_id
              and t.cliente_id::text = old.id::text
              and t.deleted_at = old.deleted_at;
        end if;
        return old;
    end if;

    if new.deleted_at is not distinct from old.deleted_at then
        return new;
    end if;

    perform set_config('crm.lixeira_em_cascata', 'on', true);

    if old.deleted_at is null and new.deleted_at is not null then
        update public.tarefas t
           set deleted_at = new.deleted_at
         where t.tenant_id = new.tenant_id
           and t.cliente_id::text = new.id::text
           and t.deleted_at is null
           and not coalesce(t.concluido, false);
    elsif old.deleted_at is not null and new.deleted_at is null then
        update public.tarefas t
           set deleted_at = null
         where t.tenant_id = new.tenant_id
           and t.cliente_id::text = new.id::text
           and t.deleted_at = old.deleted_at;
    end if;

    perform set_config('crm.lixeira_em_cascata', 'off', true);
    return new;
end;
$$;

drop trigger if exists zz_tarefas_acompanham_negocio on public.negocios;
create trigger zz_tarefas_acompanham_negocio
    after update of deleted_at or delete on public.negocios
    for each row execute function public.fn_tarefas_acompanham_negocio();

-- Funções de gatilho: ninguém chama pela API.
do $$
declare
    f text;
begin
    foreach f in array array['public.fn_guarda_exclusao()', 'public.fn_tarefas_acompanham_negocio()'] loop
        execute format('revoke all on function %s from public', f);
        if exists (select 1 from pg_roles where rolname = 'anon') then
            execute format('revoke all on function %s from anon', f);
        end if;
        if exists (select 1 from pg_roles where rolname = 'authenticated') then
            execute format('revoke all on function %s from authenticated', f);
        end if;
    end loop;
end $$;

-- 3) Dados: pendentes de leads que já estão na Lixeira vão junto.
update public.tarefas t
   set deleted_at = n.deleted_at
  from public.negocios n
 where n.deleted_at is not null
   and t.tenant_id = n.tenant_id
   and t.cliente_id::text = n.id::text
   and t.deleted_at is null
   and not coalesce(t.concluido, false);
