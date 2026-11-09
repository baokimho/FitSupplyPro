import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const reports = fileURLToPath(new URL("../reports/", import.meta.url));

export function junitArgs(name) {
  if (process.env.CI !== "true") return [];
  mkdirSync(reports, { recursive: true });
  return ["--reporter=default", "--reporter=junit", `--outputFile.junit=${path.join(reports, `${name}.xml`)}`];
}

export function redactDiagnostics(text, env) {
  for (const [key, value] of Object.entries(env)) {
    if (/(PASSWORD|SECRET|TOKEN|PRIVATE_KEY|DATABASE_URL|RABBITMQ_URL)/i.test(key) && value?.length >= 4) {
      text = text.replaceAll(value, "[REDACTED]");
    }
  }
  return text.replace(/\b(?:postgres(?:ql)?|amqps?|https?):\/\/[^\s/@]+:[^\s/@]+@/gi, "[REDACTED-URL]@")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[REDACTED-JWT]");
}

// Capture before teardown; never export Compose config, inspect output or env.
export function composeDiagnostics(compose, name, env = process.env) {
  if (process.env.CI !== "true") return;
  try {
    mkdirSync(reports, { recursive: true });
    for (const args of [["ps", "--all"], ["logs", "--no-color", "--tail", "100"]]) {
      const result = spawnSync("docker", [...compose, ...args], {
        env, encoding: "utf8", timeout: 15000, maxBuffer: 8_000_000,
      });
      const output = `exit=${result.status}; ${result.error?.message ?? ""}\n${result.stdout ?? ""}\n${result.stderr ?? ""}`;
      writeFileSync(path.join(reports, `${name}-${args[0]}.txt`), redactDiagnostics(output, env));
    }
  } catch (error) {
    console.error(`[CI diagnostics] ${error instanceof Error ? error.message : error}`);
  }
}
