import {
    ContactsOutlined,
    DeleteOutlined,
    DownloadOutlined,
    EditOutlined,
    MoreOutlined,
    PlusOutlined,
    SafetyOutlined,
} from "@ant-design/icons";
import { useCreate, useList, useUpdate } from "@refinedev/core";
import {
    Dropdown,
    Form,
    Input,
    Modal,
    Select,
    Skeleton,
    Space,
    Table,
    Tag,
    Typography,
    message,
} from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, EmptyState, RecursoIndisponivel } from "../../components/ui";
import { useTenant } from "../../contexts/tenant";
import { useCrmAccess } from "../../hooks/useCrmAccess";
import { contar, formatCpfCnpj, formatDateBR } from "../../lib/formatters";
import { useBuscaNoServidor } from "../../hooks/useBuscaNoServidor";
import { exibirTelefone, formatarTelefoneBR, regraCpfCnpj, validarTelefone } from "../../lib/documentos";
import { CAMPO_BUSCA_SEM_ACENTO } from "../../lib/buscaSemAcento";
import { montarFiltroDuplicata } from "../../lib/duplicatas";
import { getSupabaseErrorMessage, isSupabaseMissingRelation } from "../../lib/supabaseErrors";
import type { OrganizacaoRecord, PessoaRecord } from "../../types/db";
import { supabaseClient } from "../../utility";
import { CustomFieldsForm } from "../../components/custom-fields";
import { dadosExtrasParaFormulario } from "../../lib/camposCustomizados";
import { extrairDadosExtras, useCustomFields } from "../../hooks/useCustomFields";

const { Title, Text } = Typography;

type PessoaFormValues = {
    nome: string;
    email?: string;
    ddi?: string;
    telefone?: string;
    cpf?: string;
    cargo?: string;
    organizacao_id?: string;
    /** Valores dos campos customizados do tenant (jsonb) */
    dados_extras?: Record<string, NonNullable<unknown>>;
};

const DDI_OPTIONS = [
    { value: "+55", label: "+55" },
    { value: "+1", label: "+1" },
    { value: "+351", label: "+351" },
];

