import {
    DollarCircleOutlined,
    DownloadOutlined,
    ExperimentOutlined,
    LineChartOutlined,
    RiseOutlined,
    WalletOutlined,
} from "@ant-design/icons";
import { useList } from "@refinedev/core";
import { Col, InputNumber, Row, Select, Skeleton, Space, Table, Typography } from "antd";
import dayjs from "dayjs";
import { useEffect, useMemo, useState } from "react";
import { useTenant } from "../../contexts/tenant";
import { Button, Card, StatCard } from "../../components/ui";
import { exportRowsToCsv } from "../../lib/exportCsv";
import { contar, formatCurrencyBRL, formatPercentBR } from "../../lib/formatters";
import {
    COLUNAS_INSIGHT_CLIENTE,
    buildOwnerPerformance,
    isDateInLastDays,
    type InsightClienteRecord,
    type InsightTaskRecord,
} from "../../lib/insights";
import { classificarDesfecho, indexarEtapas, valorDoLead, type EtapaFunil } from "../../lib/pipelineMetrics";
import { InsightsHeader, IntroCard } from "./shared";

const PERIOD_OPTIONS = [
    { label: "30 dias", value: 30 },
    { label: "90 dias", value: 90 },
    { label: "180 dias", value: 180 },
];

const CUSTOS_PADRAO = { lead: 85, atividade: 18 };

type CustosRoi = { lead: number; atividade: number };

const lerCustos = (chave: string): CustosRoi => {
    try {
        const salvo = JSON.parse(window.localStorage.getItem(chave) ?? "null") as Partial<CustosRoi> | null;
        const valido = (v: unknown, padrao: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : padrao);
        return { lead: valido(salvo?.lead, CUSTOS_PADRAO.lead), atividade: valido(salvo?.atividade, CUSTOS_PADRAO.atividade) };
    } catch {
        return CUSTOS_PADRAO;
    }
};

