import { test } from "node:test";
import assert from "node:assert/strict";
import { redactDiagnostics } from "./ci-reports.mjs";

test("diagnostics redact credentials and JWTs while preserving actionable failures", () => {
  const env = { GATEWAY_SECRET: "fixture-secret", POSTGRES_PASSWORD: "fixture-password", PORT: "3000" };
  const output = redactDiagnostics("migration failed on 3000: fixture-secret fixture-password " +
    "postgresql://user:encoded%40password@db/owned_db amqp://user:pass@broker eyJhbGciOiJSUzI1NiJ9.cGF5bG9hZA.signature", env);
  assert.match(output, /migration failed on 3000/);
  assert.match(output, /\[REDACTED-URL\]@db\/owned_db/);
  assert.match(output, /\[REDACTED-JWT\]/);
  assert.doesNotMatch(output, /fixture-secret|fixture-password|encoded%40password|user:pass|eyJhbGci/);
});
