import { isRetryableAssistantError, type AssistantMessage } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ModelRuntime } from "@earendil-works/pi-coding-agent";

/**
 * OpenAI ends a Responses stream 15 minutes after it starts, finished or not, with an error that reads
 * like a dropped connection (openai/codex#51886). Pi tries a failed summary again, up to three times by
 * default, so a child whose compaction needs longer sent its whole history four times and held its parent
 * for an hour.
 *
 * Pi decides whether to try again from the error's words alone. A summary that fails at that mark gets
 * words Pi does not retry. Every other failure, and every ordinary reply, reaches Pi unchanged. PI WEB does
 * the same for the sessions it opens, but a child has a model runtime of its own.
 */

const RESPONSE_LIMIT_MS = 15 * 60_000;

/** The child also counts the sign-in and the upload of its history, and its clock is not the provider's. */
const MARK = { from: RESPONSE_LIMIT_MS - 5_000, until: RESPONSE_LIMIT_MS + 30_000 };

const ENDED_AT_LIMIT = "the provider ended the response after 15 minutes, before the summary was complete. Another model, or asking for a shorter summary, may finish in time";

/** Pi's summaries, of a history or of a branch, are the requests it asks the provider not to cache. */
function isSummaryRequest(options: Parameters<ModelRuntime["streamSimple"]>[2]): boolean {
	return options?.cacheRetention === "none";
}

/** A request no provider answered has no response id, however long its timeouts and retries took together. */
function withoutRetryAtLimit(message: AssistantMessage, elapsedMs: number): AssistantMessage {
	const endedAtLimit = message.responseId !== undefined && elapsedMs >= MARK.from && elapsedMs < MARK.until && message.api.endsWith("responses") && isRetryableAssistantError(message);
	return endedAtLimit ? { ...message, errorMessage: ENDED_AT_LIMIT } : message;
}

/**
 * Wraps the runtime, not a session's stream function: Pi recognizes that function by identity and would
 * resolve credentials another way for a replaced one.
 */
export function endSummariesAtResponseLimit(runtime: Pick<ModelRuntime, "streamSimple">): void {
	const streamSimple = runtime.streamSimple;
	runtime.streamSimple = (model, context, options) => {
		const startedAt = performance.now();
		const stream = streamSimple.call(runtime, model, context, options);
		if (!isSummaryRequest(options)) return stream;
		const result = stream.result.bind(stream);
		stream.result = async () => withoutRetryAtLimit(await result(), performance.now() - startedAt);
		return stream;
	};
}

/**
 * Pi summarizes before every further step of a child that stays over its threshold, and the next history is
 * longer still, so each step cost another 15 minutes. After such a failure the child works on, and the next
 * summary waits until half of the room that was left is used. It is not given up for good: a request that
 * overflows is no certain rescue, as Pi does not recognize the overflow of a model that answers under another
 * provider's name.
 */
export function spaceThresholdSummaries(api: ExtensionAPI): void {
	let next = 0;
	let waitUntil = 0;
	api.on("session_before_compact", ({ reason, preparation: { tokensBefore, settings } }, ctx) => {
		if (reason === "threshold" && tokensBefore < waitUntil) return { cancel: true };
		// Providers let a child pass the window Pi goes by, where it only marks a price, and a router has none before its first answer.
		const left = (ctx.getContextUsage()?.contextWindow ?? Infinity) - tokensBefore;
		next = tokensBefore + (left > 0 ? Math.min(settings.reserveTokens, left) : settings.reserveTokens) / 2;
		return undefined;
	});
	api.on("session_compact_failed", ({ errorMessage }) => {
		if (errorMessage?.includes(ENDED_AT_LIMIT)) waitUntil = next;
	});
	api.on("session_compact", () => {
		waitUntil = 0;
	});
}
