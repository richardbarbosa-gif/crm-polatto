-- =====================================================================
-- CRM Polatto — Migration 26: funis e etapas consistentes.
--
-- Achados no teste de ponta a ponta das Configurações > Funis:
--   1. Excluir um funil com negócios era aceito: as etapas dele ficavam
--      sem funil, apareciam como PRIMEIRA coluna do Kanban de todos os
--      funis (e viravam a etapa de entrada dos leads importados) e os
--      negócios perdiam o funil.
--   2. Uma etapa podia ser de ganho E de perda ao mesmo tempo.
--   3. A cor aceitava qualquer texto ("azul") e a etapa ficava sem cor.
--   4. Duas etapas com o mesmo nome no mesmo funil (a importação de
--      planilha casa a etapa pelo nome).
--   5. Mudar a ordem das etapas exigia renumerar uma a uma; agora há
--      reordenar_etapas, numa transação.
--
-- Idempotente.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Regras da etapa (dados em produção já cumprem todas)
-- ---------------------------------------------------------------------
alter table public.pipeline_stages drop constraint if exists pipeline_stages_ganho_ou_perdido_ck;
alter table public.pipeline_stages add constraint pipeline_stages_ganho_ou_perdido_ck
    check (not (coalesce(ganho, false) and coalesce(perdido, false)));

alter table public.pipeline_stages drop constraint if exists pipeline_stages_cor_ck;
alter table public.pipeline_stages add constraint pipeline_stages_cor_ck
    check (cor is null or cor ~* '^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$');

comment on constraint pipeline_stages_ganho_ou_perdido_ck on public.pipeline_stages is
    'Uma etapa é de ganho, de perda ou intermediária — nunca as duas finais ao mesmo tempo.';
comment on constraint pipeline_stages_cor_ck on public.pipeline_stages is
    'Cor em hexadecimal (#rgb, #rrggbb ou #rrggbbaa), como a tela grava.';

-- Nome único por funil, ignorando maiúsculas, acentos e espaços nas pontas
-- (mesma chave da tela: "Negociação" e "negociacao " são a mesma etapa).
-- Etapas antigas sem funil (pipeline_id nulo) ficam de fora.
create unique index if not exists pipeline_stages_nome_por_funil_uk
    on public.pipeline_stages (tenant_id, pipeline_id, lower(public.sem_acento(btrim(nome))))
    where pipeline_id is not null;

-- ---------------------------------------------------------------------
-- 2. Excluir funil: nunca deixa etapa órfã nem negócio sem funil
-- ---------------------------------------------------------------------
-- SECURITY DEFINER: a contagem precisa enxergar também os negócios da
-- lixeira, que a RLS pode esconder. Só age sobre o funil que o próprio
-- usuário já tem permissão de excluir (old.id / old.tenant_id).
create or replace function public.fn_pipelines_guarda_exclusao()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_negocios integer;
begin
    -- Manutenção feita direto no banco (sem usuário logado) não passa pela regra.
    if auth.uid() is null then
        return old;
    end if;

    if not exists (
        select 1 from public.pipelines p
        where p.tenant_id = old.tenant_id and p.id <> old.id
    ) then
        raise exception 'A empresa precisa de pelo menos um funil. Crie outro funil antes de excluir este.'
            using errcode = 'P0001';
    end if;

    -- Conta também os da lixeira: restaurados, voltariam sem funil e sem etapa.
    select count(*) into v_negocios
    from public.negocios n
    where n.tenant_id = old.tenant_id
      and (n.pipeline_id = old.id
           or n.stage_id in (select s.id from public.pipeline_stages s
                             where s.tenant_id = old.tenant_id and s.pipeline_id = old.id));
    if v_negocios > 0 then
        raise exception 'Este funil ainda tem % (contando os da lixeira). Mova-os para outro funil antes de excluir.',
            case when v_negocios = 1 then '1 negócio' else v_negocios || ' negócios' end
            using errcode = 'P0001';
    end if;

    -- Sem negócios: as etapas do funil vão junto (antes ficavam órfãs e
    -- apareciam em todos os outros funis).
    delete from public.pipeline_stages s
    where s.tenant_id = old.tenant_id and s.pipeline_id = old.id;

    return old;
end;
$$;

comment on function public.fn_pipelines_guarda_exclusao() is
    'Antes de excluir um funil: recusa se for o único da empresa ou se tiver negócios (inclusive na lixeira); sem negócios, apaga as etapas dele junto.';

-- "zz_": gatilhos BEFORE rodam em ordem alfabética — a checagem de papel
-- (somente_gerente) vem primeiro; vendedor recebe "somente o gerente", não
-- a contagem de negócios.
drop trigger if exists guarda_exclusao on public.pipelines;
drop trigger if exists zz_guarda_exclusao on public.pipelines;
create trigger zz_guarda_exclusao
    before delete on public.pipelines
    for each row execute function public.fn_pipelines_guarda_exclusao();

-- ---------------------------------------------------------------------
-- 3. Reordenar as etapas de um funil numa transação
-- ---------------------------------------------------------------------
create or replace function public.reordenar_etapas(p_pipeline_id uuid, p_ids bigint[])
returns void
language plpgsql
set search_path = public
as $$
declare
    v_tenant uuid := public.current_tenant_id();
    v_total integer;
begin
    if v_tenant is null or not public.eh_admin_do_tenant() then
        raise exception 'Somente o gerente pode reordenar as etapas.' using errcode = '42501';
    end if;

    -- Trava as etapas do funil: duas reordenações ao mesmo tempo não se misturam.
    perform 1 from public.pipeline_stages s
    where s.tenant_id = v_tenant and s.pipeline_id = p_pipeline_id
    for update;
    get diagnostics v_total = row_count;

    -- A lista precisa ser exatamente as etapas do funil, cada uma uma vez.
    if v_total = 0
       or coalesce(cardinality(p_ids), 0) <> v_total
       or (select count(distinct x) from unnest(p_ids) x) <> v_total
       or exists (
            select 1 from unnest(p_ids) x
            where not exists (select 1 from public.pipeline_stages s
                              where s.id = x and s.tenant_id = v_tenant and s.pipeline_id = p_pipeline_id)
       ) then
        raise exception 'A lista de etapas não confere com o funil. Recarregue a página e tente de novo.'
            using errcode = 'P0001';
    end if;

    update public.pipeline_stages s
    set ordem = x.posicao
    from unnest(p_ids) with ordinality as x(id, posicao)
    where s.id = x.id and s.tenant_id = v_tenant
      and s.ordem is distinct from x.posicao::integer;
end;
$$;

comment on function public.reordenar_etapas(uuid, bigint[]) is
    'Gerente define a ordem das etapas de um funil (lista completa de ids, na ordem desejada), numa transação.';

revoke all on function public.reordenar_etapas(uuid, bigint[]) from public;
revoke all on function public.fn_pipelines_guarda_exclusao() from public;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'anon') then
        revoke all on function public.reordenar_etapas(uuid, bigint[]) from anon;
        revoke all on function public.fn_pipelines_guarda_exclusao() from anon;
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
        grant execute on function public.reordenar_etapas(uuid, bigint[]) to authenticated;
        revoke all on function public.fn_pipelines_guarda_exclusao() from authenticated;
    end if;
end $$;
