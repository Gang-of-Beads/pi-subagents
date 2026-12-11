import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import { defaultRunStateRoot } from "../../src/shared/types.ts";

// The web page resolves the same directory in web/src/server/runs.ts runStateRoot; these cases mirror its test.
describe("defaultRunStateRoot", () => {
	const noHome = () => "/unused";

	it("defaults to subagent-runs in pi's agent directory under HOME", () => {
		assert.equal(defaultRunStateRoot({ HOME: "/h" }, noHome), join("/", "h", ".pi", "agent", "subagent-runs"));
	});

	it("expands a home-relative PI_CODING_AGENT_DIR", () => {
		assert.equal(defaultRunStateRoot({ HOME: "/h", PI_CODING_AGENT_DIR: "~" }, noHome), join("/", "h", "subagent-runs"));
		assert.equal(defaultRunStateRoot({ HOME: "/h", PI_CODING_AGENT_DIR: "~/x" }, noHome), join("/", "h", "x", "subagent-runs"));
	});

	it("uses an absolute PI_CODING_AGENT_DIR as is", () => {
		assert.equal(defaultRunStateRoot({ PI_CODING_AGENT_DIR: "/abs" }, noHome), join("/", "abs", "subagent-runs"));
	});

	it("falls back to the OS home directory without HOME", () => {
		assert.equal(defaultRunStateRoot({}, () => "/fallback"), join("/", "fallback", ".pi", "agent", "subagent-runs"));
	});
});
