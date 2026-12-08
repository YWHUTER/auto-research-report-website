import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, BookOpen, Menu, PanelRightClose, PanelRightOpen, Sparkles } from "lucide-react";
import WorkbenchAgentDialog from "./WorkbenchAgentDialog";
import WorkbenchTurnEvidence from "./WorkbenchTurnEvidence";
import type { TurnEvidence } from "./workbench-agent-contracts";
import WorkbenchContentState from "./WorkbenchContentState";
import { agentTurnErrorMessage, type AgentMessage, type AgentTurn, type MemberRole, type ResearchCard, type WorkbenchMemoryProposalProps } from "./workbench-agent-contracts";
import { isTurnStreaming, type AgentFailureRecord, type AgentWorkspaceState, type LocalResearchDraft } from "./workbench-agent-state";
import WorkbenchAgentMessage, { AgentSkillBadge } from "./WorkbenchAgentMessage";
import { AgentFailureCard, ResearchConfirmCard, ResearchProgressCard, RetrievalTraceCard, ThinkingPhaseCard } from "./WorkbenchAgentToolCard";

export interface WorkbenchAgentConversationProps {
  state: AgentWorkspaceState; memberRole?: MemberRole; disabled?: boolean; busy?: boolean; legacyContext?: string;
  hidden?: boolean; onOpenReport: (id: string, sectionId?: string) => void; onToggleReader: () => void;
  readerOpen?: boolean; onExample: (text: string) => void;
  knowledgeCount: number; onAvailableSources: () => void; onRenameTitle: (title: string) => Promise<void>;
  onToggleDrawer: () => void; onRefresh: () => void; onResend?: () => void;
  onLoadEarlierTurns?: () => void; onRefreshTurn?: (turnId: string) => void;
  onLoadTurnSources?: (turnId: string, signal: AbortSignal) => Promise<TurnEvidence>;
  onDismissFailure?: (failure: AgentFailureRecord) => void; onRefreshFailure: (failure: AgentFailureRecord) => void;
  onRetrySupersede: (failure: AgentFailureRecord) => void; recoveryBusy?: boolean;
  onRetryUncertainTurn: (sessionId: string) => void;
  onRetryTurn?: (turnId: string) => void; onEditTurn?: (turnId: string) => void; onStopTurn?: (turnId: string) => void;
  onPrepareResearch: (draft: LocalResearchDraft, card?: ResearchCard) => void;
  onConfirmResearch: (card: ResearchCard, draft: LocalResearchDraft) => void; onRejectResearch: (card?: ResearchCard) => void;
  onRefreshResearch: (callId: string) => void;
  onStartResearch: (draft: LocalResearchDraft, card?: ResearchCard) => void;
  memoryProposalProps: (proposal: NonNullable<AgentWorkspaceState["activeTurn"]>["memoryProposals"][number]) => WorkbenchMemoryProposalProps;
  renderMemoryProposal?: (props: WorkbenchMemoryProposalProps) => ReactNode;
}
// Draft edits, streamed deltas and pane widths do not change authoritative history.
const HistoricalMessage = memo(WorkbenchAgentMessage);
function TurnStatusCard({ turn, props, showSkill = false }: { turn: AgentTurn; props: WorkbenchAgentConversationProps; showSkill?: boolean }) {
  if (turn.state === "completed") return null;
  const active = turn.state === "prepared" || turn.state === "running";
  const settled = turn.settlementState === "settled";
  const retry = !active && settled && turn.retryable && !turn.referencesUnavailable && !!turn.retryInput;
  const blocked = props.disabled || props.busy || props.recoveryBusy || props.memberRole === "viewer";
  return <section className="wb-agent-failure-card" aria-label="请求状态" data-turn-id={turn.turnId} data-state={turn.state}>
    <h3>{active ? "请求进行中" : turn.state === "cancelled" ? "已取消" : "失败"}</h3>
    {showSkill && <AgentSkillBadge skill={turn.requestedSkill} />}
    {active ? <p role="status">{turn.state === "prepared" ? "请求已保存，等待连接助手…" : "助手正在回答…"}</p>
      : <><p role="status">{agentTurnErrorMessage(turn.errorCode || (turn.state === "cancelled" ? "cancelled" : "internal_error"))}</p><p>{settled ? "已结算" : "结算确认中"}</p></>}
    {turn.referencesUnavailable && <p>部分引用已不可用，请重新选择资料。</p>}
    <div className="wb-agent-actions">
      <button disabled={props.busy || props.recoveryBusy} onClick={() => props.onRefreshTurn ? props.onRefreshTurn(turn.turnId) : props.onRefresh()}>刷新状态</button>
      {active && <button disabled={props.busy || props.recoveryBusy || props.memberRole === "viewer"} onClick={() => props.onStopTurn?.(turn.turnId)}>停止</button>}
      {retry && <button disabled={blocked} onClick={() => props.onRetryTurn?.(turn.turnId)}>重试</button>}
      {!active && settled && !retry && <button disabled={blocked} onClick={() => props.onEditTurn?.(turn.turnId)}>重新编辑</button>}
    </div>
  </section>;
}
const HistoricalMessages = memo(function HistoricalMessages({ messages, turns, props, onOpenReport }: {
  messages?: AgentMessage[]; turns: AgentTurn[]; props: WorkbenchAgentConversationProps; onOpenReport: WorkbenchAgentConversationProps["onOpenReport"];
}) {
  const attached = new Set<string>();
  return <div className="wb-agent-messages">{messages?.map(message => <div key={message.messageId}>
    <HistoricalMessage message={message} onOpenReport={onOpenReport} />
    {message.role === "assistant" && message.turnId && props.onLoadTurnSources && <WorkbenchTurnEvidence
      key={`${message.turnId}:${JSON.stringify(props.state.projectSettingsById[props.state.activeProjectId || ""])}`}
      turnId={message.turnId} load={props.onLoadTurnSources} onOpenReport={onOpenReport} />}
    {message.role === "user" && turns.filter(turn => turn.userMessageId === message.messageId || (!turn.userMessageId && turn.turnId === message.turnId)).map(turn => {
      attached.add(turn.turnId); return <TurnStatusCard key={turn.turnId} turn={turn} props={props} />;
    })}
  </div>)}{turns.filter(turn => !attached.has(turn.turnId)).map(turn => <TurnStatusCard key={turn.turnId} turn={turn} props={props} showSkill />)}</div>;
});

