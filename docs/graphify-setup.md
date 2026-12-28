# Graphify setup

Graphify CLI `graphifyy[sql]` 0.9.132 is installed with `uv`. The project-scoped Codex skill lives in `.codex/skills/graphify/`. Run commands from the repository root.

```sh
graphify query "cart merge" --seed mergeCartService --depth 1
graphify explain authProxy
graphify path "startOutboxOnlyMessaging" "openRabbitMq"
graphify affected "withCart"
```

Use a narrow service or symbol first, then read the source files it identifies. `.graphifyrc` sets query budget to 1500 tokens and depth to 2; use `--depth 1` or a seed for smaller results. Some dense results still exceed the budget when Graphify includes all edges for selected nodes. Graph relationships are navigation leads; verify behavior in source.

After a coherent code change, run `graphify update .` once. If the graph is missing or stale, rebuild locally with `graphify extract . --code-only` and `GRAPHIFY_BACKEND=none`; PowerShell: `$env:GRAPHIFY_BACKEND='none'; graphify extract . --code-only`. Do not use semantic extraction without explicit authorization. `graphify-out/` is local and Git-ignored.

The AST graph covers TypeScript, JavaScript, Compose YAML, workflows, and migration SQL. Prisma `.prisma` schemas and the Dockerfile are not parsed by this version; inspect them directly. Some SQL files yield no symbols. External placeholder nodes can represent generated Prisma clients or third-party packages. HTTP and RabbitMQ relationships between services may not resolve as graph edges; inspect source when tracing those flows.
