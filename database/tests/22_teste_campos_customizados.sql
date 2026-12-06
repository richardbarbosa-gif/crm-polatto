-- =====================================================================
-- Suíte 22 — migration 27: campo customizado com chave única e válida.
-- =====================================================================
\set ON_ERROR_STOP on

do $$
declare
    v_tenant uuid := crm_teste.aut_v('funis_tenant')::uuid;
    v_user uuid := crm_teste.aut_v('funis_gerente')::uuid;
    v_repetida boolean := false;
    v_acento boolean := false;
begin
    perform public.login_como(v_user, 'funis.gerente@teste.com', v_tenant);
    insert into public.custom_fields (entidade, chave, label, tipo, ordem) values ('negocio', 'potencia_kwp', 'Potência (kWp)', 'numero', 1);
    begin
        insert into public.custom_fields (entidade, chave, label, tipo, ordem) values ('negocio', 'potencia_kwp', 'Potência', 'numero', 2);
    exception when unique_violation then v_repetida := true;
    end;
    begin
        insert into public.custom_fields (entidade, chave, label, tipo, ordem) values ('negocio', 'área', 'Área', 'texto', 3);
    exception when check_violation then v_acento := true;
    end;
    insert into public.custom_fields (entidade, chave, label, tipo, ordem) values ('pessoa', 'potencia_kwp', 'Potência (kWp)', 'numero', 1);
    perform public.login_admin();

    perform public.assert(v_repetida, 'C1: segundo campo com a mesma chave na mesma entidade é recusado');
    perform public.assert(v_acento, 'C1: chave com acento/maiúscula é recusada');
    perform public.assert(
        (select count(*) from public.custom_fields where tenant_id = v_tenant and chave = 'potencia_kwp') = 2,
        'C1: a mesma chave em OUTRA entidade é aceita');
end $$;
