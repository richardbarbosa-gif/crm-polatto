import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, EditOutlined, PlusOutlined } from "@ant-design/icons";
import { useCreate, useDelete, useList, useUpdate } from "@refinedev/core";
import {
    Alert,
    ColorPicker,
    Form,
    Input,
    InputNumber,
    Modal,
    Popconfirm,
    Skeleton,
    Space,
    Switch,
    Table,
    Tag,
    Tooltip,
    Typography,
    message,
} from "antd";
import { useMemo, useRef, useState } from "react";
import { Button, EmptyState, RecursoIndisponivel } from "../../../components/ui";
import { useTenant } from "../../../contexts/tenant";
import { useCrmAccess } from "../../../hooks/useCrmAccess";
import { isSupabaseMissingRelation } from "../../../lib/supabaseErrors";
import { rotuloPrazoEtapa } from "../../../lib/saudeNegocio";
import { supabaseClient } from "../../../utility";
import type { PipelineRecord, PipelineStageRecord } from "../../../types/db";
import { getSupabaseErrorMessage } from "../../../lib/supabaseErrors";
import {
    COR_DE_ETAPA_VALIDA,
    CORES_DE_ETAPA,
    moverEtapa,
    nomeDeEtapaRepetido,
    ordemComNovaEtapa,
} from "../../../lib/etapasFunil";

const { Text } = Typography;

type StageRow = PipelineStageRecord & {
    pipeline_id?: string | null;
    probabilidade?: number | null;
    ganho?: boolean | null;
    perdido?: boolean | null;
    /** Migration 15: dias sem atividade até o negócio ficar parado (nulo = não monitora). */
    dias_para_parado?: number | null;
};

type PipelineFormValues = { nome: string; ordem: number; ativo: boolean };
type StageFormValues = {
    nome: string;
    cor?: string;
    probabilidade: number;
    ganho: boolean;
    perdido: boolean;
    dias_para_parado?: number | null;
};

