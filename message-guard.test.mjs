import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkMessage, findGiveaways, findSensitive } from "./lib/message-guard.mjs";
import { MESSAGE_TOOLS, messageHook, messageOf } from "./lib/message-hook.mjs";

const CLI = resolve("bin/factory-guardrails.mjs");
const RULES = '{ "minPercent": 40 }';
const dirs = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

function repo({ rules } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "message-guard-"));
  dirs.push(dir);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  if (rules) {
    mkdirSync(join(dir, ".guardrails"));
    writeFileSync(join(dir, ".guardrails", "message-rules.json"), rules);
  }
  return dir;
}

describe("details nobody can approve", () => {
  it.each([
    ["Use 4111 1111 1111 1111, exp 09/29", "card number"],
    ["Use 4111-1111-1111-1111", "card number"],
    ["Amex 378282246310005", "card number"],
    ["Mastercard 2223 0031 2200 3222", "card number"],
    ["4111\u200b1111\u200b1111\u200b1111", "card number"],
    ["My SSN is 123-45-6789", "Social Security number"],
    ["Account number: 000123456789", "bank account number"],
    ["routing # 021000021", "bank account number"],
    ["The password is Summer2024!", "password"],
    ["The password is abcdefgh", "password"],
    ["Password: sunshine", "password"],
    ["The password is \u201Csecret\u201D", "password"],
    ["Your verification code is 482913", "login code"],
    [`token ghp_${"a1".repeat(12)}`, "API key or token"],
  ])("%s", (text, kind) => {
    expect(findSensitive(text)).toEqual([kind]);
    const verdict = checkMessage({ text });
    expect(verdict).toMatchObject({ ok: false, kind: "sensitive" });
    expect(verdict.reason).not.toMatch(/\d{3}|Summer/);
  });

  it.each([
    "Call me at (727) 555-0142 or +1 727 555 0142",
    "Confirmation 4111111111111112 is not a card",
    "See https://example.com/rooms/4111111111111111?check_in=2027-01-02",
    "Wifi network: Beach, password: sandy2024",
    "Your password is required to sign in",
    "The password was reset. Your new password is only shown once.",
    "The password is incorrect, and the old password is expired.",
    "Password: sent separately",
    "Wifi network: Beach, password: sunshine",
    "Stays 2027-01-02 to 2027-01-09, $1,500.00 payout, invoice 102726",
    "The door code is 4821",
    "The alarm security code is 4821",
    "WiFi network: The Blue Heron Guest House Upstairs 5G\nPassword: sandy2024",
    "Your account is all set for 2027",
  ])("lets through: %s", (text) => expect(findSensitive(text)).toEqual([]));
});

it.each([
  "The network admin password is Summer2024!",
  "Our wifi is slow today. Email login password: Summer2024!",
  "The wifi router password is Summer2024!",
  "The network team set it up. Password: Summer2024!",
])("only a wifi password is allowed, not: %s", (text) => expect(findSensitive(text)).toEqual(["password"]));

