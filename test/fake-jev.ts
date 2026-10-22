import type { AskJev } from "@/jev";

type Answer = { choice: string; confidence: number } | { score: number; confidence: number } | { noul: number };

// Answers each question from a callback that sees the question key, its instructions and the state.
export function fakeJev(answer: (question: string, state: unknown, key: string) => Answer): AskJev {
  return (async (state: unknown, questions: Record<string, { instructions?: unknown }>) =>
    Object.fromEntries(
      Object.entries(questions).map(([key, q]) => {
        const instructions = typeof q.instructions === "string" ? q.instructions : JSON.stringify(q.instructions);
        const a = answer(instructions, state, key);
        const type = "noul" in a ? "noul" : "score" in a ? "score" : "choice";
        return [key, { type, probabilities: {}, ...a }];
      }),
    )) as unknown as AskJev;
}
