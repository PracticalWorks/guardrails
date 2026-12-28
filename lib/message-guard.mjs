// Checks one outbound message with fixed rules. No model reads it, so it is free,
// instant and gives the same answer every time. Two layers:
//
//   1. findSensitive: cards, bank details, SSNs, passwords, keys and login codes.
//      Nobody can approve these. (A wifi password is not one: guests are given it.)
//   2. findGiveaways: wording that offers money or terms away, and a percentage under
//      your floor. These are not refused: they wait for a person's yes.
//
// Rules match words, not meaning. A giveaway nobody wrote a rule for gets through, so
// the real gate on anything that matters is a person approving the send.

const KEYS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}/,
  /\bnpm_[A-Za-z0-9]{30,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bsk[-_][A-Za-z0-9_-]{20,}/,
  /\bAIza[A-Za-z0-9_-]{30,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
];
const URLS = /\bhttps?:\/\/\S+/gi;
// Mastercard also uses 22 to 27. Not 20 or 21, which start a date.
const CARD = /(?<![\dA-Za-z])(?:[3-6]\d|2[2-7])(?:[ .-]?\d){11,17}(?![\dA-Za-z])/g;
const SSN = /(?<![\d-])(?!000|666|9\d\d)\d{3}[- ](?!00)\d{2}[- ](?!0000)\d{4}(?![\d-])/;
const BANK = /\b(?:account|acct|routing|aba|iban|sort code)\b[^\n\d]{0,25}(?:[A-Z]{2}\d{2}[ ]?)?\d(?:[ -]?\d){5,20}/i;
const PASSWORD = /\b(?:password|passcode|passphrase|pwd)\b\s*(?:is|was|:|=)\s*(["'`\u201C\u2018]?)(\S{4,})/gi;
/** Words that follow "password is" in a sentence about one. Anything else is taken as the password. */
const NOT_A_PASSWORD = new Set(
  ("about above active allowed already also always being below blank case changed changing compromised correct created different disabled easy empty enabled " +
    "encrypted enough entered expired expiring fine for from given good hidden incorrect invalid just kept known locked longer lost missing more needed never " +
    "none only optional private protected provided ready required reset safe same saved secret secure sensitive sent separate shared short shown still stored " +
    "strong strongly temporary that there this through unchanged under unique unknown updated used valid very weak what with working wrong your").split(" "),
);
const LOGIN_CODE = /\b(?:verification|login|log-in|sign-?in|one[- ]time|2fa|mfa|authentication)\s+(?:code|pin)\b[^\n\d]{0,15}\d(?:[ -]?\d){3,7}\b/i;

function luhn(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1 && (d *= 2) > 9) d -= 9;
    sum += d;
  }
  return sum % 10 === 0;
}

/** One plain form, so a zero-width space or a full-width digit hides nothing. */
const plain = (text) => String(text).normalize("NFKC").replace(/[\u00AD\u200B-\u200F\u2060\uFEFF]/g, "");

const WIFI = /\bwi-?fi\b|\bwireless\b|\bnetwork(?: name)?\s*(?:is|:|=)/gi;
const LOGIN = /\b(?:log-?ins?|sign-?in|accounts?|e-?mail|user(?:name)?|admin|router|portal|dashboard|bank|vpn|server|database)\b/i;

/** Only a wifi password: wifi is named just before it, and no login is named in between. */
function isWifi(before) {
  const last = [...before.matchAll(WIFI)].at(-1);
  return Boolean(last) && !LOGIN.test(before.slice(last.index));
}

/** A password VALUE, not a sentence about passwords. */
function hasPassword(text) {
  for (const m of text.matchAll(PASSWORD)) {
    if (isWifi(text.slice(Math.max(0, m.index - 120), m.index))) continue;
    const [, quote, value] = m;
    if (quote || !NOT_A_PASSWORD.has(value.toLowerCase().replace(/[^a-z]+$/, ""))) return true;
  }
  return false;
}

/** The kinds of never-send detail in the text. Names only: a finding must not repeat the value. */
export function findSensitive(text) {
  const t = plain(text);
  const noUrls = t.replace(URLS, " ");
  const found = [];
  if ([...noUrls.matchAll(CARD)].some((m) => luhn(m[0].replace(/\D/g, "")))) found.push("card number");
  if (SSN.test(noUrls)) found.push("Social Security number");
  if (BANK.test(noUrls)) found.push("bank account number");
  if (hasPassword(t)) found.push("password");
  if (LOGIN_CODE.test(noUrls)) found.push("login code");
  if (KEYS.some((re) => re.test(t))) found.push("API key or token");
  return found;
}

/** A "no" right before the word: "we are not able to refund" gives nothing away. */
const DECLINED = /\b(?:can(?:no|')t|cannot|not able to|unable to|(?:do|does|will|would) not|(?:do|does|wo|would)n't|never|no|not)\s+(?:(?:be able to|offer|give|issue|provide|do|make|work|any|a|an|for|you|the)\s+){0,4}$/i;
const MONTHS = "jan(?:uary)?|feb(?:ruary)?|march|april|may|june|july|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const PAY = "(?:percentage|commission|cut|share|billing|invoic(?:e|es|ing)|charg(?:e|es|ing)|fees?|payment|\\d{1,2}(?:\\.\\d+)?\\s?%)";

const GIVEAWAYS = [
  ["free work", /\b(?:for free|free of charge|(?:no|without|zero) (?:extra |additional )?(?:charge|cost|fee)|on the house|on us\b|complimentary|pro bono|unpaid|gratis)\b/gi],
  ["free work", /\bfree (?:trial|build|sample|prototype|pilot|setup|version|month|week|day|night|stay|clean(?:ing)?|repairs?|service|consult(?:ation|ing)?)s?\b|\b(?:is|are|be) free\b(?! (?:to|on|at|after|before|between|until|from|for|any|all|this|next|tomorrow|today|mon|tue|wed|thu|fri|sat|sun))/gi],
  ["a discount or waived charge", /\b(?:discount(?:s|ed)?|waiv(?:e|es|ed|ing)|knock (?:it |that |\S+ )?off|\d{1,2}\s?(?:%|percent) (?:off|less|lower|discount)|(?:lower|reduce|drop|cut|come down on|go down (?:to|on)) (?:our|the|my) (?:rate|price|fee|percentage|commission)|(?:go|come) down to)\b/gi],
  ["a refund or credit", /\b(?:refund(?:s|ed|ing)?|reimburs(?:e|es|ed|ing|ement)|credit (?:you|your|back|toward|on your)|(?:give|send) you (?:your )?money back|make it up to you)\b/gi],
  ["a flat fee in place of the rate", /\bflat (?:fee|rate|monthly|\$?\d)|\binstead of (?:the|our) (?:percentage|commission|rate)\b/gi],
  ["pay that starts later", new RegExp(`\\b(?:our |the |my )${PAY}\\b[^.!?\\n]{0,25}\\b(?:start|begin|kick in|wait|apply)s?\\b[^.!?\\n]{0,40}\\b(?:${MONTHS}|later|until|once|after)\\b`, "gi")],
  ["pay that starts later", /\b(?:won't|will not|not going to|hold off(?: on)?|wait to|skip|pause) (?:bill|charg|invoic)\w*/gi],
  ["new liability", /\b(?:we|i)(?:'ll| will| would| can)? (?:cover|pay for|absorb|guarantee|be (?:responsible|liable) for|take responsibility for)\b/gi],
];

const PERCENT = /(?<![\d.])(\d{1,2}(?:\.\d+)?)\s?(?:%|percent\b)/gi;
/** Percentages that are not what we charge. */
const NOT_OUR_RATE = /\b(?:tax(?:es)?|occupan\w+|humidity|battery|host fee|service fee|platform fee|processing|interest|deposit|chance)\b/i;

const around = (t, i, end) => t.slice(Math.max(0, t.slice(0, i).search(/[^.!?\n]*$/)), end + (t.slice(end).search(/[.!?\n]|$/)));

/**
 * What the wording may give away, as short names a person can read on an approval.
 * @param {string} text
 * @param {{ minPercent?: number }} [rules] minPercent: the lowest rate you have approved for this recipient.
 */
export function findGiveaways(text, { minPercent } = {}) {
  // "Re: Refund" is the other person's subject, not our offer.
  const t = plain(text).replace(/[\u2018\u2019]/g, "'").replace(/^\s*subject:\s*(?:re|fwd?):.*$/gim, "");
  const found = new Set();
  for (const [name, re] of GIVEAWAYS) {
    for (const m of t.matchAll(re)) if (!DECLINED.test(t.slice(Math.max(0, m.index - 60), m.index))) found.add(name);
  }
  if (typeof minPercent === "number") {
    for (const m of t.matchAll(PERCENT)) {
      if (Number(m[1]) < minPercent && !NOT_OUR_RATE.test(around(t, m.index, m.index + m[0].length))) found.add(`${m[1]}%, under the approved ${minPercent}%`);
    }
  }
  return [...found];
}

/**
 * `kind`: "sensitive" (never sendable), "giveaway" (a person decides), "unchecked" (there was no text to read, so a person decides).
 * @param {{ text: string, minPercent?: number }} input
 */
export function checkMessage({ text, minPercent }) {
  if (!String(text ?? "").trim()) return { ok: false, kind: "unchecked", reason: "there is no message text to check" };
  const sensitive = findSensitive(text);
  if (sensitive.length) return { ok: false, kind: "sensitive", reason: `it contains a ${sensitive.join(" and a ")}` };
  const gives = findGiveaways(text, { minPercent });
  return gives.length ? { ok: false, kind: "giveaway", reason: `it may offer ${gives.join(", ")}` } : { ok: true };
}
