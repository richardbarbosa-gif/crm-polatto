import {
    CopyOutlined,
    EnvironmentOutlined,
    ReloadOutlined,
    TeamOutlined,
} from "@ant-design/icons";
import { Alert, Input, Select, Space, Table, Tooltip, Typography, message } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import {
    Button,
    Card,
    EmptyState,
    SkeletonCard,
    SkeletonRow,
    StatCard,
} from "../../components/ui";
import { matchesLeadOwner, useCrmAccess } from "../../hooks/useCrmAccess";
import {
    formatCurrencyBRL,
    formatDateBR,
    normalizeText,
} from "../../lib/formatters";
import { dataDeDecisao } from "../../lib/insights";
import { buscarTodasAsLinhas } from "../../lib/dataProviderPaginado";
import { semAcento } from "../../lib/buscaSemAcento";
import { textoIndicaPerda, valorDoLead } from "../../lib/pipelineMetrics";
import { supabaseClient } from "../../utility";

type ClienteBaseRecord = {
    id: number | string;
    nome?: string | null;
    telefone?: string | null;
    email?: string | null;
    endereco_instalacao?: string | null;
    numero?: string | null;
    cep?: string | null;
    conta_energia_media?: number | string | null;
    responsavel?: string | null;
    status?: string | null;
    created_at?: string | null;
    data_fechamento?: string | null;
    valor?: number | string | null;
    stage_id?: string | number | null;
};

const PERIOD_OPTIONS = [
    { label: "Todo o período", value: 0 },
    { label: "7 dias", value: 7 },
    { label: "30 dias", value: 30 },
    { label: "90 dias", value: 90 },
];

