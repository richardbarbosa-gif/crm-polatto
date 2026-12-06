import { describe, expect, it } from "vitest";
import { COR_DE_ETAPA_VALIDA, moverEtapa, nomeDeEtapaRepetido, ordemComNovaEtapa } from "../etapasFunil";

const funil = [
    { id: 21, nome: "Novo Lead", ordem: 1 },
    { id: 22, nome: "Contato Feito", ordem: 2 },
    { id: 23, nome: "Proposta Enviada", ordem: 3 },
    { id: 24, nome: "Em Negociação", ordem: 4 },
    { id: 25, nome: "Fechado", ordem: 5, ganho: true },
    { id: 26, nome: "Perdido", ordem: 6, perdido: true },
];

describe("ordemComNovaEtapa", () => {
    it("põe a etapa nova antes das finais, nunca como primeira coluna", () => {
        const comNova = [...funil, { id: 27, nome: "Visita Técnica", ordem: 7 }];
        expect(ordemComNovaEtapa(comNova, 27)).toEqual([21, 22, 23, 24, 27, 25, 26]);
    });

    it("funil sem etapas finais: a nova vai para o fim", () => {
        expect(ordemComNovaEtapa([{ id: 1, ordem: 1 }, { id: 2, ordem: 2 }, { id: 3, ordem: 1 }], 3)).toEqual([1, 2, 3]);
    });

    it("funil vazio: só a nova", () => {
        expect(ordemComNovaEtapa([], "x")).toEqual(["x"]);
    });
});

describe("moverEtapa", () => {
    it("sobe e desce trocando com a vizinha", () => {
        expect(moverEtapa(funil, 23, -1)).toEqual([21, 23, 22, 24, 25, 26]);
        expect(moverEtapa(funil, 23, 1)).toEqual([21, 22, 24, 23, 25, 26]);
    });

    it("não passa das pontas", () => {
        expect(moverEtapa(funil, 21, -1)).toBeNull();
        expect(moverEtapa(funil, 26, 1)).toBeNull();
        expect(moverEtapa(funil, 999, 1)).toBeNull();
    });

    it("desempata ordens repetidas de forma estável (pelo id)", () => {
        const empatado = [{ id: 2, ordem: 1 }, { id: 1, ordem: 1 }, { id: 3, ordem: 2 }];
        expect(moverEtapa(empatado, 3, -1)).toEqual([1, 3, 2]);
    });
});

describe("nomeDeEtapaRepetido", () => {
    it("ignora maiúsculas, acentos e espaços — como o banco", () => {
        expect(nomeDeEtapaRepetido(funil, "  em negociacao ")).toBe(true);
        expect(nomeDeEtapaRepetido(funil, "NOVO LEAD")).toBe(true);
        expect(nomeDeEtapaRepetido(funil, "Visita Técnica")).toBe(false);
    });

    it("não acusa a própria etapa ao editar", () => {
        expect(nomeDeEtapaRepetido(funil, "Fechado", 25)).toBe(false);
        expect(nomeDeEtapaRepetido(funil, "Fechado", 21)).toBe(true);
    });
});

describe("COR_DE_ETAPA_VALIDA", () => {
    it("aceita só hexadecimal", () => {
        expect(COR_DE_ETAPA_VALIDA.test("#14b8a6")).toBe(true);
        expect(COR_DE_ETAPA_VALIDA.test("#FFF")).toBe(true);
        expect(COR_DE_ETAPA_VALIDA.test("azul")).toBe(false);
        expect(COR_DE_ETAPA_VALIDA.test("#12345")).toBe(false);
    });
});
