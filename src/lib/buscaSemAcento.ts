import type { CrudFilter } from "@refinedev/core";

/**
 * Busca que ignora acentos ("joao" acha "João"; "José" acha "Jose").
 *
 * O banco expõe, em cada fonte pesquisada pelas telas, a coluna calculada
 * `busca_sem_acento` (migration 23): os mesmos campos que a busca já
 * consultava, juntos e sem acento. O termo digitado passa pelo MESMO mapa
 * de letras de `public.sem_acento()` e o filtro continua sendo um ILIKE —
 * maiúsculas/minúsculas seguem tratadas pelo banco como antes.
 *
 * Campos por fonte (migrations 23 e 28; "+ números" = a mesma informação
 * só com os dígitos, numa linha a mais):
 *   clientes, vw_negocios_saude  nome, telefone + números
 *   pessoas                      nome, email, telefone, cargo, cpf + números
 *   organizacoes                 nome_fantasia, razao_social, cnpj, setor, telefone + números
 *   vw_orcamentos_lista          numero, titulo, cliente_nome + números
 */
export const CAMPO_BUSCA_SEM_ACENTO = "busca_sem_acento";

// Mantenha idêntico ao translate() de public.sem_acento (migration 23).
const COM_ACENTO = "ÁÀÂÃÄÅáàâãäåÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇÑÝçñýÿ";
const SEM_ACENTO = "AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCNYcnyy";

const MAPA = new Map(Array.from(COM_ACENTO, (letra, i) => [letra, SEM_ACENTO[i]]));

/** Troca letra acentuada pela letra base, mantendo maiúscula/minúscula. */
export const semAcento = (texto: string): string =>
    Array.from(texto, (letra) => MAPA.get(letra) ?? letra).join("");

/** Só dígitos e a pontuação de telefone, CPF, CNPJ ou número de proposta. */
const TERMO_NUMERICO = /^[\d\s()./+-]+$/;

/**
 * Termo como vai para o banco. Termo numérico ("(11) 91234-5678",
 * "45.723.174/0001-10", "2026-0001") vira só os dígitos: o banco guarda a
 * versão só com números de telefone, CPF, CNPJ e número da proposta
 * (migration 28), então acha o registro qualquer que seja o formato gravado.
 * Antes "45723174" não achava o CNPJ gravado com máscara, e "(11) 9..." não
 * achava o telefone gravado cru.
 */
export const termoParaBusca = (termo: string): string => {
    const limpo = termo.trim();
    if (!TERMO_NUMERICO.test(limpo)) return semAcento(limpo);
    const digitos = limpo.replace(/\D/g, "");
    return digitos || limpo;
};

/** Filtro de busca (ILIKE na coluna calculada) para o termo já sanitizado. */
export const filtroBuscaSemAcento = (termo: string): CrudFilter => ({
    field: CAMPO_BUSCA_SEM_ACENTO,
    operator: "contains",
    value: termoParaBusca(termo),
});

/** Só para o teste de paridade com o SQL. */
export const MAPA_DE_ACENTOS = { COM_ACENTO, SEM_ACENTO } as const;
