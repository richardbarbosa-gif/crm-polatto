import { describe, expect, it } from "vitest";
import { FAIXA_DE_ROLAGEM, VELOCIDADE_MAXIMA, velocidadeDeRolagem } from "../kanbanAutoScroll";

describe("velocidadeDeRolagem", () => {
    const esquerda = 240;
    const direita = 1366;

    it("no meio do quadro não rola", () => {
        expect(velocidadeDeRolagem(800, esquerda, direita)).toBe(0);
        expect(velocidadeDeRolagem(direita - FAIXA_DE_ROLAGEM - 1, esquerda, direita)).toBe(0);
    });

    it("perto da borda direita rola para a direita, mais rápido quanto mais perto", () => {
        const longe = velocidadeDeRolagem(direita - 80, esquerda, direita);
        const perto = velocidadeDeRolagem(direita - 5, esquerda, direita);
        expect(longe).toBeGreaterThan(0);
        expect(perto).toBeGreaterThan(longe);
        expect(velocidadeDeRolagem(direita, esquerda, direita)).toBe(VELOCIDADE_MAXIMA);
        expect(velocidadeDeRolagem(direita + 50, esquerda, direita)).toBe(VELOCIDADE_MAXIMA);
    });

    it("perto da borda esquerda rola para a esquerda", () => {
        expect(velocidadeDeRolagem(esquerda + 10, esquerda, direita)).toBeLessThan(0);
        expect(velocidadeDeRolagem(esquerda - 30, esquerda, direita)).toBe(-VELOCIDADE_MAXIMA);
    });

    it("quadro estreito: faixa de no máximo 1/4 da largura; medidas inválidas não rolam", () => {
        expect(velocidadeDeRolagem(150, 0, 300)).toBe(0);
        expect(velocidadeDeRolagem(290, 0, 300)).toBeGreaterThan(0);
        expect(velocidadeDeRolagem(100, 0, 0)).toBe(0);
        expect(velocidadeDeRolagem(Number.NaN, 0, 300)).toBe(0);
    });
});
