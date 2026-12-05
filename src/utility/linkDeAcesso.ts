/**
 * Link de convite ou de recuperação de senha sempre cai na tela de criar
 * senha.
 *
 * O e-mail do Supabase leva para o redirect_to pedido — ou para a Site URL
 * quando o pedido não está liberado — com a sessão no fragmento
 * (#access_token=…&type=invite). Fora de /update-password o app aproveitava
 * essa sessão e mostrava o CRM: o convidado entrava sem nunca criar uma
 * senha e, no dia seguinte, não conseguia mais entrar.
 *
 * Roda antes do cliente Supabase ler o fragmento (importado logo depois do
 * antdReact19 em src/index.tsx).
 */
export const destinoDoLinkDeAcesso = (caminho: string, fragmento: string): string | null => {
    if (caminho === "/update-password") return null;
    return /(^|[#&])type=(invite|recovery)(&|$)/.test(fragmento) ? `/update-password${fragmento}` : null;
};

if (typeof window !== "undefined") {
    const destino = destinoDoLinkDeAcesso(window.location.pathname, window.location.hash);
    if (destino) window.history.replaceState(null, "", destino);
}
