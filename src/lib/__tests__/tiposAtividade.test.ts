import { describe, expect, it } from "vitest";
import { chaveTipoAtividade, opcoesTipoAtividade, rotuloTipoAtividade } from "../tiposAtividade";

describe("rotuloTipoAtividade", () => {
    it("tipos padrão saem com acento e grafia certa", () => {
        expect(rotuloTipoAtividade("ligacao")).toBe("Ligação");
        expect(rotuloTipoAtividade("reuniao")).toBe("Reunião");
        expect(rotuloTipoAtividade("email")).toBe("E-mail");
        expect(rotuloTipoAtividade("whatsapp")).toBe("WhatsApp");
        expect(rotuloTipoAtividade("visita_tecnica")).toBe("Visita técnica");
        expect(rotuloTipoAtividade("follow_up")).toBe("Follow-up");
    });
    it("tipo criado pela empresa vira texto legível; vazio e legado tratados", () => {
        expect(rotuloTipoAtividade("pos_venda")).toBe("Pos venda");
        expect(rotuloTipoAtividade("")).toBe("Sem tipo");
        expect(rotuloTipoAtividade(null)).toBe("Sem tipo");
        expect(rotuloTipoAtividade("etc")).toBe("Outro");
    });
});

describe("chaveTipoAtividade", () => {
    it("REGRESSÃO: o que a Agenda grava e o que dados antigos gravam é o mesmo tipo", () => {
        expect(chaveTipoAtividade("e-mail")).toBe(chaveTipoAtividade("email"));
        expect(chaveTipoAtividade("E-mail")).toBe("email");
        expect(chaveTipoAtividade("follow-up")).toBe(chaveTipoAtividade("follow_up"));
        expect(chaveTipoAtividade("Reunião")).toBe("reuniao");
        expect(chaveTipoAtividade("visita técnica")).toBe(chaveTipoAtividade("visita_tecnica"));
        expect(chaveTipoAtividade(null)).toBe("");
    });
    it("rótulo certo também para o que a Agenda grava", () => {
        expect(rotuloTipoAtividade("e-mail")).toBe("E-mail");
        expect(rotuloTipoAtividade("follow-up")).toBe("Follow-up");
        expect(rotuloTipoAtividade("visita tecnica")).toBe("Visita técnica");
    });
});

describe("opcoesTipoAtividade", () => {
    it("tipos da empresa na ordem configurada, depois os usados que não estão lá; sem repetir", () => {
        const opcoes = opcoesTipoAtividade(
            [{ nome: "Ligação" }, { nome: "Reunião" }, { nome: "E-mail" }, { nome: " " }],
            ["ligacao", "email", "e-mail", "whatsapp", null, "visita_tecnica"],
        );
        expect(opcoes).toEqual([
            { value: "ligacao", label: "Ligação" },
            { value: "reuniao", label: "Reunião" },
            { value: "email", label: "E-mail" },
            { value: "visitatecnica", label: "Visita técnica" },
            { value: "whatsapp", label: "WhatsApp" },
        ]);
    });
});
