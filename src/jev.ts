import { TypeSafeClient, type EntryType, type Questions, type SystemOneResult } from "@typesafe-ai/sdk";

// Pinned, not "jev-latest": confidence thresholds are tuned against this version.
export const JEV_MODEL = "jev-1.13.0";
// Act automatically at or above AUTO; ask a human between REVIEW and AUTO; ignore below REVIEW.
export const JEV_AUTO = 0.9;
export const JEV_REVIEW = 0.5;
// Requests in flight at once; org limits are per second (see TypeSafe console) and the SDK retries 429s.
export const JEV_CONCURRENCY = 8;

// On failure no new item starts and running ones finish before the error is rethrown, so nothing still
// queries a transaction that is rolling back.
export async function forEachConcurrently<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  let failed = false;
  const worker = async () => {
    while (!failed && queue.length) {
      await fn(queue.shift()!).catch((err) => {
        failed = true;
        throw err;
      });
    }
  };
  const failure = (await Promise.allSettled(Array.from({ length: limit }, worker))).find((r) => r.status === "rejected");
  if (failure) throw failure.reason;
}

export type AskJev = <Q extends Questions>(state: EntryType, questions: Q) => Promise<SystemOneResult<Q>["answers"]>;

let client: TypeSafeClient | undefined;

export const askJev: AskJev = async (state, questions) => {
  client ??= new TypeSafeClient(); // reads TYPESAFE_API_KEY
  return (await client.systemOne({ state, questions, model: JEV_MODEL })).answers;
};
