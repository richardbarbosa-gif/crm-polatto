import { describe, expect, it } from "vitest";
import { ehValidacaoDeFormulario } from "../errorMonitoring";

describe("ehValidacaoDeFormulario", () => {
    it("reconhece a rejeição do validateFields do antd (não vai para o log)", () => {
        expect(
            ehValidacaoDeFormulario({
                values: { nome: "Maria", telefone: "11999990000" },
                errorFields: [{ name: ["nome"], errors: ["Informe o nome."] }],
                outOfDate: false,
            }),
        ).toBe(true);
    });

    it("erros de verdade continuam sendo registrados", () => {
        expect(ehValidacaoDeFormulario(new Error("falhou"))).toBe(false);
        expect(ehValidacaoDeFormulario("texto")).toBe(false);
        expect(ehValidacaoDeFormulario(null)).toBe(false);
        expect(ehValidacaoDeFormulario({ message: "x" })).toBe(false);
    });
});