export const InsightsROIPage = () => {
    const { tenantId } = useTenant();
    const [periodDays, setPeriodDays] = useState<number>(90);
    // Os custos ficam salvos por empresa neste navegador: antes voltavam a
    // R$ 85 / R$ 18 a cada visita e o gerente redigitava os dele.
    const chaveCustos = `crm_roi_custos_${tenantId || "default"}`;
    const [custos, setCustos] = useState<CustosRoi>(() => lerCustos(chaveCustos));
    useEffect(() => setCustos(lerCustos(chaveCustos)), [chaveCustos]);
    const salvarCustos = (novos: Partial<CustosRoi>) => {
        setCustos((atuais) => {
            const proximos = { ...atuais, ...novos };
            try {
                window.localStorage.setItem(chaveCustos, JSON.stringify(proximos));
            } catch {
                // navegador sem armazenamento: vale só nesta visita
            }
            return proximos;
        });
    };
    const costPerLead = custos.lead;
    const costPerActivity = custos.atividade;

    // O banco devolve só o período escolhido (antes: todos os leads e todas
    // as tarefas da empresa, filtrados no navegador). O recorte fino por
    // data continua abaixo, com a mesma regra de sempre.
    const inicioDoPeriodo = useMemo(() => dayjs().subtract(periodDays, "day").toISOString(), [periodDays]);
    const { query: clientesQuery } = useList<InsightClienteRecord>({
        resource: "clientes",
        pagination: { mode: "off" },
        filters: [{ field: "created_at", operator: "gte", value: inicioDoPeriodo }],
        meta: { select: COLUNAS_INSIGHT_CLIENTE },
    });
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
        meta: { select: "id,data_vencimento,created_at" },
    });
    const { query: stagesQuery } = useList<EtapaFunil & { id: string | number }>({
        resource: "pipeline_stages",
        pagination: { mode: "off" },
        queryOptions: { retry: false },
    });

    const clientes = useMemo(() => clientesQuery?.data?.data ?? [], [clientesQuery?.data?.data]);
    const tarefas = useMemo(() => tarefasQuery?.data?.data ?? [], [tarefasQuery?.data?.data]);
    const etapasPorId = useMemo(() => indexarEtapas(stagesQuery?.data?.data), [stagesQuery?.data?.data]);

    const isLoading = Boolean(clientesQuery?.isLoading || tarefasQuery?.isLoading);

    const roi = useMemo(() => {
        const clientesPeriodo = clientes.filter((cliente) =>
            isDateInLastDays(cliente.created_at, periodDays),
        );
        const tarefasPeriodo = tarefas.filter((task) =>
            isDateInLastDays(task.data_vencimento || task.created_at, periodDays),
        );

        const ganhos = clientesPeriodo.filter(
            (cliente) => classificarDesfecho(cliente, etapasPorId) === "ganho",
        );
        const ganhosValor = ganhos.reduce((acc, cliente) => acc + valorDoLead(cliente), 0);
        const investimento = clientesPeriodo.length * costPerLead + tarefasPeriodo.length * costPerActivity;
        const lucro = ganhosValor - investimento;
        const roiPercent = investimento > 0 ? (lucro / investimento) * 100 : 0;
        const cobertura = investimento > 0 ? (ganhosValor / investimento) * 100 : 0;
        const retornoMedio = ganhos.length > 0 ? ganhosValor / ganhos.length : 0;

        return {
            clientesPeriodo,
            tarefasPeriodo,
            ganhosValor,
            investimento,
            lucro,
            roiPercent,
            cobertura,
            retornoMedio,
        };
    }, [clientes, etapasPorId, tarefas, periodDays, costPerLead, costPerActivity]);

    const ownerBreakdown = useMemo(() => {
        const clientesPeriodo = clientes.filter((cliente) =>
            isDateInLastDays(cliente.created_at, periodDays),
        );

        return buildOwnerPerformance(clientesPeriodo, etapasPorId).map((owner) => {
            const investimentoOwner = owner.total * costPerLead;
            // Retorno = só o que foi GANHO. Antes somava a carteira inteira do
            // consultor (abertos e perdidos) e o ROI por consultor saía inflado.
            const retornoOwner = owner.valorGanho;
            const lucroOwner = retornoOwner - investimentoOwner;
            const roiOwner = investimentoOwner > 0 ? (lucroOwner / investimentoOwner) * 100 : 0;

            return {
                owner: owner.owner,
                investimento: investimentoOwner,
                retorno: retornoOwner,
                lucro: lucroOwner,
                roi: roiOwner,
            };
        });
    }, [clientes, etapasPorId, periodDays, costPerLead]);

    if (isLoading) {
        return <Skeleton active />;
    }

    return (
        <div className="crm-insights-shell">
            <InsightsHeader
                icon={<LineChartOutlined />}
                title="ROI Comercial"
                subtitle="Modelo de retorno baseado no volume de leads e esforço operacional."
                extra={
                    <Space wrap>
                        <Select
                            value={periodDays}
                            options={PERIOD_OPTIONS}
                            onChange={(value) => setPeriodDays(value)}
                            style={{ width: 130 }}
                            aria-label="Período"
                        />
                        <InputNumber
                            value={costPerLead}
                            min={0}
                            step={5}
                            addonBefore="Custo por lead"
                            prefix="R$"
                            aria-label="Custo por lead, em reais"
                            onChange={(value) => salvarCustos({ lead: Number(value || 0) })}
                            style={{ width: 230 }}
                        />
                        <InputNumber
                            value={costPerActivity}
                            min={0}
                            step={1}
                            addonBefore="Custo por atividade"
                            prefix="R$"
                            aria-label="Custo por atividade, em reais"
                            onChange={(value) => salvarCustos({ atividade: Number(value || 0) })}
                            style={{ width: 256 }}
                        />
                        <Button
                            icon={<DownloadOutlined />}
                            disabled={ownerBreakdown.length === 0}
                            onClick={() =>
                                exportRowsToCsv(
                                    "roi-comercial",
                                    ownerBreakdown.map((linha) => ({
                                        responsavel: linha.owner,
                                        investimento: linha.investimento,
                                        retorno: linha.retorno,
                                        lucro: linha.lucro,
                                        roi_pct: linha.roi,
                                    })),
                                )
                            }
                        >
                            Exportar CSV
                        </Button>
                    </Space>
                }
            />

            <IntroCard
                title="ROI orientado por dados do CRM"
                description="Ajuste o custo por lead e por atividade para simular diferentes cenários de operação."
            />

            <Row gutter={[12, 12]}>
                <Col xs={24} md={12} xl={6}>
                    <StatCard
                        title="Investimento estimado"
                        value={formatCurrencyBRL(roi.investimento, "R$ 0,00")}
                        prefix={<WalletOutlined style={{ color: "#334155" }} />}
                        accentColor="#64748b"
                        valueStyle={{ color: "#334155" }}
                        subtitle={`${contar(roi.clientesPeriodo.length, "lead", "leads")} e ${contar(roi.tarefasPeriodo.length, "atividade", "atividades")}`}
                    />
                </Col>
                <Col xs={24} md={12} xl={6}>
                    <StatCard
                        title="Retorno bruto"
                        value={formatCurrencyBRL(roi.ganhosValor, "R$ 0,00")}
                        prefix={<DollarCircleOutlined style={{ color: "#16a34a" }} />}
                        accentColor="#16a34a"
                        valueStyle={{ color: "#166534" }}
                        subtitle="Valor ganho no período (leads criados no período)"
                    />
                </Col>
                <Col xs={24} md={12} xl={6}>
                    <StatCard
                        title="ROI"
                        value={Number(roi.roiPercent.toFixed(1))}
                        suffix="%"
                        prefix={<RiseOutlined style={{ color: "#2563eb" }} />}
                        accentColor="#2563eb"
                        valueStyle={{ color: roi.roiPercent >= 0 ? "#1d4ed8" : "#b91c1c" }}
                        subtitle={roi.roiPercent >= 0 ? "Operação positiva" : "Ajustar custo de aquisição"}
                    />
                </Col>
                <Col xs={24} md={12} xl={6}>
                    <StatCard
                        title="Retorno médio por ganho"
                        value={formatCurrencyBRL(roi.retornoMedio, "R$ 0,00")}
                        prefix={<ExperimentOutlined style={{ color: "#f97316" }} />}
                        accentColor="#f97316"
                        valueStyle={{ color: "#c2410c" }}
                        subtitle={`Cobertura ${formatPercentBR(roi.cobertura)}%`}
                    />
                </Col>
            </Row>

            <Row gutter={[12, 12]} style={{ marginTop: 12 }}>
                <Col xs={24} xl={10}>
                    <Card title="Fórmula aplicada">
                        <Typography.Paragraph>
                            <Typography.Text strong>Investimento:</Typography.Text> Leads no período
                            x custo por lead + atividades x custo por atividade.
                        </Typography.Paragraph>
                        <Typography.Paragraph>
                            <Typography.Text strong>ROI:</Typography.Text> (Retorno bruto -
                            investimento) / investimento.
                        </Typography.Paragraph>
                        <Typography.Paragraph>
                            <Typography.Text strong>Lucro estimado:</Typography.Text>{" "}
                            {formatCurrencyBRL(roi.lucro, "R$ 0,00")}
                        </Typography.Paragraph>
                        <Typography.Paragraph type="secondary" style={{ marginBottom: 0, fontSize: 12 }}>
                            Por consultor, o investimento conta só os leads dele × custo por lead. Os custos
                            ficam salvos neste navegador.
                        </Typography.Paragraph>
                    </Card>
                </Col>
                <Col xs={24} xl={14}>
                    <Card title="ROI por consultor">
                        <Table
                            size="small"
                            rowKey={(record) => record.owner}
                            pagination={{ pageSize: 6, hideOnSinglePage: true }}
                            dataSource={ownerBreakdown}
                            columns={[
                                {
                                    title: "Consultor",
                                    dataIndex: "owner",
                                    render: (value: string) => (
                                        <Typography.Text strong>{value}</Typography.Text>
                                    ),
                                },
                                {
                                    title: "Investimento",
                                    className: "crm-nowrap",
                                    dataIndex: "investimento",
                                    render: (value: number) => formatCurrencyBRL(value, "R$ 0,00"),
                                },
                                {
                                    title: "Retorno",
                                    className: "crm-nowrap",
                                    dataIndex: "retorno",
                                    render: (value: number) => formatCurrencyBRL(value, "R$ 0,00"),
                                },
                                {
                                    title: "ROI",
                                    className: "crm-nowrap",
                                    dataIndex: "roi",
                                    render: (value: number) => (
                                        <Typography.Text
                                            style={{
                                                color: value >= 0 ? "#166534" : "#b91c1c",
                                                fontWeight: 700,
                                            }}
                                        >
                                            {formatPercentBR(value)}%
                                        </Typography.Text>
                                    ),
                                },
                            ]}
                        />
                    </Card>
                </Col>
            </Row>
        </div>
    );
};
