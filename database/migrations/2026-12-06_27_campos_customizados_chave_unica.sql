-- =====================================================================
-- CRM Polatto — Migration 27: campo customizado com chave única e válida.
--
-- Achado no teste de ponta a ponta (Configurações > Campos customizados):
-- dois campos com o mesmo nome geravam a mesma chave e viravam UM campo
-- no formulário (digitar em um preenchia o outro; os dois gravavam no
-- mesmo lugar de dados_extras). E "Área" gerava a chave "rea".
-- A tela agora gera a chave sem acento e recusa nome repetido; o banco
-- garante o mesmo para qualquer caminho.
--
-- Idempotente.
-- =====================================================================

alter table public.custom_fields drop constraint if exists custom_fields_chave_ck;
alter table public.custom_fields add constraint custom_fields_chave_ck
    check (chave ~ '^[a-z0-9_]{1,60}$');

comment on constraint custom_fields_chave_ck on public.custom_fields is
    'Chave interna do campo (propriedade em dados_extras): minúsculas, números e _, sem acento.';

create unique index if not exists custom_fields_chave_por_entidade_uk
    on public.custom_fields (tenant_id, entidade, chave);
