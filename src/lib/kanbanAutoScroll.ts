/**
 * Rolagem automática do Kanban enquanto um card é arrastado.
 *
 * Num notebook (1366 px) as últimas colunas — justamente Fechado e Perdido —
 * ficam fora da tela, e o arraste nativo não rola o quadro de forma
 * confiável (depende do navegador; no Chrome é lento e só na beirada).
 * Perto da borda o quadro rola sozinho, mais rápido quanto mais perto.
 */

/** Largura da faixa sensível em cada borda (px). */
export const FAIXA_DE_ROLAGEM = 96;
/** Deslocamento máximo por quadro de animação (px, ~60 por segundo). */
export const VELOCIDADE_MAXIMA = 18;

/**
 * Quantos px rolar neste quadro: negativo para a esquerda, positivo para a
 * direita, 0 fora das faixas. Em quadro estreito a faixa encolhe para no
 * máximo 1/4 da largura, para o meio continuar parado.
 */
export const velocidadeDeRolagem = (x: number, esquerda: number, direita: number): number => {
    const largura = direita - esquerda;
    if (!(largura > 0) || !Number.isFinite(x)) return 0;
    const faixa = Math.min(FAIXA_DE_ROLAGEM, largura / 4);
    const intensidade = (distancia: number) =>
        Math.ceil(VELOCIDADE_MAXIMA * Math.min(1, Math.max(0, (faixa - distancia) / faixa)));
    if (x > direita - faixa) return intensidade(Math.max(0, direita - x));
    if (x < esquerda + faixa) return -intensidade(Math.max(0, x - esquerda));
    return 0;
};
