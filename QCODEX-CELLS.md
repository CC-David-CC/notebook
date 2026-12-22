# QCodex notebook cell interface

This branch adds a structured notebook cell interface for integration and testing. It lists cells in order with stable IDs and an opaque revision. Reads, writes, insertions, deletions, execution and plain-text output use the listed revision. Stale revisions are refused. The interface does not deliberately move the human selection.

The existing selected-cell program interface remains available. The new notebook-cells command requires a matching WebOS desktop host and a QCodex MCP provider. The graph-capable combination was deployed in viewer release `c0e11604efafc85c2bb134204c6909094f576f40d4424f7313bf8f1dc094227a`; this component alone is not a complete release.

Agent-run cells can display bounded PNG plots in the notebook. Their tool
readback remains plain text, and active rich output such as HTML is filtered.
This does not give QCodex visual inspection of the chart.

An isolated JupyterLite/Pyodide MCP test verified an agent-run Matplotlib plot
rendered. On the live site a model-driven session wrote and ran the plot cell,
and a separate browser test verified rendering with the deployed output filter.
The two live observations were not a single end-to-end visual test.

Run `node --test tests/reference/*.test.mjs` for unit and reference tests. A separate JupyterLite browser check exercised writing, inserting, running, reading output and deleting a cell while keeping the human selection.
