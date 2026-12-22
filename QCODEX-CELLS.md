# QCodex notebook cell interface

This branch adds a structured notebook cell interface for integration and testing. It lists cells in order with stable IDs and an opaque revision. Reads, writes, insertions, deletions, execution and plain-text output use the listed revision. Stale revisions are refused. The interface does not deliberately move the human selection.

The existing selected-cell program interface remains available. The new notebook-cells command requires a matching WebOS desktop host and a QCodex MCP provider. The graph-capable combination was deployed in viewer release `617134d65db1e56d10acab1f309d40b6fc387628a4752a76f871d01a59c10a8d`; this component alone is not a complete release.

Agent-run cells can display bounded PNG plots in the notebook. `read_output`
returns plain text. The `read_plot` tool exposes a selected PNG to
a vision-capable model; active rich output such as HTML is filtered.

An isolated JupyterLite/Pyodide MCP test verified an agent-run Matplotlib plot
rendered. On the live site a model-driven session wrote and ran the plot cell,
and a separate browser test verified rendering with the deployed output filter.
Those two observations were separate. A subsequent live QCodex test with
`qwen4-llm-49-gpu` created a graph, called `read_plot` and correctly read a
randomly selected value from the image.

Run `node --test tests/reference/*.test.mjs` for unit and reference tests. A separate JupyterLite browser check exercised writing, inserting, running, reading output and deleting a cell while keeping the human selection.

The deployed image transport also passed local end-to-end MCP checks.