const baixarJson = (nomeArquivo: string, conteudo: unknown) => {
    const blob = new Blob([JSON.stringify(conteudo, null, 2)], {
        type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = nomeArquivo;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
};

const TAMANHO_DA_PAGINA = 12;

/** Telefone do Brasil gravado sempre como (11) 91234-5678; de outro país, como digitado. */
const telefoneNoPadrao = (telefone?: string | null, ddi?: string | null): string | null => {
    const valor = (telefone ?? "").trim();
    if (!valor) return null;
    return (ddi || "+55") === "+55" ? formatarTelefoneBR(valor) : valor;
};
/** O seletor de organização mostra os primeiros resultados; o resto aparece ao digitar. */
const LIMITE_DO_SELETOR = 30;

export const PessoasPage = () => {
    const { tenantId } = useTenant();
    const { canDeleteRecords, podeExcluir } = useCrmAccess();
    const { campos: camposCustomizados } = useCustomFields("pessoa");

    const [busca, setBusca] = useState("");
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editando, setEditando] = useState<PessoaRecord | null>(null);
    const [form] = Form.useForm<PessoaFormValues>();

    // Paginação e busca no banco: a tela recebe só a página exibida (antes
    // baixava todos os contatos e todas as organizações da empresa).
    const [pagina, setPagina] = useState(1);
    const { termo, filtros: filtrosDaBusca } = useBuscaNoServidor(busca);
    useEffect(() => setPagina(1), [termo]);

    const { query } = useList<PessoaRecord>({
        resource: "pessoas",
        pagination: { currentPage: pagina, pageSize: TAMANHO_DA_PAGINA },
        filters: [{ field: "deleted_at", operator: "null", value: true }, ...filtrosDaBusca],
        sorters: [{ field: "created_at", order: "desc" }],
    });

    // Organizações: (1) as citadas na página exibida, para mostrar o nome na
    // tabela; (2) as que casam com o que foi digitado no seletor do formulário.
    const idsDasOrganizacoes = useMemo(
        () => [
            ...new Set(
                [...((query?.data?.data as PessoaRecord[]) || []).map((p) => p?.organizacao_id), editando?.organizacao_id]
                    .filter((id): id is string => Boolean(id))
                    .map(String),
            ),
        ],
        [query?.data?.data, editando?.organizacao_id],
    );
    const { query: organizacoesDaPaginaQuery } = useList<OrganizacaoRecord>({
        resource: "organizacoes",
        pagination: { mode: "off" },
        filters: [{ field: "id", operator: "in", value: idsDasOrganizacoes }],
        meta: { select: "id,nome_fantasia,razao_social" },
        queryOptions: { enabled: idsDasOrganizacoes.length > 0 },
    });

    const [buscaOrganizacao, setBuscaOrganizacao] = useState("");
    const { filtros: filtrosDaOrganizacao } = useBuscaNoServidor(buscaOrganizacao);
    const { query: organizacoesQuery } = useList<OrganizacaoRecord>({
        resource: "organizacoes",
        pagination: { currentPage: 1, pageSize: LIMITE_DO_SELETOR },
        filters: [{ field: "deleted_at", operator: "null", value: true }, ...filtrosDaOrganizacao],
        sorters: [{ field: "nome_fantasia", order: "asc" }],
        meta: { select: "id,nome_fantasia,razao_social" },
        queryOptions: { enabled: isModalOpen },
    });

    const { mutateAsync: createPessoa } = useCreate();
    const { mutateAsync: updatePessoa } = useUpdate();
    const [isSaving, setIsSaving] = useState(false);
    const salvandoRef = useRef(false);

    const pessoas = useMemo(
        () => ((query?.data?.data as PessoaRecord[]) || []).filter(Boolean),
        [query?.data?.data],
    );

    const organizacoesPorId = useMemo(() => {
        const mapa = new Map<string, OrganizacaoRecord>();
        ((organizacoesDaPaginaQuery?.data?.data as OrganizacaoRecord[]) || []).forEach((org) => {
            if (org?.id) mapa.set(String(org.id), org);
        });
        return mapa;
    }, [organizacoesDaPaginaQuery?.data?.data]);

    // Opções do seletor: o resultado da busca + a organização já vinculada ao
    // contato em edição (ela pode não estar entre os primeiros resultados).
    const organizacaoOptions = useMemo(() => {
        const opcoes = new Map<string, OrganizacaoRecord>();
        const atual = editando?.organizacao_id ? organizacoesPorId.get(String(editando.organizacao_id)) : undefined;
        if (atual?.id) opcoes.set(String(atual.id), atual);
        ((organizacoesQuery?.data?.data as OrganizacaoRecord[]) || []).forEach((org) => {
            if (org?.id) opcoes.set(String(org.id), org);
        });
        return Array.from(opcoes.values()).map((org) => ({
            value: String(org.id),
            label: org.nome_fantasia || org.razao_social || "Sem nome",
        }));
    }, [editando?.organizacao_id, organizacoesPorId, organizacoesQuery?.data?.data]);

    const totalNoBanco = query?.data?.total ?? pessoas.length;

    const tabelaAusente = isSupabaseMissingRelation(query?.error);

    const abrirCriacao = () => {
        setEditando(null);
        form.resetFields();
        form.setFieldValue("ddi", "+55");
        setIsModalOpen(true);
    };

    const abrirEdicao = (pessoa: PessoaRecord) => {
        setEditando(pessoa);
        form.setFieldsValue({
            nome: pessoa.nome || "",
            email: pessoa.email || undefined,
            ddi: pessoa.ddi || "+55",
            telefone: pessoa.telefone || undefined,
            cpf: pessoa.cpf ? formatCpfCnpj(pessoa.cpf) : undefined,
            cargo: pessoa.cargo || undefined,
            organizacao_id: pessoa.organizacao_id || undefined,
            dados_extras: dadosExtrasParaFormulario(
                pessoa.dados_extras as Record<string, unknown> | undefined,
                camposCustomizados,
            ),
        });
        setIsModalOpen(true);
        // LGPD: registra o acesso ao dado pessoal (fire-and-forget)
        void supabaseClient
            .rpc("log_acesso_titular", { p_pessoa_id: pessoa.id, p_contexto: "edicao_pessoa" })
            .then(undefined, () => undefined);
    };

    /** Avisa (sem bloquear) quando já existe contato com o mesmo CPF, e-mail ou telefone. */
    const confirmarSeDuplicado = async (values: PessoaFormValues): Promise<boolean> => {
        const filtro = montarFiltroDuplicata(
            { telefone: values.telefone, documento: values.cpf, email: values.email },
            { documento: "cpf", busca: CAMPO_BUSCA_SEM_ACENTO },
        );
        if (!filtro) return true;
        let consulta = supabaseClient
            .from("pessoas")
            .select("id,nome")
            .is("deleted_at", null)
            .or(filtro)
            .limit(3);
        if (editando) consulta = consulta.neq("id", editando.id);
        const { data, error } = await consulta;
        if (error || !data?.length) return true;
        return new Promise<boolean>((resolve) => {
            Modal.confirm({
                title: "Possível contato duplicado",
                content: `Já existe: ${(data as Array<{ nome?: string | null }>).map((p) => p.nome || "Sem nome").join(", ")}. Salvar mesmo assim?`,
                okText: "Salvar mesmo assim",
                cancelText: "Cancelar",
                onOk: () => resolve(true),
                onCancel: () => resolve(false),
            });
        });
    };

    const salvar = async () => {
        if (salvandoRef.current) return;
        let values: PessoaFormValues;
        try {
            values = await form.validateFields();
        } catch {
            return; // campos inválidos: o formulário já mostra o erro em cada um
        }
        salvandoRef.current = true;
        setIsSaving(true);
        try {
            if (!(await confirmarSeDuplicado({ ...values, telefone: telefoneNoPadrao(values.telefone, values.ddi) ?? undefined }))) return;

            const dadosExtras = extrairDadosExtras(
                values as Record<string, unknown>,
                camposCustomizados,
                editando ? "editar" : "criar",
            );
            const { dados_extras: _ignorado, ...limpo } = values as Record<string, unknown>;
            void _ignorado;
            // Edição preserva valores de campos customizados que não estão no
            // formulário (ex.: campo desativado depois de preenchido).
            const dadosExtrasFinais = editando
                ? { ...((editando.dados_extras as Record<string, unknown> | null) ?? {}), ...dadosExtras }
                : dadosExtras;
            const payload = {
                ...limpo,
                nome: values.nome.trim(),
                // Telefone brasileiro sempre no mesmo formato: é o que a checagem
                // de duplicado e o WhatsApp reconhecem ("11 91234-5678" passava
                // sem aviso contra "(11) 91234-5678").
                telefone: telefoneNoPadrao(values.telefone, values.ddi),
                ...(Object.keys(dadosExtrasFinais).length ? { dados_extras: dadosExtrasFinais } : {}),
                organizacao_id: values.organizacao_id || null,
                tenant_id: tenantId || undefined,
            };

            if (editando) {
                await updatePessoa({ resource: "pessoas", id: editando.id, values: payload, successNotification: false });
                message.success("Contato atualizado.");
            } else {
                await createPessoa({ resource: "pessoas", values: payload, successNotification: false });
                message.success("Contato criado.");
            }
            setIsModalOpen(false);
            await query?.refetch?.();
        } catch (error: unknown) {
            const detalhe =
                typeof error === "object" && error && "message" in error
                    ? String((error as { message?: unknown }).message)
                    : "Erro desconhecido";
            message.error(`Não foi possível salvar: ${detalhe}`);
        } finally {
            salvandoRef.current = false;
            setIsSaving(false);
        }
    };

    const exportarLgpd = async (pessoa: PessoaRecord) => {
        const { data, error } = await supabaseClient.rpc("lgpd_exportar_dados_titular", {
            p_pessoa_id: pessoa.id,
        });
        if (error) {
            message.error(`Falha na exportação: ${error.message}`);
            return;
        }
        baixarJson(`dados-titular-${pessoa.id}.json`, data);
        message.success("Dados do titular exportados (portabilidade LGPD).");
    };

    const anonimizarLgpd = (pessoa: PessoaRecord) => {
        Modal.confirm({
            title: "Anonimizar titular (LGPD)?",
            content: (
                <div>
                    <p>
                        Nome, e-mail, telefone, CPF e cargo de <strong>{pessoa.nome || "este contato"}</strong>{" "}
                        serão removidos permanentemente. O histórico de negócios é mantido sem identificação.
                    </p>
                    <p style={{ color: "#b42318" }}>Esta ação é irreversível.</p>
                </div>
            ),
            okText: "Anonimizar",
            okButtonProps: { danger: true },
            cancelText: "Cancelar",
            onOk: async () => {
                const { error } = await supabaseClient.rpc("lgpd_apagar_dados_titular", {
                    p_pessoa_id: pessoa.id,
                });
                if (error) {
                    message.error(`Falha na anonimização: ${error.message}`);
                    return;
                }
                message.success("Titular anonimizado conforme LGPD.");
                await query?.refetch?.();
            },
        });
    };

    // Exclusão LÓGICA (deleted_at). O delete físico apagava a pessoa e, pelas
    // FKs, desvinculava os negócios dela: o lead perdia nome, telefone e
    // e-mail no Kanban. A lista já filtra deleted_at, então o soft delete era
    // o comportamento esperado; a restauração existe no banco
    // (restaurar_registro).
    const excluir = async (pessoa: PessoaRecord) => {
        try {
            await updatePessoa({
                resource: "pessoas",
                id: pessoa.id,
                values: { deleted_at: new Date().toISOString() },
                successNotification: false,
            });
            message.success("Contato removido.");
            await query?.refetch?.();
        } catch (error) {
            // Mostra o motivo do banco (ex.: "Você só pode excluir ou restaurar registros seus.")
            message.error(getSupabaseErrorMessage(error) || "Não foi possível remover o contato.");
        }
    };

    /**
     * Remover pedia nenhuma confirmação: um clique tirava o contato da lista,
     * mesmo sendo o cliente de um negócio em andamento. Agora confirma e diz
     * quantos negócios em aberto usam esse contato (eles continuam no funil).
     */
    const confirmarExclusao = async (pessoa: PessoaRecord) => {
        const { count } = await supabaseClient
            .from("clientes")
            .select("id", { count: "exact", head: true })
            .eq("pessoa_contato_principal_id", pessoa.id);
        const emNegocios = count ?? 0;
        Modal.confirm({
            title: `Remover ${pessoa.nome || "este contato"}?`,
            content: (
                <div>
                    {emNegocios > 0 ? (
                        <p>
                            É o contato de <strong>{contar(emNegocios, "negócio", "negócios")}</strong>. Os negócios
                            continuam no funil com o nome e o telefone dele; o contato só sai desta lista.
                        </p>
                    ) : null}
                    <p>Ele vai para a Lixeira, de onde o gerente pode restaurar.</p>
                </div>
            ),
            okText: "Remover",
            okButtonProps: { danger: true },
            cancelText: "Cancelar",
            onOk: () => excluir(pessoa),
        });
    };

    if (query?.isLoading) {
        return (
            <div className="crm-page-shell">
                <Skeleton active />
            </div>
        );
    }

    return (
        <div className="crm-page-shell">
            <div className="crm-page-header">
                <div>
                    <Title level={2} className="crm-page-header-title">
                        <ContactsOutlined style={{ marginRight: 10, color: "#64748b" }} />
                        Contatos
                    </Title>
                    <Text className="crm-page-header-subtitle">
                        Pessoas com quem o time fala — vinculadas às organizações e aos negócios.
                    </Text>
                </div>
                <Button type="primary" icon={<PlusOutlined />} onClick={abrirCriacao}>
                    Novo contato
                </Button>
            </div>

            {tabelaAusente ? (
                <RecursoIndisponivel recurso="Contatos" />
            ) : null}

            <Card bordered={false} className="crm-card">
                <Input.Search
                    placeholder="Buscar por nome, e-mail, telefone, CPF ou cargo"
                    allowClear
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    style={{ maxWidth: 420, marginBottom: 16 }}
                />

                {pessoas.length === 0 && !termo && !query?.isLoading && !tabelaAusente ? (
                    <EmptyState
                        title="Nenhum contato cadastrado"
                        description="Cadastre pessoas e vincule às organizações para montar o relacionamento B2B."
                    />
                ) : (
                    <Table<PessoaRecord>
                        rowKey="id"
                        dataSource={pessoas}
                        loading={Boolean(query?.isFetching)}
                        pagination={{
                            current: pagina,
                            pageSize: TAMANHO_DA_PAGINA,
                            total: totalNoBanco,
                            showSizeChanger: false,
                            onChange: setPagina,
                        }}
                        columns={[
                            {
                                title: "Nome",
                                dataIndex: "nome",
                                render: (value: string | null, pessoa) => (
                                    <Space>
                                        <Text strong>{value || "—"}</Text>
                                        {pessoa.anonimizada_em ? (
                                            <Tag icon={<SafetyOutlined />} color="default">
                                                Anonimizada (LGPD)
                                            </Tag>
                                        ) : null}
                                    </Space>
                                ),
                            },
                            {
                                title: "E-mail",
                                className: "crm-nowrap",
                                dataIndex: "email",
                                responsive: ["md"],
                                render: (value: string | null) => value || "—",
                            },
                            {
                                title: "Telefone",
                                className: "crm-nowrap",
                                dataIndex: "telefone",
                                render: (value: string | null, pessoa) =>
                                    value ? `${pessoa.ddi || "+55"} ${exibirTelefone(value)}` : "—",
                            },
                            {
                                title: "Cargo",
                                dataIndex: "cargo",
                                responsive: ["lg"],
                                render: (value: string | null) => value || "—",
                            },
                            {
                                title: "Organização",
                                dataIndex: "organizacao_id",
                                responsive: ["md"],
                                render: (value: string | null) => {
                                    if (!value) return "—";
                                    const org = organizacoesPorId.get(String(value));
                                    return org ? org.nome_fantasia || org.razao_social || "—" : "—";
                                },
                            },
                            {
                                title: "Criado em",
                                className: "crm-nowrap",
                                dataIndex: "created_at",
                                responsive: ["lg"],
                                render: (value: string | null) => formatDateBR(value),
                            },
                            {
                                title: "Ações",
                                key: "acoes",
                                width: 100,
                                render: (_, pessoa) => (
                                    <Dropdown
                                        trigger={["click"]}
                                        menu={{
                                            items: [
                                                {
                                                    key: "editar",
                                                    icon: <EditOutlined />,
                                                    label: "Editar",
                                                    onClick: () => abrirEdicao(pessoa),
                                                },
                                                {
                                                    key: "exportar",
                                                    icon: <DownloadOutlined />,
                                                    label: "Exportar dados (LGPD)",
                                                    onClick: () => void exportarLgpd(pessoa),
                                                },
                                                ...(canDeleteRecords
                                                    ? [
                                                          {
                                                              key: "anonimizar",
                                                              icon: <SafetyOutlined />,
                                                              label: "Anonimizar titular (LGPD)",
                                                              onClick: () => anonimizarLgpd(pessoa),
                                                          },
                                                      ]
                                                    : []),
                                                // Lixeira: gerente remove qualquer contato; vendedor só os que cadastrou
                                                ...(podeExcluir(pessoa)
                                                    ? [
                                                          {
                                                              key: "excluir",
                                                              icon: <DeleteOutlined />,
                                                              danger: true,
                                                              label: "Remover",
                                                              onClick: () => void confirmarExclusao(pessoa),
                                                          },
                                                      ]
                                                    : []),
                                            ],
                                        }}
                                    >
                                        <Button size="small" type="text" icon={<MoreOutlined />} />
                                    </Dropdown>
                                ),
                            },
                        ]}
                    />
                )}
            </Card>

            <Modal
                title={editando ? "Editar contato" : "Novo contato"}
                open={isModalOpen}
                onOk={salvar}
                onCancel={() => setIsModalOpen(false)}
                okText="Salvar"
                cancelText="Cancelar"
                confirmLoading={isSaving}
                destroyOnHidden
            >
                <Form form={form} layout="vertical">
                    <Form.Item
                        label="Nome"
                        name="nome"
                        rules={[{ required: true, whitespace: true, message: "Informe o nome do contato." }]}
                    >
                        <Input placeholder="Nome completo" />
                    </Form.Item>
                    <Form.Item
                        label="E-mail"
                        name="email"
                        rules={[{ type: "email", message: "E-mail inválido." }]}
                    >
                        <Input placeholder="email@exemplo.com" />
                    </Form.Item>
                    <Form.Item label="Telefone">
                        <Space.Compact style={{ width: "100%" }}>
                            <Form.Item name="ddi" noStyle initialValue="+55">
                                <Select options={DDI_OPTIONS} style={{ width: 90 }} />
                            </Form.Item>
                            <Form.Item
                                name="telefone"
                                noStyle
                                rules={[
                                    {
                                        validator: async (_, valor?: string) => {
                                            const ddi = (form.getFieldValue("ddi") as string | undefined) || "+55";
                                            if (valor && !validarTelefone(valor, ddi)) {
                                                throw new Error("Telefone incompleto. Inclua o DDD.");
                                            }
                                        },
                                    },
                                ]}
                            >
                                <Input
                                    placeholder="(00) 00000-0000"
                                    inputMode="tel"
                                    aria-label="Telefone"
                                    onChange={(e) => {
                                        if ((form.getFieldValue("ddi") || "+55") === "+55") {
                                            form.setFieldValue("telefone", formatarTelefoneBR(e.target.value));
                                        }
                                    }}
                                />
                            </Form.Item>
                        </Space.Compact>
                    </Form.Item>
                    <Form.Item label="CPF" name="cpf" rules={[regraCpfCnpj("cpf")]}>
                        <Input
                            placeholder="000.000.000-00"
                            onChange={(e) => form.setFieldValue("cpf", formatCpfCnpj(e.target.value))}
                        />
                    </Form.Item>
                    <Form.Item label="Cargo" name="cargo">
                        <Input placeholder="Ex.: Diretor, Comprador, Engenheiro" />
                    </Form.Item>
                    <CustomFieldsForm campos={camposCustomizados} />
                    <Form.Item label="Organização" name="organizacao_id">
                        <Select
                            options={organizacaoOptions}
                            allowClear
                            showSearch
                            // A busca é feita no banco (as opções já vêm filtradas).
                            filterOption={false}
                            onSearch={setBuscaOrganizacao}
                            loading={Boolean(organizacoesQuery?.isFetching)}
                            placeholder="Vincular a uma empresa (opcional)"
                        />
                    </Form.Item>
                </Form>
            </Modal>
        </div>
    );
};
