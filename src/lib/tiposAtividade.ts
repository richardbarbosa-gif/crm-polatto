/**
 * Rótulo legível do tipo de atividade gravado na tarefa ("ligacao",
 * "reuniao", "follow_up"…). Os tipos padrão têm nome fixo; os criados pela
 * empresa em Configurações > Tipos de atividade viram texto legível
 * ("visita_tecnica" → "Visita tecnica" só se não houver acento conhecido).
 */
const ROTULOS: Record<string, string> = {
    visita: "Visita",
    visitatecnica: "Visita técnica",
    ligacao: "Ligação",
    whatsapp: "WhatsApp",
    email: "E-mail",
    reuniao: "Reunião",
    tarefa: "Tarefa",
    followup: "Follow-up",
    proposta: "Proposta",
};

/**
 * Chave de comparação do tipo: sem acento, minúsculas, só letras e números.
 * A Agenda grava o nome do tipo configurado sem acento ("E-mail" → "e-mail",
 * "Reunião" → "reuniao"); dados antigos e automações gravam "email",
 * "follow_up"… Todos são o mesmo tipo para filtrar e contar.
 */
export const chaveTipoAtividade = (tipo?: string | null): string =>
    (tipo ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "");

export const rotuloTipoAtividade = (tipo?: string | null): string => {
    const valor = (tipo ?? "").trim();
    if (!valor) return "Sem tipo";
    const chave = chaveTipoAtividade(valor);
    if (chave === "etec" || chave === "etc") return "Outro";
    if (ROTULOS[chave]) return ROTULOS[chave];
    const legivel = valor.replace(/[_-]+/g, " ").trim();
    return legivel.charAt(0).toUpperCase() + legivel.slice(1);
};

export type OpcaoTipoAtividade = { value: string; label: string };

/**
 * Opções do filtro por tipo: os tipos ativos da empresa (Configurações >
 * Tipos de atividade), na ordem de lá, e depois os que aparecem nas tarefas
 * e não estão configurados (tipo desativado, dado antigo). O value é a chave.
 */
export const opcoesTipoAtividade = (
    configurados: Array<{ nome?: string | null }>,
    usados: Array<string | null | undefined>,
): OpcaoTipoAtividade[] => {
    const opcoes = new Map<string, OpcaoTipoAtividade>();
    configurados.forEach((tipo) => {
        const chave = chaveTipoAtividade(tipo.nome);
        if (chave && !opcoes.has(chave)) opcoes.set(chave, { value: chave, label: tipo.nome!.trim() });
    });
    const extras = new Map<string, OpcaoTipoAtividade>();
    usados.forEach((tipo) => {
        const chave = chaveTipoAtividade(tipo);
        if (chave && !opcoes.has(chave) && !extras.has(chave)) extras.set(chave, { value: chave, label: rotuloTipoAtividade(tipo) });
    });
    return [...opcoes.values(), ...[...extras.values()].sort((a, b) => a.label.localeCompare(b.label, "pt-BR"))];
};
