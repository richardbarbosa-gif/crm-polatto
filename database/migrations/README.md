# Migrations — ordem de execução

Executar no SQL Editor do Supabase, **em ordem numérica**. Todos os arquivos são idempotentes (podem rodar mais de uma vez e alinham o banco sem destruir dados existentes).

| Arquivo | O que faz |
|---|---|
| `2026-07-19_00_base.sql` | **Tabelas base** (empresas, vínculo de usuários, clientes, funil, equipe, agenda, timeline, documentos, metas). Sem ela um projeto Supabase novo não sobe. |
| `2026-07-19_01_modelo_relacional.sql` | Modelo organizacoes/pessoas/negocios, pipelines múltiplos, custom fields, motivos de perda, tipos de atividade, FKs formais, view de compatibilidade `clientes` |
| `2026-07-19_02_seguranca.sql` | `current_tenant_id()` fail-closed, trigger de tenant_id (remove default hardcoded), RLS por tenant, isolamento do Storage `lead-files`, rate limiting |
| `2026-07-19_03_lgpd.sql` | Consentimentos, exportação do titular, direito ao esquecimento, política de retenção, log de acesso a dado pessoal |
| `2026-07-19_04_auditoria_soft_delete.sql` | `audit_log` com trigger automática, timeline de mudança de etapa via trigger, soft delete + restauração |
| `2026-07-19_05_indices_performance.sql` | Índices para Kanban, busca por nome/email/telefone (trigram) e dedup por CPF/CNPJ |
| `2026-07-19_06_auditoria_rls.sql` | `relatorio_rls()` (linter de isolamento) e `testar_isolamento_tenant()` (teste formal cross-tenant) |
| `2026-07-19_07_monitoramento_erros.sql` | Tabela `client_errors` + RPC `registrar_erro_cliente` usada pelo frontend |
| `2026-07-19_08_saas_readiness.sql` | `provisionar_tenant()` (onboarding self-service), planos e limites por tenant, `vw_dashboard_kpis` |
| `2026-07-19_09_rls_tabelas_legadas.sql` | **RLS nas tabelas legadas** (tarefas, atividades, documentos, funcionários, metas, clientes): backfill do `tenant_id` + ativação guardada |
| `2026-11-02_10_hardening_seguranca.sql` | **Endurecimento de segurança** (auditoria 2026-11): view `clientes` não aceita tenant do payload, `fn_set_tenant_id` fail-closed, funções administrativas fora do alcance de `anon`/`authenticated`, retenção e anonimização LGPD só para admin, `tenant_features` só superadmin, monitoramento sem token na URL, RLS garantida em `utilizadores_empresas`/`empresas`, restos dos scripts avulsos trancados, bucket `lead-files` privado, `security_invoker` em toda view. **Rodar sempre depois da 01** (inclusive quando a 01 é reexecutada na virada). |
| `2026-11-02_11_ajustes_funcionais.sql` | `religar_referencias_legadas()`: pós-virada, religa tarefas, atividades e documentos ao UUID do negócio (só operador; sem EXECUTE para a API) |
| `2026-11-03_12_papeis_exclusao_lixeira.sql` | **Papéis e lixeira**: gerente faz tudo; vendedor vê os leads de todos, mas só exclui/restaura os seus (trigger `guarda_exclusao`, vale também para a API direta); DELETE físico só gerente; configuração, metas e equipe só gerente; `created_by`/`deleted_by`; `criar_usuario_equipe`, `excluir_usuario_equipe`, `alterar_papel_membro` e `check_feature` versionadas e seguras (antes só existiam em produção, abertas para a chave pública) |
| `2026-11-03_13_orcamentos.sql` | **Orçamentos / propostas em PDF**: `empresa_identidade` (logo, dados, cores e textos padrão por tenant; escrita só gerente/admin), `produtos` (catálogo), `orcamentos` + `orcamento_itens` ligados a `negocios`, numeração por tenant e ano (`2026-0001`, contador travado por linha: sem buraco nem duplicata), totais recalculados no banco, `salvar_orcamento()` (cabeçalho + itens numa transação, SECURITY INVOKER), soft delete só pelo criador ou gerente/admin (DELETE físico só gerente/admin), FKs compostas `(tenant_id, id)` contra referência cruzada entre tenants, bucket privado `empresa-assets` (PNG/JPEG/WEBP, 2 MB, sem SVG). Rodar depois da 10. |
| `2026-11-04_14_orcamento_travado.sql` | **Proposta travada depois de enviada + nova versão**: só rascunho é editável — fora dele cabeçalho e itens recusam com `42501` "Proposta já enviada não pode ser alterada. Use “Nova versão” para revisar." (vale para API direta, `salvar_orcamento` e gerente; soft delete/restauração, colunas técnicas e DELETE em cascata do gerente seguem liberados); transições válidas no banco (rascunho→enviado; enviado→aceito/recusado/expirado; finais não mudam); `versao_de` (FK composta, mesmo tenant) + `revisao` + `numero_original`; RPC `nova_versao_orcamento()` (SECURITY INVOKER: rascunho com número novo da sequência, cópia de cabeçalho e itens, clique duplo devolve o mesmo rascunho, uma revisão ativa por proposta); status `substituido`, definido pelo banco quando a revisão é **enviada** (só a partir de enviado/expirado). Contexto administrativo isento. Rodar depois da 13. |
| `2026-11-05_15_negocio_parado_modelos_mensagem.sql` | **Saúde do funil e modelos de mensagem**: `pipeline_stages.dias_para_parado` (prazo por etapa para o negócio ficar "parado"; nulo = não monitora; defaults só na primeira execução e em etapa nova, nunca sobrescreve o gerente; ganho/perda nunca ficam parados), `tarefas.concluido_em` (trigger), view `vw_negocios_saude` (`security_invoker`: última atividade, último contato, parado, sem próximo passo, próxima tarefa e ordem de temperatura, tudo calculado no banco), mudança de temperatura registrada na timeline por trigger ("Morno → Quente, por Fulano"), `modelos_mensagem` (WhatsApp/e-mail; leitura do tenant, escrita só gerente via RLS) com 3 modelos padrão por empresa semeados uma única vez (`crm_seeds_aplicados`), inclusive nas empresas existentes, e `provisionar_defaults_tenant` chamando o gancho `provisionar_defaults_pacote`. Não toca em `orcamentos`. Rodar depois da 13/14. |
| `2026-11-05_16_origem_primeiro_acesso_perfil.sql` | **Origem do lead, primeiro acesso e meu perfil**: `canais_origem` (Instagram, Google, Indicação, Site, Feira, Outro; leitura do tenant, escrita só gerente; semeados uma vez por empresa) com a origem do negócio em `negocios.dados_extras` (`origem_id`/`origem`, sem mexer na view `clientes`), view `vw_vendas_por_origem` (`security_invoker`, agregada no banco), `onboarding_empresa` (dispensa do checklist por empresa, só gerente) e `status_primeiro_acesso()` (só booleanos do tenant ativo), `funcionarios.telefone` e `atualizar_meu_perfil()` (SECURITY DEFINER: o usuário muda SÓ nome e telefone da própria linha) com exceção delimitada em `fn_somente_gerente` (redefinida aqui; **se a 12 for reexecutada, rode a 16 de novo**). Rodar depois da 15. |
| `2026-11-06_17_automacoes.sql` | **Automações do funil** ("quando X, se Y, então Z"): `automacoes` (gatilho + parâmetros + condições opcionais de funil, temperatura, valor mínimo e origem; colunas tipadas com CHECK), `automacoes_acoes` (lista ordenada validada por CHECK: criar tarefa, mudar temperatura, atribuir responsável fixo ou por rodízio, avisar o gerente), `automacoes_execucoes` (log ok/erro + mensagem, chave de idempotência UNIQUE) e `automacoes_rodizio` (estado do round-robin). Leitura do tenant, escrita só gerente (RLS + WITH CHECK), nada para anon, FKs compostas `(tenant_id, id)` para etapa, funil, origem, tipo e usuário. Gatilhos 1–5 (criado, entrou na etapa, ganho, perdido, temperatura) pelo trigger `zz_automacoes` em `negocios` (a view `clientes` não muda); 6–7 (parado, proposta sem resposta há N dias) por `executar_automacoes_agendadas()` (só cron/admin), agendada de hora em hora no `pg_cron` **se a extensão existir** (senão só WARNING). Motor SECURITY DEFINER (search_path fixo, sem EXECUTE para a API), sempre no tenant do negócio, ações em contexto de sistema, sem laço (ação de automação não dispara automação) e com falha isolada (erro vai para o log; o usuário salva/move o card normalmente). "Avisar o gerente" = tarefa do gerente vencendo na hora (sino e Meu dia). `salvar_automacao()` (SECURITY INVOKER) grava regra + ações numa transação. 6 modelos prontos por empresa, **desativados**, semeados uma vez (`crm_seeds_aplicados`), ligados à etapa pelo nome quando ela existe (inclusive etapa criada depois). Redefine `provisionar_defaults_pacote` e `vw_negocios_saude` (registro de automação não conta como contato): **se a 15 ou a 16 forem reexecutadas, rode a 17 de novo**. Rodar depois da 16. |
| `2026-11-10_18_equipe_historico_rls.sql` | **Equipe sem tocar em `auth.users`, cadastro fechado, histórico inviolável e RLS que usa índice**: remove `criar_usuario_equipe`/`excluir_usuario_equipe` (gravavam direto nas tabelas internas do Auth) e cria `equipe_preparar_criacao`, `equipe_concluir_criacao` e `equipe_remover_membro`, usadas pela Edge Function `equipe-usuarios` (`supabase/functions`), que cria/apaga o login pela API de administração do Auth (a `service_role` nunca vai ao navegador; o login só é aceito se foi criado pela função, para a empresa e pelo gerente da chamada, nos últimos 10 minutos); `plataforma_config.cadastro_aberto` (**false por padrão**: a API não cria empresa nova até o operador abrir); `cliente_status_history` só leitura pela API; `atividades_lead.created_by` carimbado pelo banco (linha do sistema é imutável, anotação manual só o autor ou o gerente altera/apaga); `otimizar_policies_rls()` reescreve toda policy de `tenant_filter(tenant_id)` para `tenant_id = (select current_tenant_id())` (mesma regra, avaliada uma vez por consulta e usando o índice) e `separar_policies_de_escrita()` desfaz os pares leitura + `FOR ALL`. **Rodar sempre por último**: qualquer migration antiga reexecutada recria as policies no formato lento — rode a 18 de novo (ou `select public.otimizar_policies_rls();`). |
| `2026-11-11_19_integridade_transacional.sql` | **Relógio do servidor e operações numa transação**: `negocios.fechado_em` carimbado pelo banco (o navegador só diz se fechou, nunca quando; a data original é mantida em edições e só muda quando o desfecho muda), `atividades_lead` com data e autor do servidor, "Motivo da perda" gravado na timeline por trigger na mesma transação que move o card, `deleted_at` da lixeira com hora do servidor; RPCs `SECURITY INVOKER` `salvar_membro_equipe` (dados + papel + meta do mês), `salvar_metas_mes` (lote tudo-ou-nada), `registrar_documento_lead` (versão com trava + substituição + registro) e `excluir_etapa` (move os negócios e apaga, sem órfãos); índice único `uq_metas_funcionario_mes` (deduplica antes); `audit_log` em `tarefas`, `negocios_pessoas`, `consentimentos`, `orcamento_itens` e nas alterações de `atividades_lead`; jobs `crm_limpeza_tecnica` e `crm_retencao_lgpd` no `pg_cron` (se instalado). Só cria objetos novos: pode ser reexecutada em qualquer ordem depois da 18. |
| `2026-11-15_20_privilegios_indices_storage.sql` | **Privilégios mínimos, índices e arquivos**: `anon` perde todo privilégio de tabela, sequência e função em `public` (inclusive nos privilégios padrão: objeto novo já nasce fechado para a chave pública); `authenticated` perde `TRUNCATE`/`REFERENCES`/`TRIGGER`; `enforce_rate_limit` e `registro_eh_do_usuario` saem da API (só rodam dentro de funções `SECURITY DEFINER`); índice de `tenant_id` em toda tabela que o tem e índice de cobertura para toda chave estrangeira (laços genéricos: reexecutar cobre tabelas novas); no bucket `lead-files`, apagar/sobrescrever arquivo exige ser quem enviou ou gerente (policies **restritivas**, não desfeitas por reexecução de migration antiga); `relatorio_privilegios()` — linter para rodar com `relatorio_rls()`, objetivo zero linhas. Reexecutável a qualquer momento depois da 19. |
| `2026-11-15_21_importacao_leads.sql` | **Importação de leads com deduplicação no banco**: `importar_leads(jsonb)` (`SECURITY INVOKER`, até 500 linhas por chamada) confere duplicata por telefone, e-mail ou documento e insere linha a linha pela view `clientes`, uma importação por empresa de cada vez (trava transacional) — duas importações simultâneas da mesma planilha não duplicam a base; linha com erro volta na lista de erros sem derrubar o lote. Só cria objeto novo. |
| `2026-11-16_22_orcamentos_lista_resumo.sql` | **Lista e resumo de orçamentos no banco**: `vw_orcamentos_lista` (orçamento ativo + nome do cliente do negócio, para paginar e buscar no servidor) e `vw_orcamentos_resumo` (uma linha por empresa: em aberto, aceitos, decididos e responsáveis para o filtro). `security_invoker`. Só cria objetos novos. |
| `2026-11-17_23_busca_sem_acento.sql` | **Busca que ignora acentos** ("joao" acha "João" e "José" acha "Jose"): `sem_acento(text)` (troca só a letra acentuada; maiúscula continua maiúscula) e a coluna calculada do PostgREST `busca_sem_acento(<linha>)` em `clientes`, `vw_negocios_saude`, `pessoas`, `organizacoes` e `vw_orcamentos_lista`, com os mesmos campos que cada busca já consultava — o front filtra `busca_sem_acento=ilike.*termo*` com o termo sem acento (`src/lib/buscaSemAcento.ts`, mesmo mapa de letras). Não altera tabela nem view. `SECURITY INVOKER`, nada para `anon`. A de `clientes` só nasce depois da virada (rode esta de novo depois dela, como as demais a partir da 10). A 15 apaga a de `vw_negocios_saude` antes de recriar a view: **se a 15 for reexecutada, rode a 17 e a 23 de novo**. |
| `2026-11-17_24_automacoes_por_ramo.sql` | **Modelos de automação pelo ramo e pelo funil**: o modelo "Negócio ganho" segue `empresas.segmento` (solar: agendar instalação; software: implantação; consultoria: reunião de início; outros: combinar a entrega — `automacao_textos_ganho()`), e o modelo "Visita agendada" vira "Primeiro contato feito: agendar a próxima conversa", ligado à etapa "Contato Feito", quando o funil não tem etapa de visita (o funil padrão de empresa nova não tem: o modelo nascia sem etapa). Só mexe em modelo intocado (desativado, não personalizado, texto original). Redefine `provisionar_automacoes_modelo` e `automacoes_vincular_etapas_modelo`: **se a 17 for reexecutada, rode a 24 de novo**. |
| `2026-11-18_25_modelos_mensagem_por_ramo.sql` | **Modelos de mensagem pelo ramo**: os 3 modelos prontos (WhatsApp e e-mail) falavam de energia solar e conta de luz para qualquer ramo. `modelos_mensagem_padrao(segmento)` devolve os textos de energia solar ou textos neutros, com as mesmas variáveis; a semeadura de empresa nova usa o ramo dela e, nas empresas existentes de outro ramo, só o modelo intocado (texto original, padrão) é trocado. Redefine `provisionar_modelos_mensagem`: **se a 15 for reexecutada, rode a 25 de novo**. |

