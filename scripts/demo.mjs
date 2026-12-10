import { spawnSync } from "node:child_process";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { gunzipSync } from "node:zlib";

const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);

const composeArgs = ["compose", "-p", "fitsupply-demo", "-f", "docker-compose.yml", "--env-file", ".env.demo"];
const gateway = "http://127.0.0.1:3501";
const storefront = "http://127.0.0.1:5174";
const password = "FitSupplyDemo!2026";
const accounts = [
  { email: "customer@fitsupply.test", name: "Demo Customer", role: "CUSTOMER" },
  { email: "admin@fitsupply.test", name: "Demo Admin", role: "ADMIN" },
];
const quote = (value) => "'" + value.replaceAll("'", "''") + "'";

function composeEnvironment() {
  if (!existsSync(".env.demo")) {
    const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const encode = (key) => Buffer.from(JSON.stringify(key.export({ format: "jwk" }))).toString("base64");
    const secrets = {
      POSTGRES_PASSWORD: randomBytes(32).toString("hex"),
      RABBITMQ_PASSWORD: randomBytes(32).toString("hex"),
      GATEWAY_SECRET: randomBytes(32).toString("hex"),
      JWT_PRIVATE_KEY_BASE64: encode(pair.privateKey),
      JWT_PUBLIC_KEY_BASE64: encode(pair.publicKey),
    };
    try {
      const lines = Object.entries(secrets).map(([key, value]) => key + "=" + value);
      writeFileSync(".env.demo", lines.join("\n") + "\n", { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }

  const saved = parseEnv(readFileSync(".env.demo", "utf8"));
  const { POSTGRES_PASSWORD, RABBITMQ_PASSWORD, GATEWAY_SECRET, JWT_PRIVATE_KEY_BASE64, JWT_PUBLIC_KEY_BASE64 } = saved;
  if (![POSTGRES_PASSWORD, RABBITMQ_PASSWORD, GATEWAY_SECRET].every((value) => /^[a-f0-9]{64}$/.test(value ?? "")) ||
      ![JWT_PRIVATE_KEY_BASE64, JWT_PUBLIC_KEY_BASE64].every((value) => /^[A-Za-z0-9+/]+=*$/.test(value ?? ""))) {
    throw new Error("Invalid .env.demo. Restore the generated credentials for this demo stack.");
  }

  // Explicit values override variables inherited from the developer's shell.
  const template = parseEnv(readFileSync(".env.compose.example", "utf8"));
  const settings = Object.fromEntries(Object.entries(template).map(([key, value]) => [
    key, value.replace(":REPLACE@postgres:", ":" + POSTGRES_PASSWORD + "@postgres:")
      .replace(":REPLACE@rabbitmq:", ":" + RABBITMQ_PASSWORD + "@rabbitmq:"),
  ]));
  return {
    ...process.env, ...settings,
    POSTGRES_PASSWORD, RABBITMQ_PASSWORD, GATEWAY_SECRET, JWT_PRIVATE_KEY_BASE64, JWT_PUBLIC_KEY_BASE64,
    CORS_ALLOWED_ORIGINS: storefront + ",http://localhost:5174",
    EVENT_DRIVEN_CHECKOUT: "false",
    GATEWAY_BIND_ADDRESS: "127.0.0.1",
    GATEWAY_PORT: "3501",
  };
}

function compose(env, args, { input, capture = false } = {}) {
  const result = spawnSync("docker", [...composeArgs, ...args], {
    cwd: root, env, input, encoding: "utf8",
    stdio: [input === undefined ? "inherit" : "pipe", capture ? "pipe" : "inherit", "inherit"],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Docker Compose ${args[0]} failed (${result.status ?? result.signal}).`);
  return result.stdout;
}

function sql(env, database, statement) {
  compose(env, ["exec", "-T", "postgres", "sh", "-c",
    'exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$1" -f -', "sh", database],
  { input: "BEGIN;\nSET LOCAL standard_conforming_strings = on;\n" + statement + "\nCOMMIT;\n" });
}

function seedCatalog(env, catalog) {
  // Seed stock before exposing products. Inserts preserve state on reruns.
  sql(env, "inventory_db", `
    INSERT INTO "Inventory" (id, "productId", stock, "lowStockThreshold", "updatedAt")
    SELECT product.id, product.id, 20, 5, NOW()
    FROM jsonb_to_recordset(${quote(JSON.stringify(catalog.products.map(({ id }) => ({ id }))))}::jsonb) AS product(id text)
    ON CONFLICT ("productId") DO NOTHING;
  `);
  sql(env, "catalog_db", `
    CREATE TEMP TABLE demo_catalog (payload jsonb) ON COMMIT DROP;
    INSERT INTO demo_catalog VALUES (${quote(JSON.stringify(catalog))}::jsonb);

    INSERT INTO "Category" (id, name, slug, description, "updatedAt")
    SELECT value.*, NOW() FROM jsonb_to_recordset((SELECT payload->'categories' FROM demo_catalog))
      AS value(id text, name text, slug text, description text)
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO "Brand" (id, name, slug, description, "updatedAt")
    SELECT value.*, NOW() FROM jsonb_to_recordset((SELECT payload->'brands' FROM demo_catalog))
      AS value(id text, name text, slug text, description text)
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO "Product" (id, name, slug, description, sku, price, images, "categoryId", "brandId",
        "variantGroup", size, color, "createdAt", "isPublished", "updatedAt")
    SELECT value.*, true, NOW() FROM jsonb_to_recordset((SELECT payload->'products' FROM demo_catalog))
      AS value(id text, name text, slug text, description text, sku text, price numeric, images text[],
        "categoryId" text, "brandId" text, "variantGroup" text, size text, color text, "createdAt" timestamp)
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO "ProductImage" (filename, "productId", content)
    SELECT filename, "productId", decode(encoded, 'base64')
    FROM jsonb_to_recordset((SELECT payload->'photos' FROM demo_catalog))
      AS value(filename text, "productId" text, encoded text)
    ON CONFLICT (filename) DO NOTHING;
  `);
}

function seedAccounts(env) {
  // Use the running Auth image's password hasher to keep credentials compatible.
  const hashes = JSON.parse(compose(env, [
    "exec", "-T", "auth-service", "node", "--input-type=module", "-e",
    "import { readFileSync } from 'node:fs'; import { hashPassword } from '/app/apps/auth-service/dist/services/password.js'; console.log(JSON.stringify(await Promise.all(JSON.parse(readFileSync(0, 'utf8')).map(hashPassword))));",
  ], { input: JSON.stringify(accounts.map(() => password)), capture: true }));
  const values = accounts.map((account, index) =>
    "(" + [randomUUID(), account.email, hashes[index], account.name, account.role].map(quote).join(", ") + ", NOW())");
  sql(env, "auth_db", `
    INSERT INTO "User" (id, email, "passwordHash", name, role, "updatedAt")
    VALUES ${values.join(",\n")}
    ON CONFLICT (email) DO NOTHING;
  `);
}

try {
  switch (process.argv[2]) {
    case "setup": {
      const catalog = JSON.parse(gunzipSync(readFileSync(new URL("./fixtures/demo-catalog.json.gz", import.meta.url))));
      const env = composeEnvironment();
      compose(env, ["up", "-d", "--build", "--wait", "--wait-timeout", "180"]);
      seedCatalog(env, catalog);
      seedAccounts(env);
      console.log(`\nDemo ready with ${catalog.products.length} products at ${gateway}.`);
      console.log(`Run npm run demo:web and open ${storefront}.`);
      for (const account of accounts) console.log(`${account.role}  ${account.email}  ${password}`);
      break;
    }
    case "web": {
      const windows = process.platform === "win32";
      const result = spawnSync(windows ? "npm.cmd" : "npm",
        ["run", "dev", "--workspace", "storefront", "--", "--port", "5174"],
        { cwd: root, stdio: "inherit", shell: windows, env: { ...process.env, FITSUPPLY_GATEWAY_URL: gateway } });
      if (result.error) throw result.error;
      process.exitCode = result.status ?? 1;
      break;
    }
    case "stop":
      if (!existsSync(".env.demo")) throw new Error("Run npm run demo:setup first.");
      compose(composeEnvironment(), ["stop"]);
      break;
    default:
      throw new Error("Use npm run demo:setup, npm run demo:web, or npm run demo:stop.");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