export const PipelinesConfig = () => {
    const { tenantId } = useTenant();
    const { canDeleteRecords } = useCrmAccess();

    const [pipelineModal, setPipelineModal] = useState<{ open: boolean; editando: PipelineRecord | null }>({
        open: false,
        editando: null,
    });
    const [stageModal, setStageModal] = useState<{
        open: boolean;
        pipelineId: string | null;
        editando: StageRow | null;
    }>({ open: false, pipelineId: null, editando: null });

    const [pipelineForm] = Form.useForm<PipelineFormValues>();
    const [isSaving, setIsSaving] = useState(false);
    const [reordenando, setReordenando] = useState(false);
    const salvandoRef = useRef(false);
    const [stageForm] = Form.useForm<StageFormValues>();

    const { query: pipelinesQuery } = useList<PipelineRecord>({
        resource: "pipelines",
        pagination: { mode: "off" },
        sorters: [{ field: "ordem", order: "asc" }],
    });

    const { query: stagesQuery } = useList<StageRow>({
        resource: "pipeline_stages",
        pagination: { mode: "off" },
        sorters: [{ field: "ordem", order: "asc" }],
    });

    const { mutateAsync: createRecord } = useCreate();
    const { mutateAsync: updateRecord } = useUpdate();
    const { mutateAsync: deleteRecord } = useDelete();

    const pipelines = useMemo(
        () => ((pipelinesQuery?.data?.data as PipelineRecord[]) || []).filter(Boolean),
        [pipelinesQuery?.data?.data],
    );
    const stages = useMemo(
        () => ((stagesQuery?.data?.data as StageRow[]) || []).filter(Boolean),
        [stagesQuery?.data?.data],
    );

    const tabelaPipelinesAusente = isSupabaseMissingRelation(pipelinesQuery?.error);
    // A coluna dias_para_parado só existe com a migration 15: sem ela, o
    // campo some e o salvamento não manda a coluna (senão daria erro).
    const prazoParadoDisponivel = stages.some((stage) => "dias_para_parado" in stage);

    const stagesDoPipeline = (pipelineId: string) =>
        stages.filter(
            (stage) => String(stage.pipeline_id ?? "") === pipelineId || stage.pipeline_id == null,
        );

    // Só as etapas gravadas NESTE funil (as antigas sem funil não entram na ordem dele).
    const etapasDoFunil = (pipelineId: string) =>
        stages.filter((stage) => String(stage.pipeline_id ?? "") === pipelineId);

    const proximaOrdemDeFunil = pipelines.reduce((maior, p) => Math.max(maior, Number(p.ordem ?? 0)), 0) + 1;

    const reordenar = async (pipelineId: string, ids: Array<string | number>) => {
        const { error } = await supabaseClient.rpc("reordenar_etapas", {
            p_pipeline_id: pipelineId,
            p_ids: ids.map(Number),
        });
        if (error) throw error;
    };

    const moverStage = async (pipelineId: string, stage: StageRow, delta: -1 | 1) => {
        const ids = moverEtapa(etapasDoFunil(pipelineId), stage.id, delta);
        if (!ids || reordenando) return;
        setReordenando(true);
        try {
            await reordenar(pipelineId, ids);
            await stagesQuery?.refetch?.();
        } catch (error) {
            message.error(getSupabaseErrorMessage(error) || "Não foi possível mudar a ordem da etapa.");
        } finally {
            setReordenando(false);
        }
    };

    const salvarPipeline = async () => {
        if (salvandoRef.current) return;
        const values = await pipelineForm.validateFields();
        salvandoRef.current = true;
        setIsSaving(true);
        try {
            if (pipelineModal.editando) {
                await updateRecord({
                    resource: "pipelines",
                    id: pipelineModal.editando.id,
                    values,
                });
                message.success("Funil atualizado.");
            } else {
                await createRecord({
                    resource: "pipelines",
                    values: { ...values, tenant_id: tenantId || undefined },
                });
                message.success("Funil criado.");
            }
            setPipelineModal({ open: false, editando: null });
            await pipelinesQuery?.refetch?.();
        } catch (error: unknown) {
            const detalhe =
                typeof error === "object" && error && "message" in error
                    ? String((error as { message?: unknown }).message)
                    : "Erro desconhecido";
            message.error(`Não foi possível salvar o funil: ${detalhe}`);
        } finally {
            salvandoRef.current = false;
            setIsSaving(false);
        }
    };

    const salvarStage = async () => {
        if (salvandoRef.current) return;
        const { dias_para_parado: diasParaParado, ...values } = await stageForm.validateFields();
        const etapaFinal = Boolean(values.ganho || values.perdido);
        const payload = {
            ...values,
            ...(prazoParadoDisponivel
                ? { dias_para_parado: etapaFinal ? null : diasParaParado ?? null }
                : {}),
            pipeline_id: stageModal.pipelineId || undefined,
            tenant_id: tenantId || undefined,
        };
        salvandoRef.current = true;
        setIsSaving(true);
        try {
            if (stageModal.editando) {
                await updateRecord({
                    resource: "pipeline_stages",
                    id: stageModal.editando.id,
                    values: payload,
                });
                message.success("Etapa atualizada.");
            } else {
                const pipelineId = stageModal.pipelineId;
                const doFunil = pipelineId ? etapasDoFunil(pipelineId) : [];
                const ultima = doFunil.reduce((maior, etapa) => Math.max(maior, Number(etapa.ordem ?? 0)), 0);
                // Grava no fim e depois posiciona antes das etapas de ganho/perda.
                const criada = await createRecord({
                    resource: "pipeline_stages",
                    values: { ...payload, ordem: ultima + 1 },
                    successNotification: false,
                });
                const novaId = (criada?.data as { id?: string | number } | undefined)?.id;
                if (pipelineId && novaId != null) {
                    try {
                        await reordenar(pipelineId, ordemComNovaEtapa(doFunil, novaId));
                    } catch {
                        // Sem a RPC (banco sem a migration 26) a etapa fica no fim: nada se perde.
                    }
                }
                message.success("Etapa criada.");
            }
            setStageModal({ open: false, pipelineId: null, editando: null });
            await stagesQuery?.refetch?.();
        } catch (error: unknown) {
            const detalhe =
                typeof error === "object" && error && "message" in error
                    ? String((error as { message?: unknown }).message)
                    : "Erro desconhecido";
            message.error(`Não foi possível salvar a etapa: ${detalhe}`);
        } finally {
            salvandoRef.current = false;
            setIsSaving(false);
        }
    };

    const excluirPipeline = async (pipeline: PipelineRecord) => {
        try {
            await deleteRecord({ resource: "pipelines", id: pipeline.id });
            message.success("Funil removido.");
            await pipelinesQuery?.refetch?.();
        } catch (error) {
            message.error(getSupabaseErrorMessage(error) || "Não foi possível remover o funil.");
        }
    };

    const excluirStage = async (stage: StageRow) => {
        // excluir_etapa trava a etapa e recusa se houver negócio nela (a FK é
        // "on delete set null": apagar direto deixaria os negócios sem etapa).
        // Contar antes e apagar depois, em duas chamadas, deixava passar o
        // negócio que entrasse na etapa nesse intervalo.
        const { error } = await supabaseClient.rpc("excluir_etapa", { p_stage_id: Number(stage.id), p_destino_id: null });
        if (error) {
            message.warning(
                /ainda tem negócios/i.test(error.message)
                    ? `A etapa "${stage.nome}" tem negócios. Mova-os antes de excluir (Kanban > Gerenciar colunas).`
                    : error.message || "Não foi possível remover a etapa.",
            );
            return;
        }
        message.success("Etapa removida.");
        await stagesQuery?.refetch?.();
    };

    if (pipelinesQuery?.isLoading || stagesQuery?.isLoading) {
        return <Skeleton active />;
    }

    return (
        <div>
            {tabelaPipelinesAusente ? (
                <RecursoIndisponivel recurso="Funis de venda" />
            ) : null}

            {!canDeleteRecords ? (
                <Alert
                    type="info"
                    showIcon
                    message="Somente o gerente pode alterar funis e etapas."
                    style={{ marginBottom: 16 }}
                />
            ) : (
                <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
                    <Button
                        type="primary"
                        icon={<PlusOutlined />}
                        onClick={() => {
                            pipelineForm.resetFields();
                            setPipelineModal({ open: true, editando: null });
                        }}
                    >
                        Novo funil
                    </Button>
                </div>
            )}

            {pipelines.length === 0 && !tabelaPipelinesAusente ? (
                <EmptyState
                    title="Nenhum funil configurado"
                    description="Crie o primeiro funil (ex.: Vendas) e vincule as etapas do seu processo comercial."
                />
            ) : (
                <Table<PipelineRecord>
                    rowKey="id"
                    dataSource={pipelines}
                    pagination={false}
                    columns={[
                        {
                            title: "Funil",
                            dataIndex: "nome",
                            render: (nome: string, pipeline) => (
                                <Space>
                                    <Text strong>{nome}</Text>
                                    {pipeline.ativo === false ? <Tag>Inativo</Tag> : null}
                                </Space>
                            ),
                        },
                        { title: "Ordem", dataIndex: "ordem", width: 90 },
                        {
                            title: "Etapas",
                            key: "etapas",
                            render: (_, pipeline) => stagesDoPipeline(String(pipeline.id)).length,
                            width: 90,
                        },
                        ...(canDeleteRecords
                            ? [
                                  {
                                      title: "Ações",
                                      key: "acoes",
                                      width: 110,
                                      render: (_: unknown, pipeline: PipelineRecord) => (
                                          <Space>
                                              <Button
                                                  size="small"
                                                  type="text"
                                                  icon={<EditOutlined />}
                                                  onClick={() => {
                                                      pipelineForm.setFieldsValue({
                                                          nome: pipeline.nome,
                                                          ordem: pipeline.ordem ?? 1,
                                                          ativo: pipeline.ativo !== false,
                                                      });
                                                      setPipelineModal({ open: true, editando: pipeline });
                                                  }}
                                              />
                                              <Popconfirm
                                                  title="Remover funil?"
                                                  description="Só é possível remover um funil sem negócios. As etapas dele são removidas junto."
                                                  okText="Remover"
                                                  cancelText="Cancelar"
                                                  onConfirm={() => excluirPipeline(pipeline)}
                                              >
                                                  <Button size="small" type="text" danger icon={<DeleteOutlined />} />
                                              </Popconfirm>
                                          </Space>
                                      ),
                                  },
                              ]
                            : []),
                    ]}
                    expandable={{
                        expandedRowRender: (pipeline) => (
                            <div style={{ padding: "4px 0" }}>
                                {canDeleteRecords ? (
                                    <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
                                        <Button
                                            size="small"
                                            icon={<PlusOutlined />}
                                            onClick={() => {
                                                stageForm.resetFields();
                                                setStageModal({
                                                    open: true,
                                                    pipelineId: String(pipeline.id),
                                                    editando: null,
                                                });
                                            }}
                                        >
                                            Nova etapa
                                        </Button>
                                    </div>
                                ) : null}
                                <Table<StageRow>
                                    rowKey="id"
                                    size="small"
                                    pagination={false}
                                    dataSource={stagesDoPipeline(String(pipeline.id))}
                                    columns={[
                                        {
                                            title: "Etapa",
                                            dataIndex: "nome",
                                            render: (nome: string, stage) => (
                                                <Space>
                                                    <span
                                                        style={{
                                                            display: "inline-block",
                                                            width: 10,
                                                            height: 10,
                                                            borderRadius: "50%",
                                                            background: stage.cor || "#94a3b8",
                                                        }}
                                                    />
                                                    {nome}
                                                    {stage.ganho ? <Tag color="green">Ganho</Tag> : null}
                                                    {stage.perdido ? <Tag color="red">Perda</Tag> : null}
                                                    {stage.pipeline_id == null ? (
                                                        <Tag color="orange">Sem funil (legado)</Tag>
                                                    ) : null}
                                                </Space>
                                            ),
                                        },
                                        {
                                            title: "Posição",
                                            key: "posicao",
                                            width: 80,
                                            render: (_: unknown, __: StageRow, indice: number) => indice + 1,
                                        },
                                        {
                                            title: "Probabilidade",
                                            dataIndex: "probabilidade",
                                            width: 120,
                                            render: (probabilidade: number | null) =>
                                                probabilidade != null ? `${probabilidade}%` : "—",
                                        },
                                        ...(prazoParadoDisponivel
                                            ? [
                                                  {
                                                      title: "Parado após",
                                                      dataIndex: "dias_para_parado",
                                                      width: 130,
                                                      render: (dias: number | null, stage: StageRow) =>
                                                          rotuloPrazoEtapa(dias, Boolean(stage.ganho || stage.perdido)),
                                                  },
                                              ]
                                            : []),
                                        ...(canDeleteRecords
                                            ? [
                                                  {
                                                      title: "Ações",
                                                      key: "acoes",
                                                      width: 170,
                                                      render: (_: unknown, stage: StageRow, indice: number) => {
                                                          const doFunil = etapasDoFunil(String(pipeline.id));
                                                          const ordenavel = String(stage.pipeline_id ?? "") === String(pipeline.id);
                                                          return (
                                                          <Space size={2}>
                                                              <Tooltip title="Subir">
                                                                  <Button
                                                                      size="small"
                                                                      type="text"
                                                                      icon={<ArrowUpOutlined />}
                                                                      aria-label={`Subir a etapa ${stage.nome}`}
                                                                      disabled={!ordenavel || indice === 0 || reordenando}
                                                                      onClick={() => moverStage(String(pipeline.id), stage, -1)}
                                                                  />
                                                              </Tooltip>
                                                              <Tooltip title="Descer">
                                                                  <Button
                                                                      size="small"
                                                                      type="text"
                                                                      icon={<ArrowDownOutlined />}
                                                                      aria-label={`Descer a etapa ${stage.nome}`}
                                                                      disabled={!ordenavel || indice >= doFunil.length - 1 || reordenando}
                                                                      onClick={() => moverStage(String(pipeline.id), stage, 1)}
                                                                  />
                                                              </Tooltip>
                                                              <Button
                                                                  size="small"
                                                                  type="text"
                                                                  aria-label={`Editar a etapa ${stage.nome}`}
                                                                  icon={<EditOutlined />}
                                                                  onClick={() => {
                                                                      stageForm.setFieldsValue({
                                                                          nome: stage.nome,
                                                                          cor: stage.cor || undefined,
                                                                          probabilidade: stage.probabilidade ?? 0,
                                                                          ganho: Boolean(stage.ganho),
                                                                          perdido: Boolean(stage.perdido),
                                                                          dias_para_parado: stage.dias_para_parado ?? null,
                                                                      });
                                                                      setStageModal({
                                                                          open: true,
                                                                          pipelineId: String(pipeline.id),
                                                                          editando: stage,
                                                                      });
                                                                  }}
                                                              />
                                                              <Popconfirm
                                                                  title="Remover etapa?"
                                                                  okText="Remover"
                                                                  cancelText="Cancelar"
                                                                  onConfirm={() => excluirStage(stage)}
                                                              >
                                                                  <Button
                                                                      size="small"
                                                                      type="text"
                                                                      danger
                                                                      aria-label={`Remover a etapa ${stage.nome}`}
                                                                      icon={<DeleteOutlined />}
                                                                  />
                                                              </Popconfirm>
                                                          </Space>
                                                          );
                                                      },
                                                  },
                                              ]
                                            : []),
                                    ]}
                                />
                            </div>
                        ),
                    }}
                />
            )}

            <Modal
                title={pipelineModal.editando ? "Editar funil" : "Novo funil"}
                open={pipelineModal.open}
                onOk={salvarPipeline}
                onCancel={() => setPipelineModal({ open: false, editando: null })}
                okText="Salvar"
                cancelText="Cancelar"
                confirmLoading={isSaving}
                destroyOnHidden
            >
                <Form form={pipelineForm} layout="vertical">
                    <Form.Item
                        label="Nome do funil"
                        name="nome"
                        rules={[{ required: true, message: "Informe o nome do funil." }]}
                    >
                        <Input placeholder="Ex.: Vendas, Pós-venda, Renovação" />
                    </Form.Item>
                    <Form.Item label="Ordem" name="ordem" initialValue={proximaOrdemDeFunil}>
                        <InputNumber min={1} style={{ width: "100%" }} />
                    </Form.Item>
                    <Form.Item label="Ativo" name="ativo" valuePropName="checked" initialValue={true}>
                        <Switch />
                    </Form.Item>
                </Form>
            </Modal>

            <Modal
                title={stageModal.editando ? "Editar etapa" : "Nova etapa"}
                open={stageModal.open}
                onOk={salvarStage}
                onCancel={() => setStageModal({ open: false, pipelineId: null, editando: null })}
                okText="Salvar"
                cancelText="Cancelar"
                confirmLoading={isSaving}
                destroyOnHidden
            >
                <Form
                    form={stageForm}
                    layout="vertical"
                    // Ganho e perda são exclusivos: marcar um desmarca o outro.
                    onValuesChange={(mudou: Partial<StageFormValues>) => {
                        if (mudou.ganho) stageForm.setFieldValue("perdido", false);
                        if (mudou.perdido) stageForm.setFieldValue("ganho", false);
                    }}
                >
                    <Form.Item
                        label="Nome da etapa"
                        name="nome"
                        rules={[
                            { required: true, whitespace: true, message: "Informe o nome da etapa." },
                            {
                                validator: (_, valor?: string) =>
                                    valor &&
                                    stageModal.pipelineId &&
                                    nomeDeEtapaRepetido(
                                        etapasDoFunil(stageModal.pipelineId),
                                        valor,
                                        stageModal.editando?.id,
                                    )
                                        ? Promise.reject(new Error("Já existe uma etapa com esse nome neste funil."))
                                        : Promise.resolve(),
                            },
                        ]}
                    >
                        <Input placeholder="Ex.: Proposta enviada" maxLength={60} />
                    </Form.Item>
                    <Form.Item
                        label="Cor"
                        name="cor"
                        initialValue={CORES_DE_ETAPA[0]}
                        getValueFromEvent={(cor: { toHexString: () => string }) => cor.toHexString()}
                        rules={[
                            {
                                validator: (_, valor?: string) =>
                                    !valor || COR_DE_ETAPA_VALIDA.test(valor)
                                        ? Promise.resolve()
                                        : Promise.reject(new Error("Escolha uma cor na paleta.")),
                            },
                        ]}
                        extra="A ordem das etapas muda pelas setas na lista. Etapa nova entra antes das etapas de ganho e de perda."
                    >
                        <ColorPicker
                            format="hex"
                            disabledAlpha
                            showText
                            presets={[{ label: "Sugestões", colors: CORES_DE_ETAPA }]}
                        />
                    </Form.Item>
                    <Form.Item
                        label="Probabilidade de fechamento (%)"
                        name="probabilidade"
                        initialValue={0}
                        tooltip="Usada no forecast: valor do negócio × probabilidade da etapa."
                    >
                        <InputNumber min={0} max={100} style={{ width: "100%" }} />
                    </Form.Item>
                    <Form.Item label="Etapa de ganho" name="ganho" valuePropName="checked" initialValue={false}>
                        <Switch />
                    </Form.Item>
                    <Form.Item label="Etapa de perda" name="perdido" valuePropName="checked" initialValue={false}>
                        <Switch />
                    </Form.Item>
                    {prazoParadoDisponivel ? (
                        <Form.Item noStyle shouldUpdate={(antes, depois) => antes.ganho !== depois.ganho || antes.perdido !== depois.perdido}>
                            {({ getFieldValue }) => {
                                const etapaFinal = Boolean(getFieldValue("ganho") || getFieldValue("perdido"));
                                return (
                                    <Form.Item
                                        label="Alerta de negócio parado (dias sem atividade)"
                                        name="dias_para_parado"
                                        initialValue={7}
                                        tooltip="O card fica destacado como parado no Kanban depois desse prazo sem tarefa, nota, mudança de etapa ou edição. Deixe em branco para não monitorar esta etapa."
                                        extra={
                                            etapaFinal
                                                ? "Etapas de ganho e de perda nunca ficam paradas."
                                                : "Em branco = esta etapa não é monitorada."
                                        }
                                    >
                                        <InputNumber
                                            min={1}
                                            max={365}
                                            precision={0}
                                            disabled={etapaFinal}
                                            placeholder="Não monitorar"
                                            style={{ width: "100%" }}
                                        />
                                    </Form.Item>
                                );
                            }}
                        </Form.Item>
                    ) : null}
                </Form>
            </Modal>
        </div>
    );
};
