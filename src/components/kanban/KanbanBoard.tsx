import React, { useEffect, useRef } from "react";
import { velocidadeDeRolagem } from "../../lib/kanbanAutoScroll";
import type { CrudFilter } from "@refinedev/core";
import { EmptyState } from "../ui";
import { getStatusAccent } from "./types";
import type { KanbanLead, LeadNextTask, Stage } from "./types";
import { KanbanColumn, type FonteKanban } from "./KanbanColumn";

export interface KanbanBoardProps {
    stagesVisiveis: Stage[];
    serverFilters: CrudFilter[];
    filterKey: string;
    isDragging: boolean;
    isBoardPanning: boolean;
    activeDropColumn: string | null;
    boardRef: React.RefObject<HTMLDivElement | null>;
    onBoardMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;
    onBoardMouseMove: (e: React.MouseEvent<HTMLDivElement>) => void;
    onBoardMouseUp: () => void;
    onDragOverColumn: (e: React.DragEvent<HTMLDivElement>, stageId: string) => void;
    onDropColumn: (e: React.DragEvent<HTMLDivElement>, stageId: string) => void;
    onDragStartLead: (e: React.DragEvent<HTMLDivElement>, lead: KanbanLead) => void;
    onDragEndLead: (e: React.DragEvent<HTMLDivElement>) => void;
    onLeadPointerDown: (e: React.PointerEvent<HTMLDivElement>, leadId: string) => void;
    onLeadPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
    onLeadPointerUp: (e: React.PointerEvent<HTMLDivElement>, lead: KanbanLead) => void;
    onLeadPointerCancel: () => void;
    openLeadDrawer: (lead: KanbanLead) => void;
    openLeadEdit: (leadId: string | number) => void;
    stopActionPropagation: (e: React.SyntheticEvent<HTMLElement>) => void;
    kpiError: unknown;
    hasKpiPolicyRecursion: boolean;
    kpiErrorMessage: string | null;
    /** Total e valor por etapa vindos da view agregada (undefined com busca ativa). */
    valoresPorEtapa?: Map<string, { total: number; valor: number }>;
    tasksByLead?: Map<string, LeadNextTask>;
    stageMoveOptions?: { value: string; label: string }[];
    onMoveLeadToStage?: (lead: KanbanLead, stageId: string) => void;
    fonte?: FonteKanban;
    onAgendarLead?: (lead: KanbanLead) => void;
    onWhatsAppLead?: (lead: KanbanLead) => void;
}

export const KanbanBoard: React.FC<KanbanBoardProps> = ({
    stagesVisiveis,
    serverFilters,
    filterKey,
    isDragging,
    isBoardPanning,
    activeDropColumn,
    boardRef,
    onBoardMouseDown,
    onBoardMouseMove,
    onBoardMouseUp,
    onDragOverColumn,
    onDropColumn,
    onDragStartLead,
    onDragEndLead,
    onLeadPointerDown,
    onLeadPointerMove,
    onLeadPointerUp,
    onLeadPointerCancel,
    openLeadDrawer,
    openLeadEdit,
    stopActionPropagation,
    kpiError,
    valoresPorEtapa,
    tasksByLead,
    stageMoveOptions,
    onMoveLeadToStage,
    fonte,
    onAgendarLead,
    onWhatsAppLead,
    hasKpiPolicyRecursion,
    kpiErrorMessage,
}) => {
    // Enquanto um card é arrastado, o quadro rola sozinho perto das bordas
    // (Fechado e Perdido ficam fora da tela num notebook). O dragover só
    // guarda a posição; quem rola é um laço de animação, que segue rolando
    // com o mouse parado na borda (o dragover parado quase não dispara).
    const ultimoX = useRef<number | null>(null);
    useEffect(() => {
        if (!isDragging) {
            ultimoX.current = null;
            return;
        }
        let quadro = 0;
        const passo = () => {
            const board = boardRef.current;
            const x = ultimoX.current;
            if (board && x !== null) {
                const area = board.getBoundingClientRect();
                const deslocamento = velocidadeDeRolagem(x, area.left, area.right);
                if (deslocamento) board.scrollLeft += deslocamento;
            }
            quadro = window.requestAnimationFrame(passo);
        };
        quadro = window.requestAnimationFrame(passo);
        return () => window.cancelAnimationFrame(quadro);
    }, [isDragging, boardRef]);

    if (kpiError) {
        return (
            <div style={{ padding: 20 }}>
                <EmptyState
                    title="Não foi possível carregar os leads"
                    description={
                        hasKpiPolicyRecursion
                            ? "O CRM encontrou um problema de permissão ao ler os negócios. Fale com o suporte."
                            : kpiErrorMessage || "Tente recarregar a página."
                    }
                />
            </div>
        );
    }

    // As colunas aparecem mesmo sem nenhum negócio: antes o board inteiro
    // era trocado por "Nenhum lead para os filtros aplicados", e uma empresa
    // recém-criada não via nem as etapas do próprio funil.
    return (
        <div style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }}>
            {/* A classe 'is-dragging-board' é aplicada enquanto um card é arrastado */}
            <div
                ref={boardRef}
                className={`crm-kanban-scroll crm-kanban-board ${isDragging ? "is-dragging-board" : ""}`}
                onMouseDown={onBoardMouseDown}
                onMouseMove={onBoardMouseMove}
                onMouseUp={onBoardMouseUp}
                onMouseLeave={onBoardMouseUp}
                onDragOver={(event) => {
                    if (isDragging) ultimoX.current = event.clientX;
                }}
                style={{
                    cursor: isDragging ? "default" : isBoardPanning ? "grabbing" : "grab",
                    userSelect: isBoardPanning ? "none" : "auto",
                }}
            >
                {stagesVisiveis.map((estagio) => {
                    const stageColumnId = String(estagio.id ?? estagio.nome);
                    const isOthers = estagio.id === "outros";
                    const accentColor = estagio.cor || getStatusAccent(estagio.nome);

                    return (
                        <KanbanColumn
                            key={`${stageColumnId}-${filterKey}`}
                            stage={estagio}
                            stageColumnId={stageColumnId}
                            isOthersColumn={isOthers}
                            serverFilters={serverFilters}
                            accentColor={accentColor}
                            isDragging={isDragging}
                            activeDropColumn={activeDropColumn}
                            onDragOverColumn={onDragOverColumn}
                            onDropColumn={onDropColumn}
                            onDragStartLead={onDragStartLead}
                            onDragEndLead={onDragEndLead}
                            onLeadPointerDown={onLeadPointerDown}
                            onLeadPointerMove={onLeadPointerMove}
                            onLeadPointerUp={onLeadPointerUp}
                            onLeadPointerCancel={onLeadPointerCancel}
                            openLeadDrawer={openLeadDrawer}
                            openLeadEdit={openLeadEdit}
                            stopActionPropagation={stopActionPropagation}
                            valorDaEtapa={valoresPorEtapa?.get(isOthers ? "outros" : stageColumnId)?.valor}
                            usarValorAgregado={Boolean(valoresPorEtapa)}
                            tasksByLead={tasksByLead}
                            stageMoveOptions={stageMoveOptions}
                            onMoveLeadToStage={onMoveLeadToStage}
                            fonte={fonte}
                            onAgendarLead={onAgendarLead}
                            onWhatsAppLead={onWhatsAppLead}
                        />
                    );
                })}
            </div>
        </div>
    );
};
