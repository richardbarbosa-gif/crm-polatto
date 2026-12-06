import {
    CalendarOutlined,
    CheckCircleOutlined,
    ClockCircleOutlined,
    DownloadOutlined,
    MessageOutlined,
    PhoneOutlined,
} from "@ant-design/icons";
import { useList } from "@refinedev/core";
import { Col, Row, Select, Skeleton, Space, Table, Tag, Typography } from "antd";
import dayjs from "dayjs";
import { useEffect, useMemo, useState } from "react";
import { Button, Card, EmptyState, StatCard } from "../../components/ui";
import { exportRowsToCsv } from "../../lib/exportCsv";
import {
    getTaskSituation,
    isDateInLastDays,
    toSafeDayjs,
    type TaskSituation,

    type InsightTaskRecord,
} from "../../lib/insights";
import {
    resolveTaskExecutionStatus,
    subscribeTaskExecutionStatusUpdates,
    TASK_EXECUTION_STATUS_LABELS,
    type TaskExecutionStatus,
} from "../../lib/taskExecutionStatus";
import { useNomesDeClientes, CLIENTE_NAO_ENCONTRADO } from "../../lib/nomesDeClientes";
import { InsightsHeader, IntroCard } from "./shared";
import { chaveTipoAtividade, opcoesTipoAtividade, rotuloTipoAtividade } from "../../lib/tiposAtividade";
import { contar } from "../../lib/formatters";

const PERIOD_OPTIONS = [
    { label: "7 dias", value: 7 },
    { label: "30 dias", value: 30 },
    { label: "90 dias", value: 90 },
];

const TODOS_OS_TIPOS = "todos";

/** Cor da etiqueta pela chave do tipo ("e-mail" e "email" têm a mesma cor). */
const getTypeTagColor = (type?: string | null) => {
    const chave = chaveTipoAtividade(type);
    if (chave.startsWith("visita")) return "blue";
    if (chave === "ligacao") return "purple";
    if (chave === "whatsapp") return "green";
    if (chave === "email") return "orange";
    if (chave === "reuniao") return "cyan";
    return "default";
};

const TASK_EXECUTION_STATUS_COLORS: Record<TaskExecutionStatus, string> = {
    pendente: "default",
    resolvido: "success",
    ligar_novamente: "purple",
    voltar_outro_dia: "gold",
};

/** Texto da situação (o mesmo da etiqueta da tabela), para o CSV. */
const rotuloSituacao = (situation: TaskSituation, executionStatus: TaskExecutionStatus): string => {
    if (executionStatus !== "pendente") return TASK_EXECUTION_STATUS_LABELS[executionStatus];
    if (situation === "atrasada") return "Atrasada";
    if (situation === "tratada") return "Tratada";
    if (situation === "hoje") return "Hoje";
    if (situation === "proxima") return "Próxima";
    return "Pendente";
};

const getSituationTag = (
    situation: TaskSituation,
    executionStatus: TaskExecutionStatus,
) => {
    if (executionStatus !== "pendente") {
        return (
            <Tag color={TASK_EXECUTION_STATUS_COLORS[executionStatus]}>
                {TASK_EXECUTION_STATUS_LABELS[executionStatus]}
            </Tag>
        );
    }

    if (situation === "atrasada") return <Tag color="red">Atrasada</Tag>;
    if (situation === "tratada") return <Tag color="green">Tratada</Tag>;
    if (situation === "hoje") return <Tag color="blue">Hoje</Tag>;
    if (situation === "proxima") return <Tag color="gold">Próxima</Tag>;
    return <Tag>Pendente</Tag>;
};

