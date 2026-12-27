export declare const MAX_MESSAGE_CHARS: number;
export type MessageVerdict =
  | { ok: true }
  | { ok: false; kind: "sensitive" | "policy" | "unchecked"; reason: string };
/** The kinds of never-send detail in the text, by name, never by value. */
export declare function findSensitive(text: string): string[];
export declare function judgePrompt(input: { text: string; policy: string; recipient?: string }): string;
export declare function readVerdict(answer: string): MessageVerdict;
export declare function checkMessage(input: {
  text: string;
  policy: string;
  /** Who it goes to and what they are to us. Unknown recipients are treated as outsiders. */
  recipient?: string;
  judge: (prompt: string) => Promise<string>;
}): Promise<MessageVerdict>;