## Testes automatizados

As migrations são executadas e validadas contra um PostgreSQL real antes de
qualquer deploy. A suíte cobre isolamento entre tenants, migração de dados,
LGPD, limites de plano e a virada para a view de compatibilidade.

```bash
# Sobe um Postgres de teste (exemplo com instância local na porta 5433)
PGHOST=/var/tmp/crmpg PGPORT=5433 PGUSER=postgres \
  bash database/tests/run-migrations-test.sh
```

O runner: recria o banco, carrega `database/tests/00_harness_supabase.sql`
(simula schemas `auth`/`storage`, roles e as tabelas legadas), executa as
migrations em ordem, **repete a execução para provar idempotência** e roda as
suítes de asserção (01 isolamento, 02 virada, 03 correções do PR #1, 04
endurecimento, 05 religar referências, 07 orçamentos, 09 proposta travada e
nova versão, 10 saúde do funil e modelos de mensagem, 11 origem, primeiro acesso e perfil, 12 automações do funil, 13 equipe sem `auth.users`, cadastro fechado, histórico inviolável e RLS com índice, 14 relógio do servidor, RPCs transacionais, metas únicas e auditoria, 15 privilégios mínimos, índices, arquivos do lead e linter, 16 importação de leads — com a 16b provando duas importações simultâneas, 17 lista e resumo de orçamentos, 18 busca sem acento — inclusive a prova de que nada que a busca antiga achava deixa de ser achado, 19 modelos de automação pelo ramo e pelo funil — com o disparo de ponta a ponta numa empresa que não é de energia solar, 20 modelos de mensagem pelo ramo). A Suíte 7b abre várias
conexões em paralelo (inclusive transações que desistem com ROLLBACK) e prova
que a numeração de orçamentos sai sem buraco e sem duplicata. A Suíte 9b
grava um item no exato instante em que outra conexão envia a proposta e
prova que ele é recusado (o item não entra depois do envio). A suíte 04 recria o estado "produção suja" (policies dos
scripts avulsos, view sem `security_invoker`, bucket público), reaplica a
migration 10 por cima e prova, para cada correção, que o ataque falha **e**
que o fluxo legítimo do app continua igual. Qualquer falha aborta com a
descrição do teste. O CI roda tudo isso a cada push (job `database`).

