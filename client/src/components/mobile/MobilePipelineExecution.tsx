import {
  EXECUTION_STAGE_CONFIGS,
  type PipelineExecutionState,
} from "@/hooks/usePipelineExecutionState";
import {
  formatStageDuration,
  formatStageStatusLabel,
} from "@/lib/phase1DisplayHelpers";
import { Badge } from "@/components/ui/badge";
import {
  ArrowClockwise,
  ArrowLeft,
  ArrowRight,
  ArrowSquareOut,
  CheckCircle,
  CircleNotch,
  Clock,
  Copy,
  DownloadSimple,
  Eye,
  WarningCircle,
} from "@phosphor-icons/react";

/**
 * APK-only 8-Stage Execution screen rendered on "/pipeline/execution" when isNativeApk() is true.
 * Preserves the visual representation of all 8 stages and pins a bottom status bar showing
 * the active stage and quick transition action.
 */
export default function MobilePipelineExecution({
  resolvedProjectId,
  selectedStageOrder,
  setSelectedStageOrder,
  followLiveStage,
  setFollowLiveStage,
  showRawPayload,
  setShowRawPayload,
  liveSubstageMap,
  projectQuery,
  progressSummary,
  isRunning,
  isTerminalDone,
  candidates,
  stageMap,
  autoFocusOrder,
  handoffSteps,
  selectedStageTrace,
  runId,
  stage3State,
  partialStages,
  goToResults,
  downloadReport,
  copyData,
  navigate,
}: PipelineExecutionState) {
  const activeStageIndex = Math.min(
    Math.max(progressSummary.activeStageOrder, 0),
    EXECUTION_STAGE_CONFIGS.length - 1
  );
  const activeStageConfig = EXECUTION_STAGE_CONFIGS[activeStageIndex] || EXECUTION_STAGE_CONFIGS[0];
  const activeStageRecord = stageMap.get(activeStageIndex);
  const activeStageStatusLabel = formatStageStatusLabel(
    activeStageRecord?.status || "pending",
    activeStageConfig.key,
    activeStageRecord?.outputData
  );

  return (
    <div className="apk-shell min-h-[100dvh] circuit-bg flex flex-col pb-24">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/95 backdrop-blur-md apk-safe-top">
        <div className="flex h-14 items-center justify-between gap-2 px-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => navigate("/pipeline")}
              aria-label="Back to Pipeline Overview"
              className="min-h-[44px] min-w-[44px] rounded-xl border border-zinc-200/80 bg-white text-zinc-800 flex items-center justify-center shrink-0 hover:bg-zinc-50"
            >
              <ArrowLeft size={18} />
            </button>
            <div className="min-w-0">
              <h1 className="font-sans text-sm font-semibold text-zinc-950 truncate leading-tight">
                {projectQuery.data?.name ||
                  (resolvedProjectId ? `Project #${resolvedProjectId}` : "Execution Studio")}
              </h1>
              <span className="font-mono text-[10px] text-zinc-500 block truncate leading-tight">
                {runId ? `Run ${runId} · ` : ""}
                {progressSummary.stageFractionLabel}
              </span>
            </div>
          </div>

          {isTerminalDone && (
            <button
              type="button"
              onClick={goToResults}
              className="tx-btn-primary min-h-[44px] px-3 text-xs font-medium flex items-center gap-1.5 shrink-0"
            >
              <ArrowSquareOut size={14} />
              Results
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 px-4 pt-4 space-y-4">
        {!resolvedProjectId || projectQuery.isError ? (
          <div className="tx-card p-6 text-center space-y-3">
            <WarningCircle size={28} className="text-amber-600 mx-auto" />
            <h2 className="font-sans text-base font-semibold text-zinc-950">
              {projectQuery.isError
                ? `Unable to Load Project #${resolvedProjectId}`
                : "No Active Execution Run Selected"}
            </h2>
            <p className="font-sans text-xs text-zinc-600">
              Start a new CRISPR design run from Pipeline Setup or pick an existing run from Home.
            </p>
            <button
              type="button"
              onClick={() => navigate("/pipeline")}
              className="tx-btn-primary w-full min-h-[44px] px-4 text-xs font-medium flex items-center justify-center gap-2"
            >
              <ArrowLeft size={14} />
              Go to Pipeline Setup
            </button>
          </div>
        ) : (
          <>
            {/* Target Metadata Card */}
            {projectQuery.data && (
              <section className="tx-card p-4 space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge
                    variant="outline"
                    className="font-mono text-[10px] bg-teal-50/70 border-teal-200 text-[#0F766E]"
                  >
                    Project #{resolvedProjectId}
                  </Badge>
                  <Badge
                    variant="outline"
                    className="font-mono text-[10px] bg-zinc-50 border-zinc-200 text-zinc-700"
                  >
                    {projectQuery.data.organism} ({projectQuery.data.genome})
                  </Badge>
                  <Badge
                    variant="outline"
                    className="font-mono text-[10px] bg-zinc-50 border-zinc-200 text-zinc-700"
                  >
                    PAM: {projectQuery.data.pamType}
                  </Badge>
                </div>
                <p className="font-sans text-xs text-zinc-600 leading-snug">
                  Target:{" "}
                  <strong className="text-zinc-900 font-medium">
                    {projectQuery.data.targetGene ||
                      (projectQuery.data.inputMode === "sequence"
                        ? `Custom DNA (${projectQuery.data.targetSequence?.length ?? projectQuery.data.inputText.length} bp)`
                        : projectQuery.data.inputText.slice(0, 90))}
                  </strong>
                </p>
              </section>
            )}

            {/* Completion Summary & Quick Export Card */}
            {isTerminalDone && (
              <section
                className={`tx-card p-4 space-y-3 ${
                  progressSummary.overallStatus === "partial"
                    ? "border-amber-300"
                    : "border-[#0F766E]/35"
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      progressSummary.overallStatus === "partial"
                        ? "bg-amber-100 text-amber-700"
                        : "bg-teal-50 text-[#0F766E]"
                    }`}
                  >
                    {progressSummary.overallStatus === "partial" ? (
                      <WarningCircle size={20} weight="fill" />
                    ) : (
                      <CheckCircle size={20} weight="fill" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <h2 className="font-sans text-sm font-semibold text-zinc-950">
                      {progressSummary.overallStatus === "partial"
                        ? "Execution Completed with Partial Warnings"
                        : "Pipeline Execution Complete"}
                    </h2>
                    <p className="font-sans text-xs text-zinc-600 mt-0.5 leading-snug">
                      {candidates.length > 0
                        ? `Persisted ${candidates.length} ranked gRNA candidates.`
                        : "Completed with 0 canonical SpCas9 NGG PAM sites."}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <Badge
                    variant="outline"
                    className={`font-mono text-[10px] ${
                      stage3State.genomicCoordinatesVerified === false
                        ? "bg-amber-50 border-amber-200 text-amber-800"
                        : "bg-teal-50 border-teal-200 text-[#0F766E]"
                    }`}
                  >
                    {stage3State.genomicCoordinatesVerified === false
                      ? "Coords: Unverified"
                      : "Coords: Exon-Verified"}
                  </Badge>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={goToResults}
                    className="tx-btn-primary min-h-[44px] px-2 text-xs font-medium flex items-center justify-center gap-1 col-span-1"
                  >
                    <ArrowSquareOut size={14} />
                    Results
                  </button>
                  <button
                    type="button"
                    onClick={downloadReport}
                    className="tx-btn-secondary min-h-[44px] px-2 text-xs font-medium flex items-center justify-center gap-1"
                  >
                    <DownloadSimple size={14} />
                    PDF
                  </button>
                  <button
                    type="button"
                    onClick={copyData}
                    className="tx-btn-secondary min-h-[44px] px-2 text-xs font-medium flex items-center justify-center gap-1"
                  >
                    <Copy size={14} />
                    JSON
                  </button>
                </div>
              </section>
            )}

            {/* Partial / Error Alerts */}
            {partialStages.length > 0 && (
              <div className="tx-card p-4 border-amber-300 bg-amber-50/70 flex items-start gap-2.5 text-xs text-amber-900">
                <WarningCircle size={18} weight="fill" className="text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <strong className="block">
                    Partial Warning ({partialStages.map((s) => s.stageName).join(", ")})
                  </strong>
                  <span>
                    {partialStages.map((s) => s.error || s.outputSummary).filter(Boolean).join(" | ")}
                  </span>
                </div>
              </div>
            )}

            {progressSummary.overallStatus === "error" && (
              <div className="tx-card p-4 border-rose-200 bg-rose-50/70 space-y-2.5 text-xs text-rose-900">
                <div className="flex items-start gap-2.5">
                  <WarningCircle size={18} weight="fill" className="text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <strong className="block text-rose-950">Pipeline Execution Halted</strong>
                    <span>
                      {progressSummary.lastError || "An error occurred during backend execution."}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigate("/pipeline")}
                  className="tx-btn-secondary w-full min-h-[44px] px-3 text-xs font-medium text-rose-900 border-rose-200 flex items-center justify-center gap-1.5"
                >
                  <ArrowClockwise size={14} />
                  Configure New Run
                </button>
              </div>
            )}

            {/* Visual Representation of ALL 8 Pipeline Stages */}
            <section className="tx-card p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Eight-Stage Pipeline Spine
                </span>
                <span
                  className={`font-mono text-[11px] font-semibold ${
                    progressSummary.overallStatus === "error"
                      ? "text-rose-700"
                      : progressSummary.overallStatus === "partial"
                      ? "text-amber-700"
                      : progressSummary.overallStatus === "running"
                      ? "text-[#0F766E]"
                      : "text-zinc-700"
                  }`}
                >
                  {progressSummary.headline}
                </span>
              </div>

              {/* 8-Segment Progress Strip */}
              <div className="grid grid-cols-8 gap-1" aria-label="Stage execution progress bar">
                {EXECUTION_STAGE_CONFIGS.map((stage, i) => {
                  const st = stageMap.get(i)?.status || "pending";
                  const barClass =
                    st === "error"
                      ? "bg-rose-500"
                      : st === "partial"
                      ? "bg-amber-400"
                      : st === "complete"
                      ? "bg-[#0F766E]"
                      : st === "running"
                      ? "bg-[#0F766E]/65 animate-pulse"
                      : "bg-zinc-200";
                  return <div key={stage.key} className={`h-2 rounded-full ${barClass}`} />;
                })}
              </div>

              {progressSummary.currentDescription && (
                <div className="px-3 py-2 rounded-xl bg-zinc-50 border border-zinc-200/80 text-xs font-sans text-zinc-700 leading-snug">
                  <strong className="text-zinc-900">Backend: </strong>
                  {progressSummary.currentDescription}
                </div>
              )}

              {/* All 8 Stages Connected Visual Stack (2x4 grid preserves full 8-stage overview at a glance) */}
              <div className="grid grid-cols-2 gap-2">
                {EXECUTION_STAGE_CONFIGS.map((stage, i) => {
                  const stageRecord = stageMap.get(i);
                  const status = stageRecord?.status || "pending";
                  const statusLabel = formatStageStatusLabel(
                    status,
                    stage.key,
                    stageRecord?.outputData
                  );
                  const isSelected = selectedStageOrder === i;
                  const isStageRunning = status === "running";
                  const isComplete = status === "complete";
                  const isPartial = status === "partial";
                  const isError = status === "error";
                  const isUnassessed = statusLabel === "Unassessed";
                  const dur = formatStageDuration(stageRecord?.startedAt, stageRecord?.completedAt);
                  const handoff = handoffSteps[i];
                  const Icon = stage.icon;

                  const cardStyle = isSelected
                    ? isError
                      ? "bg-rose-50/70 border-rose-400 ring-2 ring-rose-200"
                      : isPartial || isUnassessed
                      ? "bg-amber-50/70 border-amber-400 ring-2 ring-amber-200"
                      : "bg-teal-50/70 border-[#0F766E] ring-2 ring-[#0F766E]/20"
                    : isError
                    ? "bg-rose-50/30 border-rose-200"
                    : isPartial || isUnassessed
                    ? "bg-amber-50/30 border-amber-200"
                    : isComplete
                    ? "bg-white border-zinc-200/80 shadow-2xs"
                    : isStageRunning
                    ? "bg-teal-50/40 border-[#0F766E]/70"
                    : "bg-zinc-50/70 border-zinc-200/60";

                  return (
                    <button
                      key={stage.key}
                      type="button"
                      onClick={() => {
                        setFollowLiveStage(false);
                        setSelectedStageOrder(i);
                      }}
                      className={`min-h-[68px] p-2.5 rounded-2xl border text-left transition-all flex flex-col justify-between ${cardStyle}`}
                    >
                      <div className="flex items-center justify-between gap-1 w-full">
                        <span className="font-mono text-[10px] font-semibold text-zinc-500">
                          0{i + 1} · {stage.label}
                        </span>
                        {isError ? (
                          <WarningCircle size={14} weight="fill" className="text-rose-600 shrink-0" />
                        ) : isPartial || isUnassessed ? (
                          <WarningCircle size={14} weight="fill" className="text-amber-600 shrink-0" />
                        ) : isComplete ? (
                          <CheckCircle size={14} weight="fill" className="text-[#0F766E] shrink-0" />
                        ) : isStageRunning ? (
                          <CircleNotch size={14} className="text-[#0F766E] animate-spin shrink-0" />
                        ) : (
                          <Icon size={14} className="text-zinc-400 shrink-0" />
                        )}
                      </div>

                      <div className="mt-1.5 flex items-center justify-between gap-1 w-full">
                        <span
                          className={`font-mono text-[10px] uppercase font-semibold truncate ${
                            isError
                              ? "text-rose-700"
                              : isPartial || isUnassessed
                              ? "text-amber-700"
                              : isComplete || isStageRunning
                              ? "text-[#0F766E]"
                              : "text-zinc-400"
                          }`}
                        >
                          {handoff?.artifactLabel || statusLabel}
                        </span>
                        {dur && (
                          <span className="font-mono text-[9px] text-zinc-400 shrink-0">{dur}</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Focused Stage Inspection Card */}
            <section className="tx-card p-4 space-y-4">
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-zinc-200/70">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 mb-1">
                    <span className="font-mono text-[11px] font-semibold text-[#0F766E]">
                      STAGE {selectedStageTrace.order + 1} / 8
                    </span>
                    <Badge
                      variant="outline"
                      className="font-mono text-[10px] bg-zinc-50 text-zinc-700 border-zinc-200"
                    >
                      {selectedStageTrace.spec.methodologyTag}
                    </Badge>
                  </div>
                  <h3 className="font-sans text-base font-semibold text-zinc-950 leading-snug">
                    {selectedStageTrace.spec.title}
                  </h3>
                  {selectedStageTrace.durationLabel && (
                    <div className="inline-flex items-center gap-1.5 mt-1 font-mono text-[10px] text-zinc-500">
                      <Clock size={12} />
                      <span>{selectedStageTrace.durationLabel}</span>
                    </div>
                  )}
                </div>

                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[10px] uppercase font-semibold shrink-0 ${
                    selectedStageTrace.isError
                      ? "bg-rose-100 text-rose-800"
                      : selectedStageTrace.isPartial || selectedStageTrace.isUnassessed
                      ? "bg-amber-100 text-amber-800"
                      : selectedStageTrace.isComplete || selectedStageTrace.isRunning
                      ? "bg-teal-50 text-[#0F766E]"
                      : "bg-zinc-100 text-zinc-500"
                  }`}
                >
                  {selectedStageTrace.statusLabel}
                </span>
              </div>

              {selectedStageTrace.alerts.map((alert, idx) => (
                <div
                  key={idx}
                  className={`p-3 rounded-xl border text-xs ${
                    alert.level === "rose"
                      ? "bg-rose-50/70 border-rose-200 text-rose-900"
                      : "bg-amber-50/70 border-amber-200 text-amber-900"
                  }`}
                >
                  <strong className="block">{alert.title}</strong>
                  <span className="block mt-0.5">{alert.detail}</span>
                </div>
              ))}

              {/* Operations Breakdown */}
              <div className="space-y-2">
                {selectedStageTrace.operations.map((baseOp, opIdx) => {
                  const liveOverride = selectedStageTrace.isRunning
                    ? liveSubstageMap[`${selectedStageTrace.order}:${baseOp.id}`]
                    : undefined;
                  const statusValue = liveOverride?.status ?? baseOp.status;
                  const statusLabel =
                    statusValue === "running"
                      ? "Running"
                      : statusValue === "completed"
                      ? "Completed"
                      : statusValue === "warning"
                      ? "Warning"
                      : statusValue === "failed"
                      ? "Failed"
                      : baseOp.statusLabel;
                  const resultText = liveOverride?.resultText ?? baseOp.resultText;

                  return (
                    <div
                      key={baseOp.id}
                      className="p-3 rounded-xl border border-zinc-200/80 bg-zinc-50/70 space-y-1"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-sans text-xs font-semibold text-zinc-950">
                          {opIdx + 1}. {baseOp.name}
                        </span>
                        <span className="font-mono text-[9px] uppercase font-semibold text-[#0F766E] shrink-0">
                          {statusLabel}
                        </span>
                      </div>
                      <p className="font-sans text-[11px] text-zinc-600 leading-snug">
                        {baseOp.detail}
                      </p>
                      {resultText && (
                        <div className="px-2 py-1 rounded-lg bg-white border border-zinc-200/70 font-mono text-[10px] text-zinc-800 break-words">
                          {resultText}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Stage Input -> Output & Navigation */}
              <div className="space-y-2.5 pt-2 border-t border-zinc-200/70 text-xs">
                {selectedStageTrace.outputItems.length > 0 && (
                  <div className="space-y-1.5">
                    {selectedStageTrace.outputItems.map((item, idx) => (
                      <div
                        key={idx}
                        className={`p-2.5 rounded-xl border ${
                          item.tone === "amber"
                            ? "bg-amber-50/80 border-amber-200/80"
                            : item.tone === "teal"
                            ? "bg-teal-50/60 border-teal-200/70"
                            : "bg-zinc-50 border-zinc-200/70"
                        }`}
                      >
                        <span className="text-[10px] text-zinc-500 block font-sans">
                          {item.label}
                        </span>
                        <span
                          className={`font-semibold block break-words ${
                            item.tone === "amber"
                              ? "text-amber-900"
                              : item.tone === "teal"
                              ? "text-[#0F766E]"
                              : "text-zinc-950"
                          } ${item.tone === "mono" ? "font-mono text-[11px]" : "font-sans"}`}
                        >
                          {item.value}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-200/70">
                  <span className="font-mono text-[10px] uppercase text-zinc-500 block">
                    Backend Summary
                  </span>
                  <span className="font-sans text-zinc-800 mt-0.5 block">
                    {selectedStageTrace.backendSummary ||
                      (selectedStageTrace.isRunning
                        ? "Executing stage computation in backend engine..."
                        : "Pending execution — output will populate once stage completes.")}
                  </span>
                </div>

                {selectedStageTrace.rawOutputData && (
                  <button
                    type="button"
                    onClick={() => setShowRawPayload(!showRawPayload)}
                    className="tx-btn-secondary w-full min-h-[44px] px-3 text-xs font-medium"
                  >
                    {showRawPayload ? "Hide Raw Backend JSON" : "View Raw Backend JSON"}
                  </button>
                )}

                {showRawPayload && selectedStageTrace.rawOutputData && (
                  <pre className="p-3 rounded-xl bg-white border border-zinc-200/70 text-zinc-800 font-mono text-[10px] overflow-x-auto max-h-48">
                    {JSON.stringify(selectedStageTrace.rawOutputData, null, 2)}
                  </pre>
                )}

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    disabled={selectedStageOrder === 0}
                    onClick={() => {
                      setFollowLiveStage(false);
                      setSelectedStageOrder((s) => Math.max(0, s - 1));
                    }}
                    className="tx-btn-secondary min-h-[44px] px-3 text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-40"
                  >
                    <ArrowLeft size={14} />
                    Previous Stage
                  </button>
                  <button
                    type="button"
                    disabled={selectedStageOrder === 7}
                    onClick={() => {
                      setFollowLiveStage(false);
                      setSelectedStageOrder((s) => Math.min(7, s + 1));
                    }}
                    className="tx-btn-secondary min-h-[44px] px-3 text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-40"
                  >
                    Next Stage
                    <ArrowRight size={14} />
                  </button>
                </div>
              </div>
            </section>
          </>
        )}
      </main>

      {/* Pinned Bottom Status Bar Showing Current Active Stage */}
      <div className="fixed bottom-0 inset-x-0 z-40 border-t border-zinc-200/80 bg-white/95 backdrop-blur-md px-4 pt-2.5 apk-safe-bottom">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex items-center gap-2.5">
            {isRunning ? (
              <CircleNotch size={18} className="text-[#0F766E] animate-spin shrink-0" />
            ) : progressSummary.overallStatus === "error" ? (
              <WarningCircle size={18} weight="fill" className="text-rose-600 shrink-0" />
            ) : (
              <CheckCircle size={18} weight="fill" className="text-[#0F766E] shrink-0" />
            )}
            <div className="min-w-0">
              <div className="font-mono text-[11px] font-semibold text-zinc-950 truncate">
                Active Stage {activeStageIndex + 1}/8: {activeStageConfig.label}
              </div>
              <div className="font-sans text-[11px] text-zinc-500 truncate">
                Status: {activeStageStatusLabel} · {progressSummary.stageFractionLabel}
              </div>
            </div>
          </div>

          {isTerminalDone ? (
            <button
              type="button"
              onClick={goToResults}
              className="tx-btn-primary min-h-[44px] px-3.5 text-xs font-medium flex items-center gap-1.5 shrink-0"
            >
              View Results
              <ArrowRight size={14} />
            </button>
          ) : !followLiveStage && isRunning ? (
            <button
              type="button"
              onClick={() => {
                setFollowLiveStage(true);
                setSelectedStageOrder(autoFocusOrder);
              }}
              className="tx-btn-secondary min-h-[44px] px-3 text-xs font-medium border-[#0F766E] text-[#0F766E] flex items-center gap-1.5 shrink-0"
            >
              <Eye size={14} />
              Follow Live
            </button>
          ) : progressSummary.overallStatus === "error" ? (
            <button
              type="button"
              onClick={() => navigate("/pipeline")}
              className="tx-btn-secondary min-h-[44px] px-3 text-xs font-medium shrink-0"
            >
              Retry Setup
            </button>
          ) : (
            <span className="font-mono text-[11px] text-[#0F766E] bg-teal-50 px-2.5 py-1.5 rounded-lg border border-teal-200/70 shrink-0">
              Running
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
