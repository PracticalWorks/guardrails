import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { onTestFinished, test } from "vitest";
import { MAX_RULES_CHARS } from "./lib/session-rules.mjs";

const BIN = fileURLToPath(new URL("./bin/factory-guardrails.mjs", import.meta.url));

function repo(rules) {
  const root = mkdtempSync(join(tmpdir(), "session-rules-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
  for (const k of ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[k];
  execFileSync("git", ["init", "-q"], { cwd: root, env });
  if (rules !== undefined) {
    mkdirSync(join(root, ".guardrails"));
    writeFileSync(join(root, ".guardrails/session-rules.md"), rules);
  }
  return {
    run: (cmd) => execFileSync("node", [BIN, cmd], { cwd: root, env, encoding: "utf8" }),
    remove: () => rmSync(join(root, ".guardrails/session-rules.md")),
    settings: () => JSON.parse(readFileSync(join(root, ".claude/settings.json"), "utf8")),
    write: (s) => (mkdirSync(join(root, ".claude"), { recursive: true }), writeFileSync(join(root, ".claude/settings.json"), JSON.stringify(s))),
  };
}

test("install wires the hook for every kind of session start, once", () => {
  const r = repo("Our side first.");
  r.run("install");
  r.run("install");
  const groups = r.settings().hooks.SessionStart;
  assert.equal(groups.length, 1);
  assert.equal(groups[0].matcher, undefined, "a matcher would skip resume or compact");
  assert.match(groups[0].hooks[0].command, /factory-guardrails session-rules$/);
  assert.match(r.run("status"), /session rules: .*session-rules/);
});

test("a repo without the file gets no entry and loads nothing", () => {
  const r = repo();
  r.run("install");
  assert.equal(r.settings().hooks.SessionStart, undefined);
  assert.equal(r.run("session-rules"), "");
});

test("removing the file and installing again removes the entry", () => {
  const r = repo("Our side first.");
  r.run("install");
  r.remove();
  r.run("install");
  assert.equal(r.settings().hooks.SessionStart, undefined);
  assert.equal(r.settings().hooks.PreToolUse.length, 1, "the secret guard stays");
});

test("uninstall removes ours and keeps the repo's own SessionStart hook", () => {
  const r = repo("Our side first.");
  const own = { hooks: [{ type: "command", command: "echo hi" }] };
  r.write({ hooks: { SessionStart: [own] } });
  r.run("install");
  assert.equal(r.settings().hooks.SessionStart.length, 2);
  r.run("uninstall");
  assert.deepEqual(r.settings().hooks, { SessionStart: [own] });
});

test("prints the rules whole, and says so when they are too long to load", () => {
  assert.equal(repo("One.\n\nTwo.\n").run("session-rules"), "One.\n\nTwo.\n");
  const long = repo("x".repeat(MAX_RULES_CHARS + 1)).run("session-rules");
  assert.match(long, /too long to load whole/);
  assert.ok(long.length < 500);
});
