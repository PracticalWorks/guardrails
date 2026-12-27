// The Claude Code half of the message guard: a PreToolUse hook on tools that draft
// or send a message. Reads the repo's private `.guardrails/message-policy.md` and
// asks a separate Claude Code run to judge the text against it.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkMessage } from "./message-guard.mjs";

export const POLICY_FILE = join(".guardrails", "message-policy.md");
/** Tools on any MCP server that write a message to someone. */
export const MESSAGE_TOOLS =
  "^mcp__.*__(factory_mail_draft|factory_mail_draft_edit|factory_mail_event|factory_message|create_draft|update_draft|send_message|send_email|reply|forward)$";
const JUDGE_MS = 75_000;

const TEXT_KEY = /^(body|html|htmlbody|text|textbody|message|content|comment|note|description|markdown)$/i;
const TO_KEY = /^(to|cc|bcc|recipient|recipients|attendees)$/i;
/** File bytes cannot be judged as text. The judge is told one is attached. */
const isBytes = (key, v) => /base64/i.test(key) || (v.length > 2_000 && !/\s/.test(v));

/** Every string in the call, labelled by key, and whether one of them is the message itself. */
export function messageOf(input) {
  const parts = [];
  const to = [];
  let hasBody = false;
  const walk = (value, key) => {
    if (typeof value === "string") {
      if (!value.trim()) return;
      if (isBytes(key, value)) return void parts.push(`${key}: [attached file, contents not checked]`);
      if (TO_KEY.test(key)) to.push(value);
      if (TEXT_KEY.test(key)) hasBody = true;
      parts.push(`${key}: ${value}`);
    } else if (Array.isArray(value)) value.forEach((v) => walk(v, key));
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) walk(v, TO_KEY.test(key) ? key : k);
  };
  walk(input ?? {}, "");
  return { text: hasBody ? parts.join("\n") : "", recipient: to.join(", ") };
}

/** A fresh run with no tools, settings or hooks, so nothing in this session sways it. */
export function claudeJudge(prompt) {
  return new Promise((resolve, reject) => {
    const args = ["-p", "--model", "sonnet", "--tools", "", "--strict-mcp-config", "--setting-sources", ""];
    const child = spawn("claude", args, { cwd: tmpdir(), stdio: ["pipe", "pipe", "ignore"] });
    // Not spawn's own `timeout`: its timer outlives a failed spawn and holds the process open.
    const timer = setTimeout(() => child.kill("SIGKILL"), JUDGE_MS);
    const fail = (err) => (clearTimeout(timer), reject(err));
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.on("error", fail);
    child.stdin.on("error", fail);
    child.on("close", (code) => (code === 0 ? (clearTimeout(timer), resolve(out)) : fail(new Error(`judge exited ${code}`))));
    child.stdin.end(prompt);
  });
}

/** The hook's stdout for one tool call: a deny decision, or "" to let the call through to its normal permission. */
export async function messageHook(stdin, root, judge = claudeJudge) {
  const deny = (reason) =>
    JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `Message guard: ${reason}` } });
  try {
    const { text, recipient } = messageOf(JSON.parse(stdin).tool_input);
    const file = join(root, POLICY_FILE);
    const policy = existsSync(file) ? readFileSync(file, "utf8") : "";
    const verdict = await checkMessage({ text, policy, recipient, judge });
    if (verdict.ok) return "";
    const next = {
      sensitive: "Nobody can approve this. Take it out; a person shares that kind of detail themselves.",
      policy: "Tell the person you work for what this gives up and what our position is. Do not reword it to get past this check.",
      unchecked: "It stays unsent until the check can run or a person sends it themselves.",
    }[verdict.kind];
    return deny(`refused, ${verdict.reason}. ${next}`);
  } catch {
    return deny("refused, the check could not read this call.");
  }
}
