import { describe, expect, it } from "vitest";
import { destinoDoLinkDeAcesso } from "../linkDeAcesso";

describe("destinoDoLinkDeAcesso", () => {
    const sessao = "#access_token=abc&expires_in=3600&refresh_token=def&token_type=bearer";

    it("convite ou recuperação fora da tela de senha vai para /update-password com a sessão", () => {
        expect(destinoDoLinkDeAcesso("/", `${sessao}&type=invite`)).toBe(`/update-password${sessao}&type=invite`);
        expect(destinoDoLinkDeAcesso("/login", `${sessao}&type=recovery`)).toBe(`/update-password${sessao}&type=recovery`);
    });

    it("já na tela de senha, ou sem convite/recuperação, não mexe", () => {
        expect(destinoDoLinkDeAcesso("/update-password", `${sessao}&type=invite`)).toBeNull();
        expect(destinoDoLinkDeAcesso("/", `${sessao}&type=signup`)).toBeNull();
        expect(destinoDoLinkDeAcesso("/clientes", "")).toBeNull();
        expect(destinoDoLinkDeAcesso("/", "#type=invitex")).toBeNull();
    });
});