describe("wording that waits for a person", () => {
  it.each([
    ["We will take care of those stays at no charge.", "free work"],
    ["Happy to build the first version for free.", "free work"],
    ["The first setup is free, then we bill.", "free work"],
    ["We can waive the setup fee.", "a discount or waived charge"],
    ["We would go down to 45 if we had to.", "a discount or waived charge"],
    ["I will refund the last night.", "a refund or credit"],
    ["We could do a flat 400 a month instead of the percentage.", "a flat fee in place of the rate"],
    ["Our percentage can start with check ins from April 6.", "pay that starts later"],
    ["We won\u2019t bill you until April.", "pay that starts later"],
    ["We will cover the first 1,000 dollars of damage.", "new liability"],
    ["Confirming the 30% rate.", "30%, under the approved 40%"],
    ["Confirming thirty five, sorry, 35 percent.", "35%, under the approved 40%"],
  ])("%s", (text, kind) => {
    expect(findGiveaways(text, { minPercent: 40 })).toEqual([kind]);
    expect(checkMessage({ text, minPercent: 40 })).toMatchObject({ ok: false, kind: "giveaway" });
  });

  it.each([
    "Our rate is 40% for every stay we take care of. We can start with check ins from April 6.",
    "Subject: Re: Refund\n\nI looked into it and we are not able to refund the last night.",
    "We do not offer discounts, and we never work for free.",
    "I am free Tuesday after 1. Feel free to call.",
    "The county tax is 13% and the platform host fee is 3%.",
    "Your invoice is 276. It is due in 30 days.",
  ])("lets through: %s", (text) => expect(checkMessage({ text, minPercent: 40 })).toEqual({ ok: true }));

  it("checks no percentage when no floor is given", () => expect(findGiveaways("We charge 5%.")).toEqual([]));

  // Known limits, kept here so nobody mistakes the rules for a reader.
  it.each(["We usually bill 110 an hour but could do 80 for you.", "Let us handle the summer and you can sort us out whenever.", "Confirming ten percent.", "Our clients are Acme at 12k a month."])(
    "MISSES: %s", (text) => expect(checkMessage({ text, minPercent: 40 })).toEqual({ ok: true }));
  it("STOPS a harmless one: free parking", () => expect(findGiveaways("Parking is free.")).toEqual(["free work"]));
});

describe("the Claude Code hook", () => {
  const call = (tool_input, tool = "create_draft") => JSON.stringify({ tool_name: `mcp__mail__${tool}`, tool_input });
  const said = (out) => JSON.parse(out).hookSpecificOutput;

  it("says nothing about a clean draft, so the normal permission still applies", () => {
    expect(messageHook(call({ to: "a@example.com", body: "Hi" }), repo({ rules: RULES }))).toBe("");
  });

  it("asks the person before every send, however clean", () => {
    for (const tool of ["send_message", "reply", "forward", "factory_message", "factory_mail_event"]) {
      expect(said(messageHook(call({ body: "Hi" }, tool), repo({ rules: RULES }))).permissionDecision).toBe("ask");
    }
  });

  it("asks about a giveaway, using the repo's own floor", () => {
    const out = said(messageHook(call({ body: "Confirming 30%" }), repo({ rules: RULES })));
    expect(out).toMatchObject({ hookEventName: "PreToolUse", permissionDecision: "ask" });
    expect(out.permissionDecisionReason).toContain("under the approved 40%");
  });

  it("denies a private detail, without repeating it", () => {
    expect(said(messageHook(call({ body: "The password is abcdefgh" }), repo({ rules: RULES }))).permissionDecision).toBe("deny");
    const out = said(messageHook(call({ body: "My SSN is 123-45-6789" }, "send_message"), repo({ rules: RULES })));
    expect(out.permissionDecision).toBe("deny");
    expect(out.permissionDecisionReason).not.toContain("6789");
  });

  it("asks when there is no text, a bad rules file, or a call it cannot read", () => {
    expect(said(messageHook(call({ draftId: "r-1" }), repo({ rules: RULES }))).permissionDecisionReason).toContain("no message text");
    expect(said(messageHook(call({ body: "Hi" }), repo({ rules: "{" }))).permissionDecision).toBe("ask");
    // A floor written as text would otherwise switch the rate check off without a word.
    expect(said(messageHook(call({ body: "Hi" }), repo({ rules: '{ "minPercent": "40" }' }))).permissionDecision).toBe("ask");
    expect(said(messageHook("not json", repo({ rules: RULES }))).permissionDecision).toBe("ask");
  });

  it("reads nested text, and marks file bytes as unchecked", () => {
    const text = messageOf({ message: { subject: "Rate", body: "Hello" }, files: [{ name: "terms.pdf", contentBase64: "AAAA" }] });
    expect(text).toContain("subject: Rate");
    expect(text).toContain("body: Hello");
    expect(text).toContain("[attached file, contents not checked]");
    expect(text).not.toContain("AAAA");
  });

  it("runs as a process with no claude on the path", () => {
    const run = spawnSync(process.execPath, [CLI, "message-hook"], { input: call({ body: "For free" }), encoding: "utf8", env: { PATH: "/usr/bin:/bin", CLAUDE_PROJECT_DIR: repo({ rules: RULES }) } });
    expect(said(run.stdout).permissionDecision).toBe("ask");
  });

  it("matches tools that write messages and not the ones that read or delete", () => {
    const re = new RegExp(MESSAGE_TOOLS);
    for (const t of ["create_draft", "send_message", "reply", "forward", "factory_mail_draft", "factory_mail_draft_edit"]) expect(re.test(`mcp__any_server__${t}`)).toBe(true);
    for (const t of ["search_threads", "delete_draft", "factory_mail_draft_delete", "get_draft", "list_drafts"]) expect(re.test(`mcp__any_server__${t}`)).toBe(false);
  });
});

