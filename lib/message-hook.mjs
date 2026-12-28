// The Claude Code half of the message guard: a PreToolUse hook on tools that draft or
// send a message. Fixed rules only. A send always asks the person; a draft asks when its
// wording may give something away; a card, password or key is refused.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkMessage } from "./message-guard.mjs";

export const MESSAGE_RULES_FILE = join(".guardrails", "message-rules.json");
/** Tools on any MCP server that write a message to someone. */
export const MESSAGE_TOOLS =
  "^mcp__.*__(factory_mail_draft|factory_mail_draft_edit|factory_mail_event|factory_message|create_draft|update_draft|send_message|send_email|reply|forward)$";

const TEXT_KEY = /^(body|html|htmlbody|text|textbody|message|content|comment|note|description|markdown)$/i;
/** File bytes cannot be read as text. */
const isBytes = (key, v) => /base64/i.test(key) || (v.length > 2_000 && !/\s/.test(v));

/** Of those, the ones that leave at once. */
const SENDS = /__(?:factory_mail_event|factory_message|send_message|send_email|reply|forward)$/;

/** Every string in the call, labelled by key; empty when none of them is the message itself. */
export function messageOf(input) {
  const parts = [];
  let hasBody = false;
  const walk = (value, key) => {
    if (typeof value === "string") {
      if (!value.trim()) return;
      if (isBytes(key, value)) return void parts.push(`${key}: [attached file, contents not checked]`);
      if (TEXT_KEY.test(key)) hasBody = true;
      parts.push(`${key}: ${value}`);
    } else if (Array.isArray(value)) value.forEach((v) => walk(v, key));
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) walk(v, k);
  };
  walk(input ?? {}, "");
  return hasBody ? parts.join("\n") : "";
}

/** The hook's stdout for one tool call: deny, ask the person, or "" to let the call through to its normal permission. */
export function messageHook(stdin, root) {
  const answer = (permissionDecision, reason) =>
    JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision, permissionDecisionReason: `Message guard: ${reason}` } });
  try {
    const { tool_name, tool_input } = JSON.parse(stdin);
    const file = join(root, MESSAGE_RULES_FILE);
    const { minPercent } = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    if (minPercent !== undefined && typeof minPercent !== "number") throw new Error("minPercent must be a number");
    const verdict = checkMessage({ text: messageOf(tool_input), minPercent });
    if (verdict.kind === "sensitive") return answer("deny", `refused, ${verdict.reason}. Nobody can approve this. Take it out; a person shares that kind of detail themselves.`);
    if (!verdict.ok) return answer("ask", `${verdict.reason}. Approve only if you agreed to it.`);
    return SENDS.test(tool_name) ? answer("ask", "this sends a message now.") : "";
  } catch {
    return answer("ask", "the rules could not read this call. Look at it yourself before you approve.");
  }
}
