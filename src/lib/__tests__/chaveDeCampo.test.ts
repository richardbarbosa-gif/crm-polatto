import { describe, expect, it } from "vitest";
import { chaveDeNomeDeCampo, formatarNumeroDeCampo, gerarChaveDeCampo } from "../camposCustomizados";

describe("gerarChaveDeCampo", () => {
    it("tira acento em vez de engolir a letra", () => {
        expect(gerarChaveDeCampo("Potência do sistema (kWp)")).toBe("potencia_do_sistema_kwp");
        expect(gerarChaveDeCampo("Área")).toBe("area");
        expect(gerarChaveDeCampo("Ação / Prazo")).toBe("acao_prazo");
    });

    it("nunca devolve chave vazia", () => {
        expect(gerarChaveDeCampo("???")).toBe("campo");
        expect(gerarChaveDeCampo("")).toBe("campo");
    });

    it("chave repetida na mesma entidade ganha sufixo", () => {
        expect(gerarChaveDeCampo("Área", ["area"])).toBe("area_2");
        expect(gerarChaveDeCampo("Área", ["area", "area_2"])).toBe("area_3");
    });

    it("chave longa é cortada sem sobrar _ no fim", () => {
        const chave = gerarChaveDeCampo("a".repeat(49) + " b c d");
        expect(chave.length).toBeLessThanOrEqual(50);
        expect(chave.endsWith("_")).toBe(false);
    });
});

describe("chaveDeNomeDeCampo", () => {
    it("compara nomes ignorando maiúsculas, acentos e espaços", () => {
        expect(chaveDeNomeDeCampo("  Potência  do sistema ")).toBe(chaveDeNomeDeCampo("potencia do sistema"));
    });
});

describe("formatarNumeroDeCampo", () => {
    it("usa vírgula decimal e ponto de milhar", () => {
        expect(formatarNumeroDeCampo(7.5)).toBe("7,5");
        expect(formatarNumeroDeCampo(12500)).toBe("12.500");
        expect(formatarNumeroDeCampo("texto")).toBe("texto");
    });
});
