"""Flatten the curated Node MCP launch registry into a tool catalog."""

import argparse
from pathlib import Path

from build_dataset import read_rows, redact, write_rows


def extract_tools(registry):
    for server in registry:
        if server['side_effect'] or not 0 < server['n_tools'] <= 50:
            continue
        repo = server['repo_url']
        for service in server['tools'].values():
            for tool in service['tools']:
                name = tool['name']
                yield redact({
                    'server': server['name'],
                    'server_description': server.get('description', ''),
                    'repo': repo,
                    'tool': name,
                    'tool_description': tool.get('description', ''),
                    'tool_schema': tool.get('inputSchema', {}),
                    'tool_id': f'{repo}::{name}',
                })


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--registry', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    rows = list(extract_tools(read_rows(args.registry)))
    if not rows or len({row['tool_id'] for row in rows}) != len(rows):
        raise ValueError('Expected a nonempty catalog with unique tool IDs')
    write_rows(args.out, rows)
    print(f'{len(rows):,} tools')
