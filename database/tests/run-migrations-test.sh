#!/usr/bin/env bash
# =====================================================================
# Executa as migrations em um Postgres limpo e valida o resultado.
# Requer: PGHOST/PGPORT/PGUSER apontando para uma instância de teste.
#
# Uso: PGHOST=/var/tmp/crmpg PGPORT=5433 PGUSER=postgres \
#        bash database/tests/run-migrations-test.sh
# =====================================================================
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DB="${TEST_DB:-crmtest}"
export PGDATABASE=postgres

echo "==> Recriando banco de teste '$DB'"
psql -q -c "drop database if exists $DB;" >/dev/null
psql -q -c "create database $DB;" >/dev/null

export PGDATABASE="$DB"

echo "==> Carregando harness (simulação do ambiente Supabase)"
psql -v ON_ERROR_STOP=1 -q -f "$REPO_DIR/database/tests/00_harness_supabase.sql" >/dev/null

echo "==> Executando migrations em ordem"
for f in "$REPO_DIR"/database/migrations/*.sql; do
    name="$(basename "$f")"
    if ! out="$(psql -v ON_ERROR_STOP=1 -f "$f" 2>&1)"; then
        echo "FALHOU: $name"
        echo "$out" | grep -E "ERROR|FATAL" | head -5
        exit 1
    fi
    # Erros engolidos por blocos EXCEPTION aparecem como NOTICE — sinaliza
    if echo "$out" | grep -qE "^psql.*ERROR"; then
        echo "  ! $name executou com ERROR interno:"
        echo "$out" | grep -E "ERROR" | head -3
    fi
    echo "  ok $name"
done

echo "==> Segunda execução (idempotência)"
for f in "$REPO_DIR"/database/migrations/*.sql; do
    name="$(basename "$f")"
    if ! out="$(psql -v ON_ERROR_STOP=1 -f "$f" 2>&1)"; then
        echo "FALHOU NA REEXECUÇÃO (não idempotente): $name"
        echo "$out" | grep -E "ERROR|FATAL" | head -5
        exit 1
    fi
done
echo "  ok — todas as migrations são idempotentes"

# As suítes cadastram empresas pela API (provisionar_tenant). Em produção
# o cadastro nasce FECHADO (migration 18); aqui o operador o abre, como
# manda o README. A suíte 13 prova o comportamento com ele fechado.
psql -v ON_ERROR_STOP=1 -q -c "update public.plataforma_config set cadastro_aberto = true;" >/dev/null

echo "==> Suíte 1: isolamento multi-tenant, migração, LGPD"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/01_testes_isolamento.sql"

echo "==> Suíte 2: virada da tabela clientes para a view de compatibilidade"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/02_teste_virada_view.sql"

echo "==> Suíte 3: correções apontadas na revisão do PR #1"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/03_teste_correcoes_pr.sql"

echo "==> Suíte 4: endurecimento de segurança (migration 10) — ataque falha, uso legítimo segue"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/04_teste_hardening.sql"

echo "==> Suíte 5: migration 11 (religar referências legadas após a virada)"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/05_teste_ajustes_funcionais.sql"

echo "==> Suíte 6: papéis, exclusão, lixeira e equipe (migration 12)"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/06_teste_papeis_exclusao.sql"

echo "==> Suíte 7: orçamentos (migration 13) — ataque falha, uso legítimo segue"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/07_teste_orcamentos.sql"

echo "==> Suíte 7b: numeração de orçamento sob concorrência (conexões em paralelo)"
# 4 conexões criam 25 orçamentos cada no tenant C, 1 conexão abre 25
# transações que numeram e depois fazem ROLLBACK, e 2 conexões criam 25
# cada no tenant D — tudo ao mesmo tempo. Esperado: C com 1..100 e D com
# 1..50, sem buraco (os rollbacks não queimam número) e sem duplicata.
ctx() { psql -tAq -c "select valor from crm_teste.ctx where chave = '$1'"; }
TC="$(ctx orc_tc)"; TD="$(ctx orc_td)"
NEG_C="$(ctx orc_neg_c)"; NEG_D="$(ctx orc_neg_d)"; AUTOR="$(ctx orc_v1)"
inserir() {
    for _ in $(seq 1 25); do
        echo "insert into public.orcamentos (tenant_id, negocio_id, created_by) values ('$1', '$2', '$AUTOR');"
    done | psql -v ON_ERROR_STOP=1 -q >/dev/null
}
desistir() {
    for _ in $(seq 1 25); do
        echo "begin; insert into public.orcamentos (tenant_id, negocio_id, created_by) values ('$1', '$2', '$AUTOR'); select pg_sleep(0.01); rollback;"
    done | psql -v ON_ERROR_STOP=1 -q >/dev/null
}
pids=()
for _ in 1 2 3 4; do inserir "$TC" "$NEG_C" & pids+=($!); done
desistir "$TC" "$NEG_C" & pids+=($!)
for _ in 1 2; do inserir "$TD" "$NEG_D" & pids+=($!); done
for p in "${pids[@]}"; do
    wait "$p" || { echo "FALHOU: conexão concorrente $p abortou"; exit 1; }
done
psql -v ON_ERROR_STOP=1 -q <<SQL
do \$\$
declare
    v_c int[];
    v_d int[];
begin
    select array_agg(numero_seq order by numero_seq) into v_c from public.orcamentos where tenant_id = '$TC';
    select array_agg(numero_seq order by numero_seq) into v_d from public.orcamentos where tenant_id = '$TD';
    perform public.assert(v_c = array(select generate_series(1, 100)),
        'O9: 100 orçamentos simultâneos no tenant C numerados 1..100, sem buraco nem duplicata (25 rollbacks não queimaram número)');
    perform public.assert(v_d = array(select generate_series(1, 50)),
        'O9: tenant D numerado 1..50 em paralelo, independente do C');
end \$\$;
SQL

echo "==> Suíte 9: proposta travada depois de enviada + nova versão (migration 14) — ataque falha, uso legítimo segue"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/09_teste_orcamento_travado.sql"

echo "==> Suíte 9b: item gravado no mesmo instante em que outra conexão envia a proposta"
# A conexão 1 marca o rascunho como enviado e segura a transação aberta;
# a conexão 2 tenta incluir um item nesse meio-tempo. Esperado: a 2 espera
# a 1 confirmar e é recusada (sem o lock do trigger, o item entraria
# depois do envio, porque a leitura veria o rascunho antigo).
ORC_CORRIDA="$(ctx trv_corrida)"; V1_TRV="$(ctx trv_v1)"
psql -v ON_ERROR_STOP=1 -q >/dev/null <<SQL &
select public.login_como('$V1_TRV');
begin;
update public.orcamentos set status = 'enviado' where id = '$ORC_CORRIDA';
select pg_sleep(1.5);
commit;
SQL
pid_envio=$!
sleep 0.5
resultado_corrida="$(psql -tAq <<SQL | tail -n 1
select public.login_como('$V1_TRV');
select crm_teste.erro_de(\$q\$insert into public.orcamento_itens (orcamento_id, descricao, quantidade, valor_unitario) values ('$ORC_CORRIDA', 'Na corrida', 1, 1)\$q\$);
SQL
)"
wait "$pid_envio" || { echo "FALHOU: conexão que envia a proposta abortou"; exit 1; }
case "$resultado_corrida" in
    "42501 Proposta já enviada"*) echo "  ok — item na corrida recusado: $resultado_corrida" ;;
    *) echo "FALHOU: item gravado durante o envio deveria ser recusado, veio: $resultado_corrida"; exit 1 ;;
esac
psql -v ON_ERROR_STOP=1 -q <<SQL
do \$\$
begin
    perform public.assert(
        (select status from public.orcamentos where id = '$ORC_CORRIDA') = 'enviado'
        and not exists (select 1 from public.orcamento_itens where orcamento_id = '$ORC_CORRIDA' and descricao = 'Na corrida'),
        'T11: proposta enviada sem o item da corrida (lock no trigger dos itens)');
end \$\$;
SQL

echo "==> Suíte 10: saúde do funil, temperatura e modelos de mensagem (migration 15)"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/10_teste_saude_modelos.sql"

echo "==> Suíte 11: origem do lead, primeiro acesso e meu perfil (migration 16)"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/11_teste_origem_perfil.sql"

echo "==> Suíte 12: automações do funil (migration 17) — gatilhos, condições, idempotência, isolamento, sem laço, falha isolada"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/12_teste_automacoes.sql"

echo "==> Suíte 13: equipe sem auth.users, cadastro fechado, histórico inviolável e RLS com índice (migration 18)"
# Recria a "produção suja" (RPCs antigas que gravavam em auth.users e uma
# policy no formato lento) e reaplica a 18 por cima, como numa virada.
psql -v ON_ERROR_STOP=1 -q -f "$REPO_DIR/database/tests/13_preparo_estado_antigo.sql" >/dev/null
psql -v ON_ERROR_STOP=1 -q -f "$REPO_DIR/database/migrations/2026-11-10_18_equipe_historico_rls.sql" >/dev/null 2>&1
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/13_teste_equipe_historico_rls.sql"

echo "==> Suíte 14: datas e autoria do servidor, RPCs transacionais, metas únicas e auditoria (migration 19)"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/14_teste_integridade_transacional.sql"

echo "==> Suíte 15: privilégios mínimos, funções internas fora da API, índices e arquivos do lead (migration 20)"
psql -v ON_ERROR_STOP=1 -q -f "$REPO_DIR/database/tests/15_preparo_privilegios_frouxos.sql" >/dev/null
psql -v ON_ERROR_STOP=1 -q -f "$REPO_DIR/database/migrations/2026-11-15_20_privilegios_indices_storage.sql" >/dev/null 2>&1
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/15_teste_privilegios_indices_storage.sql"

echo "==> Suíte 16: importação de leads com deduplicação no banco (migration 21)"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/16_teste_importacao_leads.sql"

echo "==> Suíte 16b: duas importações da mesma planilha ao mesmo tempo"
# Duas conexões importam os MESMOS 40 leads simultaneamente. Sem a trava
# por empresa, as duas conferem "não existe" antes de qualquer uma gravar
# e a base fica com 80. Esperado: 40.
USER_A="$(ctx user_a)"; TENANT_A="$(ctx tenant_a)"
importar_planilha() {
    psql -v ON_ERROR_STOP=1 -q >/dev/null <<SQL
select public.login_como('$USER_A', 'vendedor.a@teste.com');
select public.importar_leads((
    select jsonb_agg(jsonb_build_object(
        'linha', g, 'nome', 'Corrida ' || g, 'telefone', '(21) 90000-' || lpad(g::text, 4, '0'),
        'telefones', jsonb_build_array('(21) 90000-' || lpad(g::text, 4, '0'))))
    from generate_series(1, 40) g));
SQL
}
importar_planilha & pid_a=$!
importar_planilha & pid_b=$!
wait "$pid_a" || { echo "FALHOU: importação A abortou"; exit 1; }
wait "$pid_b" || { echo "FALHOU: importação B abortou"; exit 1; }
psql -v ON_ERROR_STOP=1 -q <<SQL
do \$\$
begin
    perform public.assert(
        (select count(*) from public.negocios where tenant_id = '$TENANT_A' and titulo like 'Corrida %') = 40,
        'IM7: duas importações simultâneas da mesma planilha gravam cada lead uma vez só');
end \$\$;
SQL

echo "==> Suíte 17: lista e resumo de orçamentos no banco (migration 22)"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/17_teste_orcamentos_lista_resumo.sql"

# A 23 cria a coluna calculada de clientes só depois da virada (suíte 2),
# como manda o README: as migrations a partir da 10 rodam de novo depois dela.
psql -v ON_ERROR_STOP=1 -q -f "$REPO_DIR/database/migrations/2026-11-17_23_busca_sem_acento.sql" >/dev/null 2>&1
echo "==> Suíte 18: busca que ignora acentos (migration 23)"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/18_teste_busca_sem_acento.sql"

# A suíte 12 reaplica a 17, que recria as funções de modelos da versão
# antiga: a 24 roda de novo depois dela, como manda o README.
psql -v ON_ERROR_STOP=1 -q -f "$REPO_DIR/database/migrations/2026-11-17_24_automacoes_por_ramo.sql" >/dev/null 2>&1
echo "==> Suíte 19: modelos de automação pelo ramo e pelo funil (migration 24)"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/19_teste_automacoes_por_ramo.sql"

# A suíte 10 reaplica a 15, que recria a semeadura antiga dos modelos de
# mensagem: a 25 roda de novo antes da suíte dela.
psql -v ON_ERROR_STOP=1 -q -f "$REPO_DIR/database/migrations/2026-11-18_25_modelos_mensagem_por_ramo.sql" >/dev/null 2>&1
echo "==> Suíte 20: modelos de mensagem pelo ramo da empresa (migration 25)"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/20_teste_modelos_mensagem_por_ramo.sql"

echo "==> Suíte 21: funis e etapas consistentes (migration 26)"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/21_teste_funis_e_etapas.sql"
echo "==> Suíte 22: campo customizado com chave única (migration 27)"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/22_teste_campos_customizados.sql"
# A 23 roda de novo no meio da fase 1 (acima) e recria a busca sem a linha
# de números: a 28 roda de novo antes da suíte dela.
psql -v ON_ERROR_STOP=1 -q -f "$REPO_DIR/database/migrations/2026-12-06_28_busca_por_numeros.sql" >/dev/null 2>&1
echo "==> Suíte 23: busca por telefone, CPF e CNPJ só com números (migration 28)"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/23_teste_busca_por_numeros.sql"
# As views de desempenho e origem também são recriadas por migrations que
# rodam de novo na fase 1: a 29 roda de novo antes da suíte dela.
psql -v ON_ERROR_STOP=1 -q -f "$REPO_DIR/database/migrations/2026-12-06_29_mes_no_horario_de_brasilia.sql" >/dev/null 2>&1
echo "==> Suíte 24: mês dos relatórios no horário de Brasília (migration 29)"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/24_teste_mes_em_brasilia.sql"
psql -v ON_ERROR_STOP=1 -q -f "$REPO_DIR/database/migrations/2026-12-06_30_reabrir_pela_edicao.sql" >/dev/null 2>&1
echo "==> Suíte 25: trocar a etapa pela tela de edição (migration 30)"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/25_teste_reabrir_pela_edicao.sql"
# A 12 roda de novo na fase 1 e recria a guarda sem a exceção da cascata.
psql -v ON_ERROR_STOP=1 -q -f "$REPO_DIR/database/migrations/2026-12-06_31_tarefas_acompanham_o_lead.sql" >/dev/null 2>&1
echo "==> Suíte 26: atividades acompanham o lead na Lixeira (migration 31)"
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/26_teste_tarefas_acompanham_o_lead.sql"

# ---------------------------------------------------------------------
# FASE 2 — BANCO NOVO (instalação do zero / reconstrução de produção):
# 00..N, virada (clientes -> view) e 01 + 10 em diante de novo.
# ---------------------------------------------------------------------
DB_NOVO="${DB}_novo"
export PGDATABASE=postgres
echo "==> Fase 2: banco novo '$DB_NOVO' (sequência de instalação do zero)"
psql -q -c "drop database if exists $DB_NOVO;" >/dev/null
psql -q -c "create database $DB_NOVO;" >/dev/null
export PGDATABASE="$DB_NOVO"
psql -v ON_ERROR_STOP=1 -q -f "$REPO_DIR/database/tests/00_harness_supabase.sql" >/dev/null
for f in "$REPO_DIR"/database/migrations/*.sql; do
    psql -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null 2>&1 || { echo "FALHOU (banco novo): $(basename "$f")"; psql -v ON_ERROR_STOP=1 -f "$f" 2>&1 | grep -E "ERROR" | head -3; exit 1; }
done
psql -v ON_ERROR_STOP=1 -q -c "alter table public.clientes rename to clientes_legado;" >/dev/null
for f in "$REPO_DIR"/database/migrations/2026-07-19_01_*.sql "$REPO_DIR"/database/migrations/2026-1[1-9]-*.sql; do
    psql -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null 2>&1 || { echo "FALHOU (virada do banco novo): $(basename "$f")"; exit 1; }
done
echo "  ok — virada do banco novo concluída"
psql -v ON_ERROR_STOP=1 -q -c "update public.plataforma_config set cadastro_aberto = true;" >/dev/null
psql -v ON_ERROR_STOP=1 -f "$REPO_DIR/database/tests/08_teste_banco_novo.sql"