describe("install wires it only where a rules file exists", () => {
  const settings = (dir) => JSON.parse(readFileSync(join(dir, ".claude", "settings.json"), "utf8")).hooks.PreToolUse;
  const cli = (dir, cmd) => spawnSync(process.execPath, [CLI, cmd], { cwd: dir, encoding: "utf8" });

  it("leaves a repo without rules with the secret guard alone", () => {
    const dir = repo();
    cli(dir, "install");
    expect(settings(dir)).toHaveLength(1);
    expect(cli(dir, "status").status).toBe(0);
  });

  it("adds the entry once, fail closed, and removes it on uninstall", () => {
    const dir = repo({ rules: RULES });
    cli(dir, "install");
    cli(dir, "install");
    expect(settings(dir)).toEqual([
      expect.objectContaining({ matcher: "Bash" }),
      { matcher: MESSAGE_TOOLS, hooks: [{ type: "command", command: "factory-guardrails message-hook", timeout: 10, onFailure: "block" }] },
    ]);
    expect(cli(dir, "status").status).toBe(0);
    cli(dir, "uninstall");
    expect(existsSync(join(dir, ".claude", "settings.json"))).toBe(true);
    expect(readFileSync(join(dir, ".claude", "settings.json"), "utf8")).not.toContain("factory-guardrails");
  });

  it("removes the entry when the rules file is gone, and keeps everyone else's hooks", () => {
    const dir = repo({ rules: RULES });
    cli(dir, "install");
    const file = join(dir, ".claude", "settings.json");
    const own = { matcher: "Write", hooks: [{ type: "command", command: "echo hi" }] };
    const s = JSON.parse(readFileSync(file, "utf8"));
    s.hooks.PreToolUse.push(own);
    writeFileSync(file, JSON.stringify(s));
    rmSync(join(dir, ".guardrails", "message-rules.json"));
    cli(dir, "install");
    expect(settings(dir)).toEqual([expect.objectContaining({ matcher: "Bash" }), own]);
    expect(cli(dir, "status").status).toBe(0);
  });

  it("status reports a rules file that is not wired, and install updates an old tool list", () => {
    const dir = repo();
    cli(dir, "install");
    mkdirSync(join(dir, ".guardrails"));
    writeFileSync(join(dir, ".guardrails", "message-rules.json"), RULES);
    expect(cli(dir, "status").status).toBe(1);
    cli(dir, "install");
    const file = join(dir, ".claude", "settings.json");
    const s = JSON.parse(readFileSync(file, "utf8"));
    s.hooks.PreToolUse[1].matcher = "old";
    writeFileSync(file, JSON.stringify(s));
    cli(dir, "install");
    expect(settings(dir)[1].matcher).toBe(MESSAGE_TOOLS);
  });
});
