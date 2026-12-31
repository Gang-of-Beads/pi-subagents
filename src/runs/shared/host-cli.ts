import * as fs from "node:fs";
import * as nodeModule from "node:module";
import * as path from "node:path";
import { resolvePackageSubpath } from "../background/runner-aliases.ts";

function matcherRelease(version: unknown): "affected" | "patched" | "unknown" {
	const parts = typeof version === "string" && /^11\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
	if (!parts) return "unknown";
	return parts[1] === "0" && Number(parts[2]) < 25 ? "affected" : "patched";
}

function ownedFile(root: string, file: string): boolean {
	return file.startsWith(root + path.sep) && fs.realpathSync(file) === file && fs.statSync(file).isFile();
}

function patchedMatcher(dir: string): boolean {
	const manifest = path.join(dir, "package.json");
	if (!ownedFile(dir, manifest)) return false;
	const pkg = JSON.parse(fs.readFileSync(manifest, "utf8"));
	if (pkg?.name !== "minimatch" || matcherRelease(pkg.version) !== "patched") return false;
	const entry = resolvePackageSubpath(dir, ".");
	return entry !== undefined && ownedFile(dir, entry);
}

/**
 * Pi's bundled CLI embeds its pinned matcher. For GHSA-p9q2-3w37-w9wr, use the
 * same package's JS entry only when all three SDK imports see a repaired copy.
 */
export function patchedHostCli(root: string, bin: string, matcher: unknown): string | undefined {
	if (path.relative(root, bin) !== path.join("dist", "bundle", "cli.js") || matcherRelease(matcher) !== "affected") return undefined;
	try {
		const dist = path.join(root, "dist");
		if (!ownedFile(dist, bin)) return undefined;
		if (!["cli.js", "cli/setup.js", "cli/args.js", "main.js"].every(file => ownedFile(dist, path.join(dist, file)))) return undefined;
		const matchers = new Set<string>();
		for (const source of ["package-manager.js", "model-resolver.js", "tools/find.js"]) {
			const file = path.join(dist, "core", source);
			if (!ownedFile(dist, file)) return undefined;
			const manifest = nodeModule.findPackageJSON("minimatch", file);
			if (!manifest) return undefined;
			matchers.add(fs.realpathSync(path.dirname(manifest)));
		}
		return [...matchers].every(patchedMatcher) ? path.join(dist, "cli.js") : undefined;
	} catch {
		return undefined;
	}
}