export const InsightsActivitiesPage = () => {
    const [, setExecutionStatusRevision] = useState(0);
    const [periodDays, setPeriodDays] = useState<number>(30);
    const [typeFilter, setTypeFilter] = useState<string>(TODOS_OS_TIPOS);

    useEffect(() => {
        return subscribeTaskExecutionStatusUpdates(() => {
            setExecutionStatusRevision((previous) => previous + 1);
        });
    }, []);

    // O banco devolve só as tarefas do período escolhido (antes: todas as da
    // empresa). O recorte fino por data e tipo continua abaixo.
    const inicioDoPeriodo = useMemo(() => dayjs().subtract(periodDays, "day").toISOString(), [periodDays]);
    const { query: tarefasQuery } = useList<InsightTaskRecord>({
        resource: "tarefas",
        pagination: { mode: "off" },
        filters: [
            { field: "deleted_at", operator: "null", value: true },
            {
                operator: "or",
                value: [
                    { field: "data_vencimento", operator: "gte", value: inicioDoPeriodo },
                    { field: "created_at", operator: "gte", value: inicioDoPeriodo },
                ],
            },
        ],
        sorters: [{ field: "data_vencimento", order: "asc" }],
    });
    const tarefas = useMemo(() => tarefasQuery?.data?.data ?? [], [tarefasQuery?.data?.data]);

    // O filtro de tipo vem dos tipos da empresa (Configurações > Tipos de
    // atividade) e dos que aparecem nas tarefas. Antes era uma lista fixa
    // ("email" sem hífen): o "e-mail" gravado pela Agenda nunca era achado e
    // Reunião, Tarefa e Follow-up nem apareciam.
    const { query: tiposQuery } = useList<{ id: string; nome?: string | null }>({
        resource: "tipos_atividade",
        pagination: { mode: "off" },
        filters: [{ field: "ativo", operator: "eq", value: true }],
        sorters: [{ field: "ordem", order: "asc" }],
        meta: { select: "id,nome" },
        queryOptions: { retry: false },
    });
    const opcoesDeTipo = useMemo(
        () => [
            { value: TODOS_OS_TIPOS, label: "Todos os tipos" },
            ...opcoesTipoAtividade(tiposQuery?.data?.data ?? [], tarefas.map((task) => task.tipo)),
        ],
        [tiposQuery?.data?.data, tarefas],
    );
    const isLoading = Boolean(tarefasQuery?.isLoading);

    // Só os nomes dos clientes citados nas tarefas (antes: a base inteira de leads).
    const idsDosClientes = useMemo(() => tarefas.map((task) => task.cliente_id), [tarefas]);
    const clienteById = useNomesDeClientes(idsDosClientes);

    const filteredTasks = useMemo(() => {
        return tarefas.filter((task) => {
            const taskDate = task.data_vencimento || task.created_at;
            if (!isDateInLastDays(taskDate, periodDays)) {
                return false;
            }

            if (typeFilter !== TODOS_OS_TIPOS && chaveTipoAtividade(task.tipo) !== typeFilter) {
                return false;
            }

            return true;
        });
    }, [periodDays, tarefas, typeFilter]);

    const metrics = useMemo(() => {
        const now = dayjs();
        const overdue = filteredTasks.filter(
            (task) =>
                getTaskSituation(
                    task.data_vencimento,
                    now,
                    resolveTaskExecutionStatus(task),
                ) === "atrasada",
        ).length;
        const today = filteredTasks.filter(
            (task) =>
                getTaskSituation(
                    task.data_vencimento,
                    now,
                    resolveTaskExecutionStatus(task),
                ) === "hoje",
        ).length;
        const ehVisita = (task: InsightTaskRecord) => chaveTipoAtividade(task.tipo).startsWith("visita");
        const visits = filteredTasks.filter(ehVisita).length;
        // "N para hoje" no card de Visitas contava atividades de qualquer tipo.
        const visitsToday = filteredTasks.filter(
            (task) =>
                ehVisita(task) &&
                getTaskSituation(task.data_vencimento, now, resolveTaskExecutionStatus(task)) === "hoje",
        ).length;
        const calls = filteredTasks.filter((task) => chaveTipoAtividade(task.tipo) === "ligacao").length;
        const whatsapp = filteredTasks.filter((task) => chaveTipoAtividade(task.tipo) === "whatsapp").length;

        return {
            overdue,
            today,
            visits,
            visitsToday,
            calls,
            whatsapp,
            total: filteredTasks.length,
        };
    }, [filteredTasks]);

    if (isLoading) {
        return <Skeleton active />;
    }

    return (
        <div className="crm-insights-shell">
            <InsightsHeader
                icon={<CalendarOutlined />}
                title="Relatório de atividades"
                subtitle="Controle produtividade, SLA e ritmo de contatos do time comercial."
                extra={
                    <Space wrap>
                        <Select
                            value={periodDays}
                            options={PERIOD_OPTIONS}
                            onChange={(value) => setPeriodDays(value)}
                            style={{ width: 120 }}
                            aria-label="Período"
                        />
                        <Select
                            value={typeFilter}
                            options={opcoesDeTipo}
                            onChange={(value) => setTypeFilter(value)}
                            style={{ width: 170 }}
                            aria-label="Tipo de atividade"
                        />
                        <Button
                            icon={<DownloadOutlined />}
                            disabled={filteredTasks.length === 0}
                            onClick={() =>
                                exportRowsToCsv(
                                    "relatorio-atividades",
                                    // Datas no horário local (antes: ISO em UTC, 3h adiantado)
                                    // e tipo por extenso, como na tabela.
                                    filteredTasks.map((task) => {
                                        const executionStatus = resolveTaskExecutionStatus(task);
                                        return {
                                            vencimento: toSafeDayjs(task.data_vencimento)?.format("DD/MM/YYYY HH:mm") ?? "",
                                            atividade: task.titulo ?? "",
                                            tipo: rotuloTipoAtividade(task.tipo),
                                            cliente: task.cliente_id
                                                ? clienteById.get(String(task.cliente_id)) || CLIENTE_NAO_ENCONTRADO
                                                : "Sem cliente",
                                            responsavel: task.responsavel ?? "",
                                            situacao: rotuloSituacao(
                                                getTaskSituation(task.data_vencimento, dayjs(), executionStatus),
                                                executionStatus,
                                            ),
                                            concluida: task.concluido ? "sim" : "não",
                                            criada_em: toSafeDayjs(task.created_at)?.format("DD/MM/YYYY HH:mm") ?? "",
                                        };
                                    }),
                                )
                            }
                        >
                            Exportar CSV
                        </Button>
                    </Space>
                }
            />

            <IntroCard
                title="Produção de atividades em alta visibilidade"
                description="Veja onde há gargalo de execução e quais contatos aceleram fechamentos."
            />

            <Row gutter={[12, 12]}>
                <Col xs={24} md={12} xl={6}>
                    <StatCard
                        title="Total de atividades"
                        value={metrics.total}
                        prefix={<CheckCircleOutlined style={{ color: "#2563eb" }} />}
                        accentColor="#2563eb"
                        subtitle="Dentro dos filtros aplicados"
                    />
                </Col>
                <Col xs={24} md={12} xl={6}>
                    <StatCard
                        title="Pendências"
                        value={metrics.overdue}
                        prefix={<ClockCircleOutlined style={{ color: "#ef4444" }} />}
                        accentColor="#ef4444"
                        subtitle="Atividades atrasadas"
                        valueStyle={{ color: "#b91c1c" }}
                    />
                </Col>
                <Col xs={24} md={12} xl={6}>
                    <StatCard
                        title="Visitas"
                        value={metrics.visits}
                        prefix={<CalendarOutlined style={{ color: "#0f766e" }} />}
                        accentColor="#0f766e"
                        subtitle={`${metrics.visitsToday} para hoje`}
                    />
                </Col>
                <Col xs={24} md={12} xl={6}>
                    <StatCard
                        title="Contato ativo"
                        value={metrics.calls + metrics.whatsapp}
                        prefix={<MessageOutlined style={{ color: "#16a34a" }} />}
                        accentColor="#16a34a"
                        subtitle={`${contar(metrics.calls, "ligação", "ligações")} + ${metrics.whatsapp} WhatsApp`}
                    />
                </Col>
            </Row>

            <Card title="Detalhamento de atividades" style={{ marginTop: 12 }}>
                {filteredTasks.length === 0 ? (
                    <EmptyState
                        title="Nenhuma atividade encontrada"
                        description="Ajuste os filtros ou registre novas tarefas para alimentar o relatório."
                    />
                ) : (
                    <Table
                        rowKey={(record) => String(record.id)}
                        size="small"
                        pagination={{ pageSize: 12 }}
                        dataSource={filteredTasks}
                        columns={[
                            {
                                title: "Data",
                                className: "crm-nowrap",
                                dataIndex: "data_vencimento",
                                width: 140,
                                render: (value?: string | null) =>
                                    toSafeDayjs(value)?.format("DD/MM/YYYY HH:mm") || "-",
                            },
                            {
                                title: "Atividade",
                                dataIndex: "titulo",
                                render: (value?: string | null) => (
                                    <Typography.Text strong>{value || "Sem título"}</Typography.Text>
                                ),
                            },
                            {
                                title: "Tipo",
                                dataIndex: "tipo",
                                width: 120,
                                render: (value?: string | null) => (
                                    <Tag color={getTypeTagColor(value)}>
                                        {chaveTipoAtividade(value) === "ligacao" ? (
                                            <PhoneOutlined />
                                        ) : chaveTipoAtividade(value) === "whatsapp" ? (
                                            <MessageOutlined />
                                        ) : null}{" "}
                                        {rotuloTipoAtividade(value)}
                                    </Tag>
                                ),
                            },
                            {
                                title: "Cliente",
                                width: 200,
                                render: (_, record: InsightTaskRecord) =>
                                    record.cliente_id
                                        ? clienteById.get(String(record.cliente_id)) ||
                                          CLIENTE_NAO_ENCONTRADO
                                        : "Sem cliente",
                            },
                            {
                                title: "Status",
                                width: 110,
                                render: (_, record: InsightTaskRecord) => {
                                    const executionStatus = resolveTaskExecutionStatus(
                                        record,
                                    );
                                    return getSituationTag(
                                        getTaskSituation(
                                            record.data_vencimento,
                                            dayjs(),
                                            executionStatus,
                                        ),
                                        executionStatus,
                                    );
                                },
                            },
                        ]}
                    />
                )}
            </Card>
        </div>
    );
};
