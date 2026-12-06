import { useList } from "@refinedev/core";
import { Form, Input, InputNumber, Select, Switch, Tag } from "antd";
import { useCrmAccess } from "../../../hooks/useCrmAccess";
import { chaveDeNomeDeCampo, gerarChaveDeCampo } from "../../../lib/camposCustomizados";
import type { CustomFieldRecord } from "../../../types/db";
import { ConfigCrudTable } from "./config-crud-table";

const ENTIDADE_OPTIONS = [
    { value: "negocio", label: "Negócio" },
    { value: "pessoa", label: "Pessoa (contato)" },
    { value: "organizacao", label: "Organização" },
];

const TIPO_OPTIONS = [
    { value: "texto", label: "Texto" },
    { value: "numero", label: "Número" },
    { value: "data", label: "Data" },
    { value: "select", label: "Lista de opções" },
    { value: "boolean", label: "Sim/Não" },
];

const ENTIDADE_LABELS: Record<string, string> = {
    negocio: "Negócio",
    pessoa: "Pessoa",
    organizacao: "Organização",
};

export const CustomFieldsConfig = () => {
    const { canDeleteRecords } = useCrmAccess();
    const [form] = Form.useForm();

    // Mesma consulta da tabela (cache compartilhado): nomes e chaves já usados.
    const { query } = useList<CustomFieldRecord>({
        resource: "custom_fields",
        pagination: { mode: "off" },
        sorters: [{ field: "ordem", order: "asc" }],
    });
    const existentes = ((query?.data?.data as CustomFieldRecord[]) || []).filter(Boolean);
    const proximaOrdem = existentes.reduce((maior, campo) => Math.max(maior, Number(campo.ordem ?? 0)), 0) + 1;
    const daEntidade = (entidade: unknown, ignorarId?: string | number | null) =>
        existentes.filter(
            (campo) => campo.entidade === entidade && String(campo.id) !== String(ignorarId ?? ""),
        );

    return (
        <ConfigCrudTable<CustomFieldRecord>
            resource="custom_fields"
            titulo="Campos customizados"
            descricaoVazio="Crie campos próprios do seu negócio. Ex.: kWp e Tipo de telhado (solar); MRR e Stack (software)."
            canManage={canDeleteRecords}
            form={form}
            sorters={[{ field: "ordem", order: "asc" }]}
            columns={[
                { title: "Campo", dataIndex: "label" },
                {
                    title: "Entidade",
                    dataIndex: "entidade",
                    width: 130,
                    render: (entidade: string) => <Tag>{ENTIDADE_LABELS[entidade] || entidade}</Tag>,
                },
                {
                    title: "Tipo",
                    dataIndex: "tipo",
                    width: 130,
                    render: (tipo: string) =>
                        TIPO_OPTIONS.find((option) => option.value === tipo)?.label || tipo,
                },
                {
                    title: "Obrigatório",
                    dataIndex: "obrigatorio",
                    width: 110,
                    render: (obrigatorio: boolean | null) => (obrigatorio ? "Sim" : "Não"),
                },
                {
                    title: "Status",
                    dataIndex: "ativo",
                    width: 100,
                    render: (ativo: boolean | null) =>
                        ativo === false ? <Tag>Inativo</Tag> : <Tag color="green">Ativo</Tag>,
                },
            ]}
            toFormValues={(record) => ({
                label: record.label,
                entidade: record.entidade,
                tipo: record.tipo,
                opcoes: Array.isArray(record.opcoes) ? record.opcoes.map(String) : [],
                ordem: record.ordem ?? 1,
                obrigatorio: Boolean(record.obrigatorio),
                ativo: record.ativo !== false,
            })}
            fromFormValues={(values, editando) => {
                const editandoCampo = editando as CustomFieldRecord | null;
                // Na edição, tipo e entidade não mudam (os valores já gravados
                // ficariam no formato errado ou longe do campo).
                const entidade = editandoCampo?.entidade ?? values.entidade;
                const tipo = editandoCampo?.tipo ?? values.tipo;
                return {
                    ...values,
                    entidade,
                    tipo,
                    chave:
                        editandoCampo?.chave ||
                        gerarChaveDeCampo(
                            String(values.label || ""),
                            daEntidade(entidade).map((campo) => campo.chave),
                        ),
                    opcoes: Array.isArray(values.opcoes) ? values.opcoes : [],
                    // Sim/Não sempre tem resposta.
                    obrigatorio: tipo === "boolean" ? false : Boolean(values.obrigatorio),
                };
            }}
            renderFormItems={(editando) => (
                <>
                    <Form.Item
                        label="Nome do campo"
                        name="label"
                        dependencies={["entidade"]}
                        rules={[
                            { required: true, whitespace: true, message: "Informe o nome do campo." },
                            ({ getFieldValue }) => ({
                                validator: (_, valor?: string) => {
                                    const entidade = editando?.entidade ?? getFieldValue("entidade");
                                    const repetido =
                                        valor &&
                                        daEntidade(entidade, editando?.id).some(
                                            (campo) => chaveDeNomeDeCampo(campo.label) === chaveDeNomeDeCampo(valor),
                                        );
                                    return repetido
                                        ? Promise.reject(
                                              new Error(
                                                  `Já existe um campo com esse nome em ${ENTIDADE_LABELS[String(entidade)] ?? "esta entidade"} (mesmo que inativo).`,
                                              ),
                                          )
                                        : Promise.resolve();
                                },
                            }),
                        ]}
                    >
                        <Input placeholder="Ex.: Potência do sistema (kWp)" maxLength={60} />
                    </Form.Item>
                    <Form.Item
                        label="Entidade"
                        name="entidade"
                        initialValue="negocio"
                        rules={[{ required: true }]}
                        extra={editando ? "Não muda depois de criado: os valores já preenchidos são deste cadastro." : undefined}
                    >
                        <Select options={ENTIDADE_OPTIONS} disabled={Boolean(editando)} />
                    </Form.Item>
                    <Form.Item
                        label="Tipo"
                        name="tipo"
                        initialValue="texto"
                        rules={[{ required: true }]}
                        extra={editando ? "Não muda depois de criado: os valores já preenchidos são deste tipo." : undefined}
                    >
                        <Select options={TIPO_OPTIONS} disabled={Boolean(editando)} />
                    </Form.Item>
                    <Form.Item noStyle shouldUpdate={(prev, next) => prev.tipo !== next.tipo}>
                        {({ getFieldValue }) =>
                            getFieldValue("tipo") === "select" ? (
                                <Form.Item
                                    label="Opções da lista"
                                    name="opcoes"
                                    rules={[{ required: true, message: "Informe ao menos uma opção." }]}
                                >
                                    <Select
                                        mode="tags"
                                        placeholder="Digite e pressione Enter para cada opção"
                                        open={false}
                                    />
                                </Form.Item>
                            ) : null
                        }
                    </Form.Item>
                    <Form.Item
                        label="Ordem"
                        name="ordem"
                        initialValue={proximaOrdem}
                        tooltip="Posição do campo no formulário (menor aparece primeiro)."
                    >
                        <InputNumber min={1} precision={0} style={{ width: "100%" }} />
                    </Form.Item>
                    <Form.Item noStyle shouldUpdate={(prev, next) => prev.tipo !== next.tipo}>
                        {({ getFieldValue }) =>
                            (editando?.tipo ?? getFieldValue("tipo")) === "boolean" ? null : (
                                <Form.Item
                                    label="Obrigatório"
                                    name="obrigatorio"
                                    valuePropName="checked"
                                    initialValue={false}
                                >
                                    <Switch />
                                </Form.Item>
                            )
                        }
                    </Form.Item>
                    <Form.Item label="Ativo" name="ativo" valuePropName="checked" initialValue={true}>
                        <Switch />
                    </Form.Item>
                </>
            )}
        />
    );
};
