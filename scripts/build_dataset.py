"""Export and validate MCP-ExecRet JSONL files from frozen construction artifacts."""

import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
STYLES = {"main", "problem_oriented", "goal_oriented", "category_aware", "function_specific"}
TASK_FIELDS = (
    "query_id", "tool_id", "gt_tool_ids", "task", "verified_args", "key_points",
    "util", "cohort", "label_source",
)
LOCAL_PATH = re.compile(
    r"(?<![A-Z0-9_])[A-Z]:[\\/]+(?:ClaudeCodeProject[\\/]+DS(?:[\\/]+node_verified_dataset)?"
    r"|Users[\\/]+admin)(?![A-Z0-9_])(?:[\\/]+(?P<suffix>[^\s\"'<>|,;)。，；）]+))?",
    re.IGNORECASE,
)
LOCAL_NAMES = re.compile(r"ClaudeCodeProject|node_verified_dataset", re.IGNORECASE)
SENSITIVE = (
    re.compile(r"\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{25,}|gh[pousr]_[A-Za-z0-9]{30,}"
               r"|github_pat_[A-Za-z0-9_]{30,}|AKIA[A-Z0-9]{16}"
               r"|xox[baprs]-[A-Za-z0-9-]{15,}|AIza[A-Za-z0-9_-]{35}"
               r"|hf_[A-Za-z0-9]{25,})\b"),
    re.compile(r"-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z]+ )?PRIVATE KEY-----"),
)


def read_rows(path):
    with path.open(encoding="utf-8-sig") as stream:
        if path.suffix == ".json":
            return json.load(stream)
        return [json.loads(line) for line in stream if line.strip()]


def write_rows(path, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8", newline="\n") as stream:
        for row in rows:
            stream.write(json.dumps(row, ensure_ascii=False) + "\n")
    temporary.replace(path)


def redact(value):
    if isinstance(value, str):
        value = LOCAL_PATH.sub(
            lambda match: "/benchmark/" + re.sub(r"[\\/]+", "/", match["suffix"] or ""),
            value,
        )
        value = LOCAL_NAMES.sub("benchmark", value)
        for pattern in SENSITIVE:
            value = pattern.sub("[REDACTED_TOKEN]", value)
    elif isinstance(value, list):
        value = [redact(item) for item in value]
    elif isinstance(value, dict):
        value = {key: redact(item) for key, item in value.items()}
    return value


def validate(tools, tasks, queries):
    tool_ids = {row["tool_id"] for row in tools}
    tasks_by_id = {row["query_id"]: row for row in tasks}
    if len(tools) != len(tool_ids) or len(tasks) != len(tasks_by_id):
        raise ValueError("Duplicate tool or task ID")
    if len({row["tool_id"] for row in tasks}) != len(tasks):
        raise ValueError("Accepted tasks must have distinct source tools")
    query_ids = {row["query_id"] for row in queries}
    if len(query_ids) != len(queries):
        raise ValueError("Duplicate query ID")
    groups = defaultdict(dict)
    for row in queries:
        task = tasks_by_id[row["group_id"]]
        source = task["tool_id"]
        style = row["query_type"]
        group = groups[row["group_id"]]
        if style in group or not row["query"].strip():
            raise ValueError(f"Duplicate or empty query in {row['group_id']}")
        if source not in tool_ids or row["tool_id"] != source or row["gt_tool_ids"] != [source]:
            raise ValueError(f"Source tool mismatch for {row['query_id']}")
        group[style] = row
    if set(groups) != set(tasks_by_id):
        raise ValueError("Query groups and accepted tasks differ")
    for group_id, group in groups.items():
        task = tasks_by_id[group_id]
        if set(group) != STYLES:
            raise ValueError(f"Incomplete query group {group_id}")
        if any(row["source_main_query_id"] != group["main"]["query_id"] for row in group.values()):
            raise ValueError(f"Inconsistent main query link for {group_id}")
        if task["util"] != 1 or task["gt_tool_ids"] != [task["tool_id"]]:
            raise ValueError(f"Invalid accepted task {group_id}")
    print(f"{len(tools):,} tools, {len(tasks):,} tasks, {len(queries):,} queries")
    print(dict(sorted(Counter(row["query_type"] for row in queries).items())))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "data")
    parser.add_argument("--tools", type=Path)
    parser.add_argument("--tasks", type=Path)
    parser.add_argument("--queries", type=Path)
    args = parser.parse_args()
    sources = (args.tools, args.tasks, args.queries)
    if any(sources) and not all(sources):
        parser.error("Supply --tools, --tasks and --queries together.")
    names = ("tools.jsonl", "tasks.jsonl", "queries.jsonl")
    outputs = tuple(args.data_dir / name for name in names)
    if not any(sources):
        validate(*(read_rows(path) for path in outputs))
        return

    tools = [redact(row) for row in read_rows(args.tools)]
    tasks = []
    for row in read_rows(args.tasks):
        # Check the execution flag when supplied by construction outputs, before dropping it.
        if "exec_verified" in row and row["exec_verified"] is not True:
            raise ValueError(f"Invalid accepted task {row['query_id']}")
        tasks.append(redact({key: row[key] for key in TASK_FIELDS if key in row}))
    queries = [redact(row) for row in read_rows(args.queries)]
    for row in queries:
        row.pop("exec_verified", None)
    validate(tools, tasks, queries)
    for path, rows in zip(outputs, (tools, tasks, queries)):
        write_rows(path, rows)


if __name__ == "__main__":
    main()
