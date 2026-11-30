/**
 * Validação tipada das variáveis de ambiente.
 * Falta de variável quebra IMEDIATAMENTE no boot com mensagem clara,
 * em vez de falhar silenciosamente em runtime.
 */

type EnvConfig = {
    supabaseUrl: string;
    supabaseKey: string;
};

/**
 * Valores PÚBLICOS do projeto Supabase de produção, usados só no build de
 * produção quando a hospedagem não define as variáveis (ex.: Vercel sem
 * Environment Variables) — sem eles o app abria em tela branca. Não são
 * segredo: a URL e a chave publishable vão no bundle de qualquer forma e o
 * acesso é decidido pelo RLS. Variável definida na hospedagem tem
 * prioridade. Em desenvolvimento a falta continua sendo erro.
 * NUNCA coloque aqui a service_role.
 */
const PADRAO_PRODUCAO: Record<string, string> = {
    VITE_SUPABASE_URL: "https://javpzpyuonecoxxonapd.supabase.co",
    VITE_SUPABASE_KEY: "sb_publishable_YkIQAG9t9x1BhtdGovsMIA_Kr8xXu7N",
};

const readRequired = (key: string): string => {
    const definido = import.meta.env[key];
    const value =
        typeof definido === "string" && definido.trim()
            ? definido
            : import.meta.env.PROD
              ? PADRAO_PRODUCAO[key]
              : undefined;
    if (typeof value !== "string" || !value.trim()) {
        throw new Error(
            `Variável de ambiente obrigatória ausente: ${key}. ` +
                `Copie .env.example para .env e preencha os valores (ver README).`,
        );
    }
    return value.trim();
};

const validateUrl = (key: string, value: string): string => {
    try {
        new URL(value);
        return value;
    } catch {
        throw new Error(`Variável de ambiente ${key} não é uma URL válida: "${value}"`);
    }
};

export const env: EnvConfig = {
    supabaseUrl: validateUrl("VITE_SUPABASE_URL", readRequired("VITE_SUPABASE_URL")),
    supabaseKey: readRequired("VITE_SUPABASE_KEY"),
};