## Tipos do front (`src/types/database.generated.ts`)

O cliente Supabase do front é tipado pelo schema real: tabela, coluna ou RPC
que não existe no banco vira erro de compilação. O arquivo é **gerado** — não
edite à mão. Depois de qualquer migration, com o banco de teste montado pelo
runner acima:

```bash
PGHOST=/var/tmp/crmpg PGPORT=5433 PGUSER=postgres PGDATABASE=crmtest_novo npm run gerar:tipos
```

e ajuste o que o `npm run typecheck` acusar. O CI (job `database`) roda o
gerador com `--conferir` e falha se o arquivo versionado estiver diferente do
banco.

## Banco novo (instalação do zero)

Para um projeto Supabase vazio — inclusive a reconstrução da produção de
2026-11, que estava vazia e num schema de outra geração:

1. Rodar **todas** as migrations em ordem (00 → última).
2. `alter table public.clientes rename to clientes_legado;` (a 00 cria a tabela legada vazia).
3. Rodar de novo a **01** e, depois, todas a partir da **10** (10, 11, 12, …). A 01
   cria a view `clientes` do modelo novo; as demais reaplicam as travas sobre ela.
4. `select * from public.relatorio_rls();` — nenhuma linha CRÍTICA — e `select * from public.relatorio_privilegios();` — nenhuma linha.
5. Publicar a Edge Function `equipe-usuarios` (ver "Edge Functions" abaixo).
6. O cadastro de empresas nasce **fechado**. Para o primeiro acesso, abra-o
   (`update public.plataforma_config set cadastro_aberto = true;`), cadastre-se
   pelo app — quem se cadastra cria a empresa e vira gerente
   (`provisionar_tenant`) — e feche de novo se não for vender por autoatendimento.

