// The rules a repo wants in front of Claude in every session, from its own private
// `.guardrails/session-rules.md`. A SessionStart hook's stdout is added to the session.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const RULES_FILE = join(".guardrails", "session-rules.md");
/** Claude Code swaps hook output past 10,000 characters for a file path and a preview. */
export const MAX_RULES_CHARS = 9_500;

/** The text to load. Rules that would be cut say so first: a rule nobody saw must not look loaded. */
export function sessionRules(root) {
  const file = join(root, RULES_FILE);
  if (!existsSync(file)) return "";
  const rules = readFileSync(file, "utf8").trim();
  if (rules.length <= MAX_RULES_CHARS) return `${rules}\n`;
  return `These rules are too long to load whole (${rules.length} characters, limit ${MAX_RULES_CHARS}). Read ${RULES_FILE} before doing anything else, and tell the person to shorten it.\n`;
}
