/**
 * Monitoramento de erros em produção — sem dependência de serviço externo.
 * Registra erros de runtime na tabela client_errors do Supabase via RPC
 * registrar_erro_cliente (rate-limited no banco: 60 erros/usuário/hora).
 *
 * Consulta dos erros: select * from client_errors order by criado_em desc;
 */
import { safeReportUrl } from "./safeReportUrl";
import { supabaseClient } from "./supabaseClient";
import { comoJson } from "../lib/json";

type ErrorOrigin = "window.onerror" | "unhandledrejection" | "error-boundary" | "manual";

// Dedup local: o mesmo erro em loop (ex: erro em render) não flooda o banco
const recentErrors = new Map<string, number>();
const DEDUP_WINDOW_MS = 60_000;
const MAX_ERRORS_PER_SESSION = 40;
let sessionErrorCount = 0;

const shouldReport = (message: string): boolean => {
    if (sessionErrorCount >= MAX_ERRORS_PER_SESSION) return false;
    const now = Date.now();
    const lastSeen = recentErrors.get(message);
    if (lastSeen && now - lastSeen < DEDUP_WINDOW_MS) return false;
    recentErrors.set(message, now);
    sessionErrorCount += 1;
    return true;
};

/**
 * Rejeição de validação de formulário do antd (validateFields): o campo já
 * mostra o erro para o usuário — não é falha do sistema. E o objeto traz os
 * VALORES do formulário (nome, telefone…), que não podem ir para o log.
 */
export const ehValidacaoDeFormulario = (error: unknown): boolean =>
    typeof error === "object" &&
    error !== null &&
    Array.isArray((error as { errorFields?: unknown }).errorFields);

export const reportError = (
    error: unknown,
    origin: ErrorOrigin = "manual",
    context: Record<string, unknown> = {},
): void => {
    try {
        if (ehValidacaoDeFormulario(error)) return;
        const message =
            error instanceof Error
                ? error.message
                : typeof error === "string"
                  ? error
                  : JSON.stringify(error).slice(0, 500);

        if (!message || !shouldReport(message)) return;

        const stack = error instanceof Error ? error.stack || null : null;

        // fire-and-forget: monitoramento nunca pode quebrar a aplicação
        void supabaseClient
            .rpc("registrar_erro_cliente", {
                p_mensagem: message,
                p_stack: stack,
                // Sem query/hash: o link de recuperação de senha traz tokens no hash
                p_url: safeReportUrl(window.location.href),
                p_user_agent: navigator.userAgent,
                p_origem: origin,
                p_contexto: comoJson(context),
            })
            .then(undefined, () => undefined);
    } catch {
        // silêncio absoluto: nunca propagar erro do monitoramento
    }
};

let installed = false;

/** Instala os handlers globais. Chamar uma única vez no boot (index.tsx). */
export const installErrorMonitoring = (): void => {
    if (installed) return;
    installed = true;

    window.addEventListener("error", (event) => {
        reportError(event.error ?? event.message, "window.onerror", {
            filename: event.filename,
            lineno: event.lineno,
        });
    });

    window.addEventListener("unhandledrejection", (event) => {
        reportError(event.reason, "unhandledrejection");
    });
};