O CI ensaia exatamente essa sequência (fase 2 do `run-migrations-test.sh`,
suíte `08_teste_banco_novo.sql`).

## Sequência de virada (produção)

1. Rodar 00–10 em ordem (a 10 **sempre por último**; se qualquer migration
   antiga for reexecutada depois, rode a 10 de novo — ela é idempotente).
2. `select * from public.migrar_clientes_para_negocios(true);` — dry-run, conferir números.
3. `select * from public.migrar_clientes_para_negocios(false);` — migra de verdade.
4. `alter table public.clientes rename to clientes_legado;`
5. Rodar o arquivo 01 novamente — agora ele cria a view de compatibilidade `clientes` (o frontend atual continua funcionando sem mudança). Em seguida, rodar a 10 de novo (endurece a view recém-criada).
   Depois: `select * from public.religar_referencias_legadas();` (migration 11) — troca o id antigo pelo UUID do negócio em tarefas, timeline e documentos. Sem isso a agenda, a timeline e os anexos dos leads migrados somem da tela.
6. `select public.provisionar_defaults_tenant('<tenant_id>');` para cada tenant.
7. `select * from public.backfill_tenant_dados_legados('<tenant_id_polatto>');` — carimba tenant nos dados legados.
8. `select * from public.backfill_tenant_legado();` seguido de
   `select * from public.diagnostico_tenant_legado();` (deve vir vazio) e
   `select public.aplicar_rls_legado();` — fecha o isolamento das tabelas
   legadas. A migration 09 já tenta fazer isso sozinha quando é seguro.
