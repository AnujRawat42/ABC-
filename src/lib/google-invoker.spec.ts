import { afterEach, expect, test, vi } from "vitest";
import { isGoogleInvoker } from "./google-invoker";

const call = (secret?: string) => new Request("http://localhost/api/cron/discover", { method: "POST", headers: secret ? { "x-local-cron": secret } : {} });

afterEach(() => vi.unstubAllEnvs());

test("local cron secret works only outside production and only when it matches", async () => {
  vi.stubEnv("LOCAL_CRON_SECRET", "s3cret-value");
  const local = [await isGoogleInvoker(call("s3cret-value")), await isGoogleInvoker(call("wrong")), await isGoogleInvoker(call())];
  vi.stubEnv("NODE_ENV", "production");
  const prod = await isGoogleInvoker(call("s3cret-value"));
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("LOCAL_CRON_SECRET", "");
  const unset = await isGoogleInvoker(call(""));

  expect({ local, prod, unset }).toEqual({ local: [true, false, false], prod: false, unset: false });
});