export const BaseClientesPage = () => {
    const navigate = useNavigate();
    const { canViewAllLeads, isLoadingAccess, ownerCandidatesNormalized, ownerDisplayName } =
        useCrmAccess();
    const [clientesFechados, setClientesFechados] = useState<ClienteBaseRecord[]>([]);
    const [isLoading, setIsLoading] = useState<boolean>(true);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [searchText, setSearchText] = useState("");
    const [responsavelFiltro, setResponsavelFiltro] = useState<string | undefined>(
        undefined,
    );
    const [periodoDias, setPeriodoDias] = useState<number>(0);

    const fetchClientesFechados = useCallback(async () => {
        setIsLoading(true);
        setErrorMessage(null);

        try {
            // Etapas marcadas como ganho (podem não ter "fechado" no nome).
            const { data: etapas, error: erroEtapas } = await supabaseClient
                .from("pipeline_stages")
                .select("id,nome,ganho")
                .eq("ganho", true);
            // Sem as etapas de ganho o filtro abaixo deixaria de fora clientes
            // fechados em etapa de outro nome: melhor avisar do que listar pela metade.
            if (erroEtapas) throw erroEtapas;
            const etapasGanho = (etapas ?? []) as Array<{ id: string | number; nome?: string | null }>;
            const idsGanho = etapasGanho.map((e) => String(e.id));
            // Nome atual da etapa (o status gravado fica velho se a etapa for renomeada).
            const nomeDaEtapa = new Map(etapasGanho.map((e) => [String(e.id), e.nome ?? null]));
            const filtroGanho = [
                "status.ilike.%fechado%",
                "status.ilike.%ganho%",
                ...(idsGanho.length ? [`stage_id.in.(${idsGanho.join(",")})`] : []),
            ].join(",");

            // Todas as páginas: sem range o Supabase devolvia só as 1000 primeiras.
            const registros = await buscarTodasAsLinhas<ClienteBaseRecord>((inicio, fim) =>
                supabaseClient
                    .from("clientes")
                    .select(
                        "id,nome,telefone,email,endereco_instalacao,numero,cep,valor,conta_energia_media,responsavel,status,stage_id,created_at,data_fechamento",
                    )
                    .or(filtroGanho)
                    .order("created_at", { ascending: false })
                    .order("id", { ascending: true })
                    .range(inicio, fim)
                    // Colunas de view vêm todas como "pode ser nulo" nos tipos
                    // gerados; o formato real é o de ClienteBaseRecord.
                    .returns<ClienteBaseRecord[]>(),
            );

            // Antes o filtro final exigia status EXATAMENTE "fechado": clientes
            // em etapas como "Ganho" ou "Venda fechada" vinham do banco e eram
            // descartados aqui — nunca apareciam na base de clientes.
            setClientesFechados(
                registros
                    .filter((record) => !textoIndicaPerda(record.status))
                    .map((record) => ({
                        ...record,
                        status: (record.stage_id != null ? nomeDaEtapa.get(String(record.stage_id)) : null) ?? record.status,
                    })),
            );
        } catch (error: unknown) {
            setClientesFechados([]);
            setErrorMessage((error as { message?: string })?.message || "Falha ao carregar a base de clientes.");
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchClientesFechados();
    }, [fetchClientesFechados]);

    const responsaveisDisponiveis = useMemo(() => {
        const valores = new Set<string>();
        clientesFechados.forEach((cliente) => {
            if (cliente.responsavel) {
                valores.add(cliente.responsavel);
            }
        });
        return Array.from(valores).sort((a, b) => a.localeCompare(b));
    }, [clientesFechados]);

    const clientesFiltrados = useMemo(() => {
        // Sem acento, como as demais buscas do CRM: "joao" acha "João".
        const texto = semAcento(normalizeText(searchText));
        const now = Date.now();
        const oneDayMs = 24 * 60 * 60 * 1000;

        return clientesFechados.filter((cliente) => {
            if (!canViewAllLeads && !matchesLeadOwner(cliente.responsavel, ownerCandidatesNormalized)) {
                return false;
            }

            if (responsavelFiltro && cliente.responsavel !== responsavelFiltro) {
                return false;
            }

            // Período pela data em que o negócio foi ganho (antes: criação do lead).
            if (periodoDias > 0 && dataDeDecisao(cliente)) {
                const createdAt = new Date(String(dataDeDecisao(cliente))).getTime();
                if (!Number.isNaN(createdAt)) {
                    const diffDays = (now - createdAt) / oneDayMs;
                    if (diffDays > periodoDias) {
                        return false;
                    }
                }
            }

            if (!texto) {
                return true;
            }

            return [cliente.nome, cliente.telefone, cliente.email].some((value) =>
                semAcento(normalizeText(value)).includes(texto),
            );
        });
    }, [
        canViewAllLeads,
        clientesFechados,
        ownerCandidatesNormalized,
        periodoDias,
        responsavelFiltro,
        searchText,
    ]);

    const hasValorField = useMemo(() => {
        return clientesFiltrados.some((item) =>
            Object.prototype.hasOwnProperty.call(item, "conta_energia_media") || Object.prototype.hasOwnProperty.call(item, "valor"),
        );
    }, [clientesFiltrados]);

    const totalReceita = useMemo(() => {
        if (!hasValorField) {
            return null;
        }

        return clientesFiltrados.reduce((acc, curr) => {
            return acc + valorDoLead(curr);
        }, 0);
    }, [clientesFiltrados, hasValorField]);

    const ticketMedio = useMemo(() => {
        if (!hasValorField || clientesFiltrados.length === 0 || totalReceita === null) {
            return null;
        }

        return totalReceita / clientesFiltrados.length;
    }, [clientesFiltrados.length, hasValorField, totalReceita]);

    const handleCopyContato = async (record: ClienteBaseRecord) => {
        const contato = [record.telefone, record.email].filter(Boolean).join(" | ");
        if (!contato) {
            message.warning("Cliente sem contato para copiar.");
            return;
        }

        if (!navigator?.clipboard) {
            message.error("Área de transferência indisponível neste navegador.");
            return;
        }

        try {
            await navigator.clipboard.writeText(contato);
            message.success("Contato copiado.");
        } catch {
            message.error("Não foi possível copiar o contato.");
        }
    };

    const abrirNoMapa = (record: ClienteBaseRecord) => {
        if (!record.endereco_instalacao) {
            return;
        }

        const endereco = [
            record.endereco_instalacao,
            record.numero ? `N ${record.numero}` : "",
            record.cep ? `CEP ${record.cep}` : "",
        ]
            .filter(Boolean)
            .join(", ");
        const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
            endereco,
        )}`;
        window.open(mapUrl, "_blank", "noopener,noreferrer");
    };

    const columns: ColumnsType<ClienteBaseRecord> = [
        {
            title: "Cliente",
            dataIndex: "nome",
            key: "nome",
            render: (_, record) => (
                <div>
                    <Typography.Text strong style={{ color: "var(--crm-ink-900)" }}>
                        {record.nome || "-"}
                    </Typography.Text>
                    <div style={{ marginTop: 2 }}>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {record.status || "Fechado"}
                        </Typography.Text>
                    </div>
                </div>
            ),
        },
        {
            title: "Contato",
            className: "crm-nowrap",
            key: "contato",
            render: (_, record) => (
                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <Typography.Text>{record.telefone || "-"}</Typography.Text>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {record.email || "-"}
                    </Typography.Text>
                </div>
            ),
        },
        {
            title: "Cidade / Endereço",
            dataIndex: "endereco_instalacao",
            key: "endereco_instalacao",
            render: (value) => value || "-",
        },
        {
            title: "Valor",
            className: "crm-nowrap",
            key: "valor",
            render: (_: unknown, record: ClienteBaseRecord) =>
                formatCurrencyBRL(valorDoLead(record), "--"),
        },
        {
            title: "Responsável",
            dataIndex: "responsavel",
            key: "responsavel",
            render: (value) => value || "-",
        },
        {
            // Mesma data do filtro de período: quando o negócio foi ganho
            // (antes a coluna mostrava a criação do lead e não batia com o filtro).
            title: "Cliente desde",
            className: "crm-nowrap",
            key: "data_fechamento",
            render: (_: unknown, record: ClienteBaseRecord) => formatDateBR(dataDeDecisao(record), "-"),
        },
        {
            title: "Ações",
            key: "acoes",
            className: "crm-nowrap",
            // Fixa à direita: em notebook (1366 px) e no celular a tabela rola
            // para o lado e as ações ficavam escondidas. Ação principal com
            // texto; mapa e copiar só com ícone (como em Organizações).
            fixed: "right",
            width: 196,
            render: (_, record) => (
                <Space size={4} className="crm-base-table-actions">
                    <Button size="small" onClick={() => navigate(`/clientes/show/${record.id}`)}>
                        Ver detalhes
                    </Button>
                    <Tooltip title={record.endereco_instalacao ? "Abrir no mapa" : "Sem endereço cadastrado"}>
                        <Button
                            size="small"
                            icon={<EnvironmentOutlined />}
                            aria-label="Abrir no mapa"
                            onClick={() => abrirNoMapa(record)}
                            disabled={!record.endereco_instalacao}
                        />
                    </Tooltip>
                    <Tooltip title="Copiar contato">
                        <Button
                            size="small"
                            icon={<CopyOutlined />}
                            aria-label="Copiar contato"
                            onClick={() => handleCopyContato(record)}
                        />
                    </Tooltip>
                </Space>
            ),
        },
    ];

    if (isLoading || isLoadingAccess) {
        return (
            <div className="crm-page-shell">
                <SkeletonCard cards={3} />
                <Card style={{ marginTop: 16 }}>
                    <SkeletonRow rows={8} />
                </Card>
            </div>
        );
    }

    return (
        <div className="crm-page-shell">
            <div className="crm-page-header">
                <div>
                    <Typography.Title level={2} className="crm-page-header-title">
                        <TeamOutlined />
                        Base de Clientes
                    </Typography.Title>
                    <Typography.Text className="crm-page-header-subtitle">
                        Carteira de clientes com oportunidades fechadas e histórico de contato.
                    </Typography.Text>
                    {!canViewAllLeads ? (
                        <div>
                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                Visão restrita para {ownerDisplayName}
                            </Typography.Text>
                        </div>
                    ) : null}
                </div>
                <Button type="primary" onClick={() => navigate("/clientes")}>
                    Ir para Oportunidades
                </Button>
            </div>

            <div className="crm-kpi-grid">
                <StatCard
                    title="Total de clientes"
                    value={clientesFiltrados.length}
                    accentColor="#3182ce"
                    subtitle="Base filtrada"
                />
                <StatCard
                    title="Receita total"
                    value={totalReceita === null ? "--" : formatCurrencyBRL(totalReceita, "--")}
                    accentColor="#38a169"
                    subtitle="Soma dos clientes listados"
                />
                <StatCard
                    title="Ticket médio"
                    value={ticketMedio === null ? "--" : formatCurrencyBRL(ticketMedio, "--")}
                    accentColor="#ed8936"
                    subtitle="Receita média por cliente"
                />
            </div>

            <Card className="crm-card">
                <div className="crm-toolbar">
                    <Input.Search
                        placeholder="Buscar por nome, telefone ou e-mail"
                        value={searchText}
                        onChange={(event) => setSearchText(event.target.value)}
                        allowClear
                        style={{ width: 360, maxWidth: "100%" }}
                    />
                    <div className="crm-toolbar-group">
                        <Select
                            placeholder="Responsável"
                            allowClear
                            style={{ width: 200 }}
                            value={responsavelFiltro}
                            onChange={(value) => setResponsavelFiltro(value)}
                            options={responsaveisDisponiveis.map((responsavel) => ({
                                label: responsavel,
                                value: responsavel,
                            }))}
                            disabled={responsaveisDisponiveis.length === 0}
                        />
                        <Select
                            aria-label="Período"
                            style={{ width: 170 }}
                            popupMatchSelectWidth={false}
                            value={periodoDias}
                            onChange={(value) => setPeriodoDias(value)}
                            options={PERIOD_OPTIONS}
                        />
                    </div>
                </div>
            </Card>

            {errorMessage ? (
                <Alert
                    type="error"
                    showIcon
                    message="Não foi possível carregar a base de clientes."
                    description={errorMessage}
                    action={
                        <Button
                            size="small"
                            icon={<ReloadOutlined />}
                            onClick={() => fetchClientesFechados()}
                        >
                            Tentar novamente
                        </Button>
                    }
                />
            ) : null}

            {!errorMessage && clientesFiltrados.length === 0 ? (
                <EmptyState
                    title="Nenhum cliente fechado encontrado"
                    description="Ajuste os filtros ou avance oportunidades para Fechado."
                    actionLabel="Ir para Oportunidades"
                    onAction={() => navigate("/clientes")}
                    icon={<TeamOutlined />}
                />
            ) : null}

            {!errorMessage && clientesFiltrados.length > 0 ? (
                <Card className="crm-card">
                    <Table
                        rowKey="id"
                        dataSource={clientesFiltrados}
                        columns={columns}
                        pagination={{ pageSize: 10, showSizeChanger: false }}
                        scroll={{ x: 980 }}
                    />
                </Card>
            ) : null}
        </div>
    );
};