9. `select * from public.relatorio_rls();` — deve retornar **zero linhas**.
10. Teste de isolamento com usuários reais, no SQL Editor (a função
    `testar_isolamento_tenant()` NÃO funciona: o Postgres proíbe `SET ROLE`
    dentro de função SECURITY DEFINER e ela sempre aborta). Faça assim:
    ```sql
    begin;
    set local role authenticated;
    select set_config('request.jwt.claims', '{"sub":"<user_a>","role":"authenticated"}', true);
    select set_config('request.headers', '{"x-tenant-id":"<tenant_do_user_b>"}', true);
    select public.current_tenant_id();                                        -- tenant do user_a
    select count(*) from public.negocios where tenant_id = '<tenant_do_user_b>'; -- 0
    select count(*) from public.clientes where tenant_id = '<tenant_do_user_b>'; -- 0
    rollback;
    ```
11. Rodar a 18 por último e publicar a Edge Function `equipe-usuarios`
    (o limite de cadastros por hora já está dentro de `equipe_preparar_criacao`).

## Edge Functions

`supabase/functions/equipe-usuarios` cria e remove o **login** dos membros da
equipe (tela Equipe). Sem ela publicada, "Novo membro" e "Remover" respondem
que a função não está publicada. Publicar com verificação de JWT ligada:

```bash
supabase functions deploy equipe-usuarios --project-ref <ref>
```

Usa só as variáveis que o Supabase já injeta (`SUPABASE_URL`,
`SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`). Opcional:
`CRM_ORIGENS_PERMITIDAS` (domínios do CRM separados por vírgula) restringe o
CORS. A função nunca decide permissão: chama `equipe_preparar_criacao`,
`equipe_concluir_criacao` e `equipe_remover_membro` com o token do gerente.

## Pós-virada

- Depois do backfill: `select public.aplicar_rls_estrita_pipeline_stages();`
- Retenção LGPD e limpeza técnica: a migration 19 agenda `crm_retencao_lgpd` e `crm_limpeza_tecnica` no `pg_cron` (diários). Sem a extensão, rodar manualmente `select * from public.aplicar_politica_retencao();` e `select public.limpar_registros_tecnicos();`.
- Automações agendadas (migration 17): habilitar a extensão `pg_cron` (Database > Extensions) e rodar a 17 de novo — ela cria o job `crm_automacoes_agendadas` (minuto 17 de toda hora). Manual: `select cron.schedule('crm_automacoes_agendadas', '17 * * * *', 'select public.executar_automacoes_agendadas();');`. Conferir com `select * from cron.job;`.
