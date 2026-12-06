import { describe, expect, it } from "vitest";
import { rowsToCsv } from "../exportCsv";

const linhas = (csv: string) => csv.split(/\r?\n/);

describe("rowsToCsv — injeção de fórmula no export", () => {
    it.each([
        ["=HYPERLINK(\"http://evil\",\"x\")"],
        ["+5511999999999"],
        ["-2+3"],
        ["@SUM(A1)"],
        ["\t=1+1"],
        ["\r=1+1"],
    ])("neutraliza célula que começa com fórmula: %j", (valor) => {
        const csv = rowsToCsv([{ nome: valor }]);
        const celula = linhas(csv).slice(1).join("\n");
        expect(celula.startsWith("\"'")).toBe(true);
    });

    it("neutraliza fórmula com quebra de linha (a regex padrão do Papa deixaria passar)", () => {
        const csv = rowsToCsv([{ obs: "=WEBSERVICE(\"http://evil\")\nlinha 2" }]);
        expect(csv).toContain("\"'=WEBSERVICE");
    });

    it("traço sozinho (\"sem valor\") sai como traço; traço seguido de algo segue neutralizado", () => {
        expect(linhas(rowsToCsv([{ antes: "-", depois: "-1" }]))[1]).toBe("-;\"'-1\"");
    });

    it("mantém texto comum, números e cabeçalho intactos", () => {
        const csv = rowsToCsv([{ nome: "Maria Souza", valor: -150, email: "maria@teste.com" }]);
        const [cabecalho, linha] = linhas(csv);
        expect(cabecalho).toBe("nome;valor;email");
        expect(linha).toBe("Maria Souza;-150;maria@teste.com");
    });
});

describe("rowsToCsv — números no formato do Excel em português", () => {
    it("decimal sai com vírgula e no máximo 2 casas; inteiro fica igual", () => {
        const csv = rowsToCsv([{ taxa: 33.33333333333333, valor: 1234.56, qtd: 3, lucro: -12.5 }]);
        expect(linhas(csv)[1]).toBe("33,33;1234,56;3;-12,5");
    });

    it("decimal negativo não é tratado como fórmula", () => {
        expect(linhas(rowsToCsv([{ roi: -0.75 }]))[1]).toBe("-0,75");
    });
});
