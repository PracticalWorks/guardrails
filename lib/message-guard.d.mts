export type MessageVerdict =
  | { ok: true }
  | { ok: false; kind: "sensitive" | "giveaway" | "unchecked"; reason: string };
/** The kinds of never-send detail in the text, by name, never by value. */
export declare function findSensitive(text: string): string[];
/** What the wording may give away, for a person to decide. `minPercent` is the lowest rate approved for this recipient. */
export declare function findGiveaways(text: string, rules?: { minPercent?: number }): string[];
export declare function checkMessage(input: { text: string; minPercent?: number }): MessageVerdict;
