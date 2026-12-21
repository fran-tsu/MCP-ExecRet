# MCP-ExecRet

Dataset accompanying *MCP-ExecRet: Benchmarking MCP Tool Retrieval with Execution-Grounded Labels and Query Variants*. The retrieval pool contains 36,487 Node.js MCP tools from 3,636 repositories. Each of the 7,688 accepted tasks has one main query and four style variants, for 38,440 queries.

## Data

All three files use UTF-8 JSON Lines. Use `queries.jsonl` as the query set and `tools.jsonl` as the full candidate pool. Join `queries.group_id` to `tasks.query_id` and join `tool_id` to the catalog. Keep the five formulations of a task together when making a split.

| File | Records | Contents |
| --- | ---: | --- |
| [data/tools.jsonl](data/tools.jsonl) | 36,487 | Repository URL, server and tool names, descriptions, input schema, and tool ID |
| [data/tasks.jsonl](data/tasks.jsonl) | 7,688 | Executed request, source tool label, completion criteria, recorded arguments, utility score, construction cohort, and label source |
| [data/queries.jsonl](data/queries.jsonl) | 38,440 | Query ID, task group ID, style, query text, and source tool label |

The `query_type` values are `main`, `problem_oriented`, `goal_oriented`, `category_aware`, and `function_specific`. Each query group inherits the `gt_tool_ids` label from the tool that completed the original task. Other tools may also satisfy the request. Execution verification applies to the accepted task and its recorded call. For 6,294 tasks, the original request passed. For 1,381, an execution-informed revision passed. The remaining 13 came from the random pilot.

The public export replaces project-specific paths and directory names with benchmark placeholders and credential-shaped strings with `[REDACTED_TOKEN]`. It preserves task, query, and tool IDs. The exported text and arguments can differ from the frozen evaluation inputs wherever these substitutions apply. The task file contains the recorded acceptance decisions and selected provenance fields. Independent regrading requires the historical tool responses and fixtures.

## Validate the release

From this directory, use Python 3.10 or later.

```sh
python -B scripts/build_dataset.py
```

The validation checks unique IDs, five queries per task, and agreement between each task, its queries, and the tool catalog.

## Construction code

### Tool catalog

The scripts in `scripts/catalog/` fetch Glama server pages from a catalog index, extract eligible launch configurations, boot the servers, list MCP tools, and deduplicate the launch registry. The original boot script uses Windows with Node.js and `npx` or `bunx`. Supply a Glama index with one JSON object per line containing `owner_repo`, `repo_url`, `name`, and `description`. Place the index at `data/universe.jsonl` in a separate working directory with `crawl/normalized`, `crawl/boot`, and `logs` subdirectories. Run these commands from that working directory, replacing `RELEASE` with this release directory.

```sh
node RELEASE/scripts/catalog/crawl_catalog.mjs
node RELEASE/scripts/catalog/build_servers_node.mjs
node RELEASE/scripts/catalog/boot_node.mjs
node RELEASE/scripts/catalog/dedup_node.mjs
python RELEASE/scripts/extract_catalog.py --registry crawl/boot/tools_node.dedup.jsonl --out tools.jsonl
```

The final extraction excludes flagged browser or desktop configurations and servers with more than 50 tools. Live catalog entries and package versions can change. Use the included catalog for the paper's retrieval pool.

### Task execution and query styles

`run_node_pilot.py` implements the available single-tool task generation, argument validation, local MCP invocation, and judge prompts. It runs a bounded sample using a launch registry such as the one generated above. The full historical task campaign and raw execution records are needed to replay the original acceptance decisions.

Set `DEEPSEEK_API_KEY` in the environment for model-backed stages. `generate_styles.py` reads the released `main` queries from `data/queries.jsonl` and generates four English variants per task. Use `--source` to supply a different main-query file and `--model` to select a model. Generated wording can vary across runs.

```sh
python -m pip install -r scripts/requirements.txt
python scripts/run_node_pilot.py --registry path/to/tools_node.dedup.jsonl --limit 10 --out build/pilot
python scripts/generate_styles.py --limit 0 --out build/styles
```

To assemble a release from construction outputs, supply the tool catalog, accepted tasks, and paired queries to the exporter.

```sh
python scripts/build_dataset.py --tools data/tools.jsonl --tasks data/tasks.jsonl --queries build/styles/paired_queries.jsonl --data-dir build/release
```

The catalog collection scripts carry their upstream [Apache-2.0 license](scripts/catalog/LICENSE). Tool descriptions and schemas come from their respective source repositories, identified by `repo` in the catalog.