export default function WorkbenchAgentConversation(props: WorkbenchAgentConversationProps) {
  const { state } = props, turn = state.activeTurn, streaming = isTurnStreaming(turn);
  const [rename, setRename] = useState<string | null>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const confirmationIds = state.researchCards.filter(card => card.status === "pending_confirmation").map(card => card.callId).join(",");
  useLayoutEffect(() => {
    const cards = historyRef.current?.querySelectorAll<HTMLElement>('[aria-label="深度研究确认"]');
    cards?.[cards.length - 1]?.scrollIntoView?.({ block: "nearest" });
  }, [state.localDraftResearchCard, confirmationIds]);
  useEffect(() => setRename(null), [state.activeSessionId]);
  const project = state.projects.find(item => item.id === state.activeProjectId), standalone = state.sessionDetail ? state.sessionDetail.studyId === null : state.activeProjectId === null;
  const merged = !!turn && state.sessionDetail?.messages.some(message => message.role === "assistant" && message.turnId === turn.turnId);
  const turns = state.sessionDetail?.turns || [], savedTurn = turns.find(item => item.turnId === turn?.turnId);
  return <>
    <header className="wb-agent-heading" hidden={props.hidden}><button className="wb-agent-icon-button wb-agent-drawer-toggle" aria-label="打开项目与对话" title="打开项目与对话" aria-controls="wb-agent-sidebar" onClick={props.onToggleDrawer}><Menu size={18} aria-hidden="true" /></button><div className="wb-agent-breadcrumb">
      <span className="wb-agent-meta">{project?.name || (state.activeProjectId ? "项目" : "未归入项目")}</span>
      <span aria-hidden="true" className="wb-agent-meta">/</span>
      <h2><button className="wb-agent-title-edit" aria-label="重命名当前对话" title="重命名对话" disabled={!state.sessionDetail || props.disabled || props.memberRole === "viewer"} onClick={() => setRename(state.sessionDetail?.title || "新对话")}>{state.sessionDetail?.title || "新对话"}</button></h2>
      {props.legacyContext && <p className="wb-agent-meta">{props.legacyContext}</p>}
    </div><div className="wb-agent-actions">
      <button className="wb-agent-sources-chip" onClick={props.onAvailableSources} title="设置本项目回答时可参考的资料" aria-haspopup="dialog"><BookOpen size={14} aria-hidden="true" />可用资料 {props.knowledgeCount}/4</button>
      <button className="wb-agent-icon-button" aria-label={props.readerOpen ? "收起报告栏" : "打开报告栏"} title={props.readerOpen ? "收起报告栏" : "打开报告栏"} aria-controls="wb-agent-reader" aria-expanded={props.readerOpen} onClick={props.onToggleReader}>{props.readerOpen ? <PanelRightClose size={18} aria-hidden="true" /> : <PanelRightOpen size={18} aria-hidden="true" />}</button>
    </div></header>
    {rename !== null && <WorkbenchAgentDialog title="重命名对话" onClose={() => setRename(null)}><form onSubmit={event => { event.preventDefault(); if (rename.trim()) void props.onRenameTitle(rename.trim()).then(() => setRename(null)); }}><label>对话名称<input value={rename} maxLength={120} onChange={event => setRename(event.target.value)} /></label><div className="wb-agent-dialog-actions"><button type="button" onClick={() => setRename(null)}>取消</button><button className="wb-agent-primary" disabled={!rename.trim()}>保存名称</button></div></form></WorkbenchAgentDialog>}
    <div ref={historyRef} className="wb-message-history" hidden={props.hidden} tabIndex={0} aria-label="对话记录">
      {state.sessionLoading && <p role="status">正在读取对话…</p>}
      {state.sessionFailure ? <WorkbenchContentState failure={state.sessionFailure} onRetry={props.onRefresh} retryLabel="重新读取对话" /> : state.sessionError && <p role="alert">{/[\u3400-\u9fff]/.test(state.sessionError) ? state.sessionError : "加载失败，请稍后重试"}<button onClick={props.onRefresh}>重新读取对话</button></p>}
      {state.sessionDetail?.turnsNextCursor && <button disabled={props.disabled || props.busy || props.recoveryBusy || state.turnsPageLoading} onClick={props.onLoadEarlierTurns}>{state.turnsPageLoading ? "正在加载更早请求状态…" : "加载更早请求状态"}</button>}
      {state.turnsPageError && <p role="alert">{state.turnsPageError}</p>}
      {!state.sessionLoading && !state.sessionDetail?.messages.length && !turn && !state.researchCards.length && !state.localDraftResearchCard && <div className="wb-agent-welcome"><span className="wb-agent-welcome-icon"><Sparkles size={25} aria-hidden="true" /></span><h2 className="wb-agent-title">从一个研究问题开始</h2><p>普通提问几秒出答案；需要长篇报告时用「深度研究」。</p>
        <div className="wb-agent-examples">{["总结本项目最新报告的关键结论", "@深度研究 探索一个新的研究方向", "对比两份报告的主要发现", "从我的笔记中寻找研究线索"].map(text => <button type="button" key={text} disabled={props.disabled || props.memberRole === "viewer"} onClick={() => props.onExample(text)}><span>{text}</span><ArrowUpRight size={15} aria-hidden="true" /></button>)}</div>
        <span className="wb-agent-meta">点击示例填入输入框，由你决定何时发送</span>
      </div>}
      <HistoricalMessages messages={state.sessionDetail?.messages} turns={turns} props={props} onOpenReport={props.onOpenReport} />
      {turn && <div className="wb-agent-live-turn" aria-label="当前执行">
        {turn.streamState === "connecting" && <p role="status">正在连接助手…</p>}
        {turn.streamState === "reconnecting" && <div className="wb-agent-stream-warning" role="status">连接中断，正在按已接收事件恢复当前执行。请勿重复发送。</div>}
        {turn.resumeUnavailable && <div className="wb-agent-stream-warning" data-code="resume_unavailable" role="alert">已提交，正在确认状态。连接暂时无法恢复，请刷新查看结果；不会自动重复提交。</div>}
        {turn.replayIncomplete && <p className="wb-agent-stream-warning" role="status">执行状态已恢复，部分过程无法回放</p>}
        {turn.thinkingPhase && <ThinkingPhaseCard phase={turn.thinkingPhase} status={turn.thinkingStatus} />}
        {!merged && turn.toolCalls.map(call => <div key={call.callId}>
          {(call.hits || call.resultSummary) && <RetrievalTraceCard hits={call.hits || []} sourceArchived={call.sourceArchived} summary={call.resultSummary} onOpenReport={props.onOpenReport} />}
          {call.tool === "research_query" && call.status === "pending_confirmation" && !state.researchCards.some(card => card.callId === call.callId) && <div role="status">深度研究等待确认。<button onClick={() => props.onRefreshResearch(call.callId)}>查看研究请求</button></div>}
        </div>)}
        {!merged && !turn.replayIncomplete && (turn.streamingBody || turn.citations.length > 0) && <WorkbenchAgentMessage streaming={streaming} onOpenReport={props.onOpenReport}
          message={{ messageId: turn.messageId || `${turn.turnId}:live`, turnId: turn.turnId, sessionId: turn.sessionId, role: "assistant", body: turn.streamingBody, sourceRefs: [], createdAt: "", citations: turn.citations }} />}
        {turn.terminalStatus && (turn.terminalStatus === "completed" || !savedTurn) && <p role="status">{turn.terminalStatus === "completed" ? "回答完成" : turn.terminalStatus === "cancelled" ? "已取消" : "回答失败"}</p>}
        {turn.terminalStatus === "completed" && !merged && props.onLoadTurnSources && <WorkbenchTurnEvidence
          turnId={turn.turnId} load={props.onLoadTurnSources} onOpenReport={props.onOpenReport} />}
        {turn.failure && (!savedTurn || !turn.terminalStatus) && <AgentFailureCard failure={turn.failure} onRefresh={savedTurn ? undefined : props.onRefresh} />}
      </div>}
      {Object.values(state.pendingFailures).map(failure => <AgentFailureCard key={failure.key} failure={failure} onResend={props.onResend}
        onRefresh={() => props.onRefreshFailure(failure)} disabled={props.recoveryBusy}
        onRetryUncertainTurn={failure.operationKind === "turn" && failure.category === "status_unknown" && failure.sessionId && !failure.inspected && !streaming
          ? () => props.onRetryUncertainTurn(failure.sessionId!) : undefined}
        onDismiss={failure.inspected && (failure.operationKind !== "turn" || !streaming) ? () => props.onDismissFailure?.(failure) : undefined}
        onRetrySupersede={failure.operationKind === "research_supersede" ? () => props.onRetrySupersede(failure) : undefined} />)}
      {state.researchCardsLoading && <p role="status">正在读取研究任务…</p>}{state.researchCardsError && <p role="alert">{state.researchCardsError}</p>}
      {state.researchCards.map(card => card.status === "pending_confirmation" ? <ResearchConfirmCard key={`${card.callId}:${card.draftVersion}`} card={card} projects={state.projects} standalone={standalone} memberRole={props.memberRole}
        disabled={props.disabled || Object.values(state.pendingFailures).some(failure => failure.operationKind === "research_supersede" || (failure.callId === card.callId && failure.category === "status_unknown"))} busy={props.busy} usage={state.usage} onStart={input => props.onStartResearch(input, card)} onPrepare={input => props.onPrepareResearch(input, card)} onConfirm={input => props.onConfirmResearch(card, input)} onCancel={() => props.onRejectResearch(card)} />
        : <ResearchProgressCard key={card.callId} card={card} onOpenReport={props.onOpenReport} onRefresh={() => props.onRefreshResearch(card.callId)} />)}
      {state.localDraftResearchCard && <ResearchConfirmCard key={`${state.localDraftResearchCard.projectId}:${state.localDraftResearchCard.query}:${state.localDraftResearchCard.days}`} card={state.localDraftResearchCard} projects={state.projects} standalone={standalone} memberRole={props.memberRole} disabled={props.disabled} busy={props.busy}
        usage={state.usage} onStart={draft => props.onStartResearch(draft)} onPrepare={props.onPrepareResearch} onConfirm={() => undefined} onCancel={() => props.onRejectResearch()} />}
    </div>
  </>;
}
