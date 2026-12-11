/**
 * The one line a subagent notice shows. These messages are addressed to the
 * agent, but they are displayed, so a reader is entitled to know which run
 * they came from rather than reading "Unrecognized message".
 */

export interface NoticeSummary {
  title: string;
  detail: string | undefined;
}

const TITLES: Record<string, string> = {
  "subagent-notify": "Subagent finished",
  "subagent-incremental-child-notify": "Subagent progress",
  "subagent_control_notice": "Subagent control",
  "subagent_steering_notice": "Subagent steering",
  "subagent_supervisor_reply": "Reply to a subagent",
  "subagent-compaction-resume": "Subagent resumed after compaction",
};

function readString(payload: unknown, key: string): string | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const value: unknown = Reflect.get(payload, key);
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** A finished run's state as the reader should see it: a run whose process died was interrupted, not failed. */
function runState(run: unknown): string | undefined {
  return readString(run, "endReason") === "interrupted" ? "interrupted" : readString(run, "status") ?? readString(run, "outcome");
}

function runLine(run: unknown): string | undefined {
  const runId = readString(run, "runId");
  const parts = [readString(run, "agent"), runState(run), runId === undefined ? undefined : `run ${runId}`].filter((part): part is string => part !== undefined);
  return parts.length === 0 ? undefined : parts.join(" · ");
}

/** The runs a notice is about: a completion notice lists them in `runs`, the others describe one run at the top. */
function runsOf(payload: unknown): unknown[] {
  const runs: unknown = typeof payload === "object" && payload !== null ? Reflect.get(payload, "runs") : undefined;
  return Array.isArray(runs) && runs.length > 0 ? runs : [payload];
}

const FINISHED_TITLES: Record<string, string> = {
  completed: "Subagent finished",
  failed: "Subagent failed",
  stopped: "Subagent stopped",
  paused: "Subagent paused",
  interrupted: "Subagent interrupted",
};

export function noticeSummary(tag: string, payload: unknown): NoticeSummary {
  const runs = runsOf(payload);
  const lines = runs.map(runLine).filter((line): line is string => line !== undefined);
  const states = new Set(runs.map(runState));
  const [only] = states;
  const finished = tag !== "subagent-notify" ? undefined : states.size === 1 && only !== undefined ? FINISHED_TITLES[only] : runs.length > 1 ? `${String(runs.length)} subagent runs ended` : undefined;
  return {
    title: finished ?? TITLES[tag] ?? "Subagent message",
    detail: lines.length === 0 ? undefined : lines.join("; "),
  };
}
