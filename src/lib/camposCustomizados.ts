import dayjs from "dayjs";
import type { CustomFieldRecord } from "../types/db";
import { semAcento } from "./buscaSemAcento";

/**
 * Chave interna do campo (nome da propriedade em dados_extras): sem acento,
 * minúscula, só letras/números/_. Antes "Potência (kWp)" virava
 * "pot_ncia_kwp" e "Área" virava "rea". Se a chave já existe na mesma
 * entidade, ganha sufixo (_2, _3…): duas chaves iguais faziam dois campos
 * gravarem no mesmo lugar.
 */
export const gerarChaveDeCampo = (label: string, chavesExistentes: Array<string | null | undefined> = []): string => {
    const base =
        semAcento(String(label ?? ""))
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "_")
            .replace(/^_+|_+$/g, "")
            .slice(0, 50)
            .replace(/_+$/g, "") || "campo";
    const usadas = new Set(chavesExistentes.filter(Boolean));
    if (!usadas.has(base)) return base;
    let n = 2;
    while (usadas.has(`${base}_${n}`)) n += 1;
    return `${base}_${n}`;
};

/** Mesma chave de comparação de nomes: ignora maiúsculas, acentos e espaços. */
export const chaveDeNomeDeCampo = (label: string | null | undefined): string =>
    semAcento(String(label ?? "")).toLowerCase().replace(/\s+/g, " ").trim();

/** Número de campo customizado no formato brasileiro (7,5 — não 7.5). */
export const formatarNumeroDeCampo = (valor: unknown): string => {
    const numero = typeof valor === "number" ? valor : Number(valor);
    return Number.isFinite(numero) ? numero.toLocaleString("pt-BR", { maximumFractionDigits: 6 }) : String(valor);
};

/**
 * Converte os valores gravados em dados_extras para o formato que o
 * formulário espera (datas precisam voltar como Dayjs).
 *
 * O retorno usa NonNullable porque o setFieldsValue do antd
 * (RecursivePartial) não aceita `unknown` em valor aninhado — e nunca
 * devolvemos null aqui.
 */
export const dadosExtrasParaFormulario = (
    dadosExtras: Record<string, unknown> | null | undefined,
    campos: CustomFieldRecord[],
): Record<string, NonNullable<unknown>> => {
    const origem = dadosExtras || {};
    const saida: Record<string, NonNullable<unknown>> = {};

    campos.forEach((campo) => {
        const valor = origem[campo.chave];
        if (valor === undefined || valor === null) return;
        if (campo.tipo === "data") {
            const data = dayjs(String(valor));
            if (data.isValid()) saida[campo.chave] = data;
            return;
        }
        saida[campo.chave] = valor;
    });

    return saida;
};
