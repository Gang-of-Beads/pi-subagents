import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { isRetryableAssistantError, type AssistantMessage } from "@earendil-works/pi-ai";
import { endSummariesAtResponseLimit, spaceThresholdSummaries } from "../../src/runs/shared/summary-response-limit.ts";

const MINUTE = 60_000;
const DROPPED = "terminated";

/** What a child's runtime answers when its provider ends the stream after `elapsedMs`. */
async function answered(elapsedMs: number, options: { cacheRetention?: "none"; api?: string; errorMessage?: string; responseId?: string } = {}): Promise<AssistantMessage> {
	let now = 0;
	mock.restoreAll();
	mock.method(performance, "now", () => now);
	const message = { role: "assistant", content: [], stopReason: "error", api: options.api ?? "openai-codex-responses", provider: "openai", model: "m", errorMessage: options.errorMessage ?? DROPPED, responseId: "responseId" in options ? options.responseId : "r" } as unknown as AssistantMessage;
	const runtime = { streamSimple: () => ({ result: async () => { now = elapsedMs; return message; } }) } as unknown as Parameters<typeof endSummariesAtResponseLimit>[0];
	endSummariesAtResponseLimit(runtime);
	return runtime.streamSimple({} as never, {} as never, { cacheRetention: "cacheRetention" in options ? options.cacheRetention : "none" }).result();
}

describe("a child's summary at the provider's 15-minute limit", () => {
	afterEach(() => mock.restoreAll());

	it("is not tried again", async () => {
		const message = await answered(15 * MINUTE);
		assert.equal(isRetryableAssistantError(message), false);
		assert.match(message.errorMessage ?? "", /ended the response after 15 minutes/);
	});

	it("leaves every other failure to Pi's retries", async () => {
		const others: Parameters<typeof answered>[] = [
			[7 * MINUTE], [20 * MINUTE],
			[15 * MINUTE, { api: "anthropic-messages" }],
			[15 * MINUTE, { cacheRetention: undefined }],
			[15 * MINUTE, { errorMessage: "invalid request" }],
			[15 * MINUTE, { responseId: undefined }],
		];
		for (const other of others) assert.doesNotMatch((await answered(...other)).errorMessage ?? "", /15 minutes/, JSON.stringify(other));
	});

	it("waits for the next one until half of the room that was left is used", async () => {
		const handlers = new Map<string, (event: unknown, ctx?: unknown) => unknown>();
		let contextWindow: number | undefined = 200_000;
		spaceThresholdSummaries({ on: (event: string, handler: (event: unknown) => unknown) => handlers.set(event, handler) } as never);
		const before = (tokensBefore: number, reason = "threshold") => handlers.get("session_before_compact")!({ reason, preparation: { tokensBefore, settings: { reserveTokens: 40_000 } } }, { getContextUsage: () => contextWindow && { contextWindow } });
		const failed = (errorMessage?: string) => handlers.get("session_compact_failed")!({ errorMessage });
		const limit = `Auto-compaction failed: ${(await answered(15 * MINUTE)).errorMessage}`;
		assert.equal(before(160_000), undefined);
		failed("Auto-compaction failed: terminated");
		assert.equal(before(161_000), undefined, "another failure may pass");
		failed(limit);
		assert.deepEqual(before(180_000), { cancel: true });
		failed(undefined);
		assert.equal(before(170_000, "overflow"), undefined);
		assert.deepEqual(before(180_499), { cancel: true });
		assert.equal(before(180_500), undefined);
		failed(limit);
		assert.deepEqual(before(190_000), { cancel: true });
		assert.equal(before(191_000), undefined, "before the window is full");
		for (const full of [200_000, undefined]) {
			contextWindow = full;
			assert.equal(before(300_000), undefined);
			failed(limit);
			assert.deepEqual(before(319_000), { cancel: true }, "a provider that lets a child pass the window");
			assert.equal(before(320_000), undefined);
			handlers.get("session_compact")!({});
		}
		failed(limit);
		handlers.get("session_compact")!({});
		assert.equal(before(160_000), undefined, "a summary that was made starts over");
	});
});
