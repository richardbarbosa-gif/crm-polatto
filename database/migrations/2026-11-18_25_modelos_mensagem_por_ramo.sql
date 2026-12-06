-- =====================================================================
-- CRM Polatto — Migration 25: modelos de mensagem pelo ramo da empresa.
--
-- Os 3 modelos prontos (migration 15) falavam de energia solar para
-- qualquer ramo: um mercado abria o WhatsApp com "Recebemos seu interesse
-- em energia solar… me envie uma foto da sua última conta de luz".
-- Agora:
--   energia_solar  mantém os textos de energia solar
--   demais ramos   textos neutros, com as mesmas variáveis
--
-- Empresas existentes: só modelo intocado (texto original de energia solar,
-- marcado como padrão) é trocado. Modelo editado pela empresa nunca muda.
--
-- Redefine provisionar_modelos_mensagem (migration 15): se a 15 for
-- reexecutada, rode esta de novo. Idempotente.
-- =====================================================================

create or replace function public.modelos_mensagem_padrao(p_segmento text)
returns table (nome text, canal text, assunto text, texto text, ordem integer)
language sql
immutable
set search_path = ''
as $$
    select m.nome, m.canal, m.assunto, m.texto, m.ordem
    from (values
        -- energia solar (textos originais da migration 15)
        ('energia_solar', 'Primeiro contato', 'whatsapp', null::text,
         'Olá, {primeiro_nome}! Aqui é {vendedor}, da {empresa}. Recebemos seu interesse em energia solar '
         || 'e quero montar um projeto sob medida para você. Pode me enviar uma foto da sua última conta de luz? '
         || 'Com ela eu calculo a sua economia e o tamanho ideal do sistema.', 1),
        ('energia_solar', 'Envio da proposta', 'whatsapp', null::text,
         'Olá, {primeiro_nome}! Segue a proposta {proposta_numero} do seu sistema de energia solar, '
         || 'no valor de {valor}, válida até {validade}. Posso te ligar para mostrar a economia mês a mês '
         || 'e as opções de financiamento?', 2),
        ('energia_solar', 'Retorno da proposta', 'email', 'Sua proposta de energia solar - {empresa}',
         'Olá, {primeiro_nome},' || chr(10) || chr(10)
         || 'Tudo bem? Passando para saber se você conseguiu analisar a proposta {proposta_numero}, '
         || 'no valor de {valor}, válida até {validade}.' || chr(10) || chr(10)
         || 'Se quiser, marcamos uma conversa rápida para tirar dúvidas sobre economia, financiamento '
         || 'e prazo de instalação.' || chr(10) || chr(10)
         || 'Um abraço,' || chr(10) || '{vendedor}' || chr(10) || '{empresa}', 3),
        -- demais ramos
        ('geral', 'Primeiro contato', 'whatsapp', null::text,
         'Olá, {primeiro_nome}! Aqui é {vendedor}, da {empresa}. Recebi o seu contato e quero entender melhor '
         || 'o que você precisa para te apresentar a melhor opção. Qual o melhor horário para conversarmos?', 1),
        ('geral', 'Envio da proposta', 'whatsapp', null::text,
         'Olá, {primeiro_nome}! Segue a proposta {proposta_numero}, no valor de {valor}, válida até {validade}. '
         || 'Fico à disposição para tirar dúvidas e ajustar o que for preciso. Posso te ligar para conversarmos?', 2),
        ('geral', 'Retorno da proposta', 'email', 'Sua proposta - {empresa}',
         'Olá, {primeiro_nome},' || chr(10) || chr(10)
         || 'Tudo bem? Passando para saber se você conseguiu analisar a proposta {proposta_numero}, '
         || 'no valor de {valor}, válida até {validade}.' || chr(10) || chr(10)
         || 'Se quiser, marcamos uma conversa rápida para tirar dúvidas sobre valores, condições de pagamento '
         || 'e prazos.' || chr(10) || chr(10)
         || 'Um abraço,' || chr(10) || '{vendedor}' || chr(10) || '{empresa}', 3)
    ) as m(ramo, nome, canal, assunto, texto, ordem)
    where m.ramo = case when p_segmento = 'energia_solar' then 'energia_solar' else 'geral' end;
$$;

comment on function public.modelos_mensagem_padrao(text) is
    'Os 3 modelos de mensagem prontos conforme o ramo da empresa (energia solar ou textos neutros).';

create or replace function public.provisionar_modelos_mensagem(p_tenant_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    if p_tenant_id is null then
        return;
    end if;

    -- Marca primeiro; se já estava marcado, não semeia de novo.
    insert into public.crm_seeds_aplicados (tenant_id, chave)
    values (p_tenant_id, 'modelos_mensagem_v1')
    on conflict do nothing;
    if not found then
        return;
    end if;

    insert into public.modelos_mensagem (tenant_id, nome, canal, assunto, texto, ordem, padrao)
    select p_tenant_id, m.nome, m.canal, m.assunto, m.texto, m.ordem, true
    from public.modelos_mensagem_padrao((select e.segmento from public.empresas e where e.id = p_tenant_id)) m
    where not exists (
        select 1 from public.modelos_mensagem mm
        where mm.tenant_id = p_tenant_id and mm.canal = m.canal and mm.nome = m.nome
    );
end;
$$;

comment on function public.provisionar_modelos_mensagem(uuid) is
    'Semeia os 3 modelos de mensagem padrão do tenant uma única vez (crm_seeds_aplicados), pelo ramo da empresa. Administrativa: sem EXECUTE para a API.';

-- Empresas existentes de outro ramo: troca só o modelo intocado.
update public.modelos_mensagem mm
set assunto = novo.assunto,
    texto = novo.texto
from public.empresas e,
     public.modelos_mensagem_padrao('energia_solar') solar,
     public.modelos_mensagem_padrao('geral') novo
where e.id = mm.tenant_id
  and coalesce(e.segmento, 'energia_solar') <> 'energia_solar'
  and mm.padrao
  and solar.nome = mm.nome and solar.canal = mm.canal
  and novo.nome = mm.nome and novo.canal = mm.canal
  and mm.texto = solar.texto
  and coalesce(mm.assunto, '') = coalesce(solar.assunto, '');

revoke all on function public.modelos_mensagem_padrao(text) from public;
revoke all on function public.provisionar_modelos_mensagem(uuid) from public;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'anon') then
        revoke all on function public.modelos_mensagem_padrao(text) from anon;
        revoke all on function public.provisionar_modelos_mensagem(uuid) from anon;
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
        revoke all on function public.modelos_mensagem_padrao(text) from authenticated;
        revoke all on function public.provisionar_modelos_mensagem(uuid) from authenticated;
    end if;
end $$;
