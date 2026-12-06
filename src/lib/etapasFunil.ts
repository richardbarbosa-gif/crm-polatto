import { chaveDeEtapa } from "./formatters";

/** O mínimo de uma etapa para decidir a ordem dentro do funil. */
export type EtapaOrdenavel = {
    id: string | number;
    nome?: string | null;
    ordem?: number | null;
    ganho?: boolean | null;
    perdido?: boolean | null;
};

export const ehEtapaFinal = (etapa: EtapaOrdenavel): boolean => Boolean(etapa.ganho || etapa.perdido);

const porOrdem = (a: EtapaOrdenavel, b: EtapaOrdenavel) =>
    Number(a.ordem ?? 0) - Number(b.ordem ?? 0) || String(a.id).localeCompare(String(b.id));

/**
 * Ordem do funil com uma etapa nova: ela entra DEPOIS das etapas em
 * andamento e ANTES das finais (ganho/perda). Antes entrava com ordem 1 e
 * virava a primeira coluna do Kanban — e a etapa de entrada dos leads.
 */
export const ordemComNovaEtapa = (etapas: EtapaOrdenavel[], novaId: string | number): Array<string | number> => {
    const outras = etapas.filter((etapa) => String(etapa.id) !== String(novaId)).sort(porOrdem);
    return [
        ...outras.filter((etapa) => !ehEtapaFinal(etapa)).map((etapa) => etapa.id),
        novaId,
        ...outras.filter(ehEtapaFinal).map((etapa) => etapa.id),
    ];
};

/** Lista de ids com a etapa trocada de lugar com a vizinha (delta -1 sobe, +1 desce). */
export const moverEtapa = (
    etapas: EtapaOrdenavel[],
    id: string | number,
    delta: -1 | 1,
): Array<string | number> | null => {
    const ids = [...etapas].sort(porOrdem).map((etapa) => etapa.id);
    const de = ids.findIndex((atual) => String(atual) === String(id));
    const para = de + delta;
    if (de < 0 || para < 0 || para >= ids.length) return null;
    [ids[de], ids[para]] = [ids[para], ids[de]];
    return ids;
};

/** Já existe etapa com esse nome no funil? (ignora maiúsculas, acentos e espaços) */
export const nomeDeEtapaRepetido = (
    etapas: EtapaOrdenavel[],
    nome: string,
    ignorarId?: string | number | null,
): boolean => {
    const chave = chaveDeEtapa(nome).trim();
    if (!chave) return false;
    return etapas.some(
        (etapa) => String(etapa.id) !== String(ignorarId ?? "") && chaveDeEtapa(etapa.nome).trim() === chave,
    );
};

/** Mesmo formato aceito pelo banco (pipeline_stages_cor_ck). */
export const COR_DE_ETAPA_VALIDA = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** Paleta sugerida para as etapas (as mesmas cores do funil padrão). */
export const CORES_DE_ETAPA = [
    "#5d9cec",
    "#8b5cf6",
    "#ed8936",
    "#3182ce",
    "#14b8a6",
    "#eab308",
    "#82cf6e",
    "#f56565",
    "#64748b",
];
