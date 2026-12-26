// Save as branch-identity.test.mjs and run node --test branch-identity.test.mjs
// These examples use fictional nodes, edges and single-target outputs.
import assert from "node:assert/strict";
import test from "node:test";

function projectBranches(nodeId, branches, edges) {
  const targets = new Map();
  for (const edge of edges) {
    if (edge.source !== nodeId) continue;
    if (targets.has(edge.sourceHandle)) {
      throw new Error(`Output ${nodeId} / ${edge.sourceHandle} has multiple targets`);
    }
    targets.set(edge.sourceHandle, edge.target);
  }
  return branches.map(branch => ({
    ...branch,
    targetNodeId: targets.get(branch.id) ?? null,
  }));
}

const p = { id: "P", label: "Signed in" };
const q = { id: "Q", label: "Signed out" };
const edges = [
  { source: "A", sourceHandle: "P", target: "B" },
  { source: "A", sourceHandle: "Q", target: "D" },
];
const targets = branches => branches.map(branch => branch.targetNodeId);

test("Q still points to the sign-in prompt D after swapping rows", () => {
  const rows = [q, p];
  // Looking up the destination by row index would connect Q to B by mistake.
  const wrong = rows.map((row, i) => [row.id, edges[i].target]);
  assert.deepEqual(wrong[0], ["Q", "B"]);
  const restored = projectBranches("A", rows, edges);
  assert.deepEqual(targets(restored), ["D", "B"]);
});

test("Reordering edges preserves branch destinations", () => {
  const reversed = [...edges].reverse();
  assert.deepEqual(targets(projectBranches("A", [p, q], reversed)), ["B", "D"]);
});

test("After inserting C at P and reopening, only R connects to B", () => {
  const next = [
    { ...edges[0], target: "C" },
    edges[1],
    { source: "C", sourceHandle: "R", target: "B" },
  ];
  const doc = {
    A: projectBranches("A", [p, q], next),
    C: projectBranches("C", [{ id: "R" }, { id: "S" }], next),
    edges: next,
  };
  const saved = JSON.parse(JSON.stringify(doc));
  assert.deepEqual(targets(saved.A), ["C", "D"]);
  assert.deepEqual(targets(saved.C), ["B", null]);
  assert.deepEqual(projectBranches("C", saved.C, saved.edges), saved.C);
});

test("Disconnecting P clears its destination without changing Q", () => {
  const previous = projectBranches("A", [p, q], edges);
  const next = projectBranches("A", previous, [edges[1]]);
  assert.deepEqual(targets(next), [null, "D"]);
  assert.deepEqual(targets(previous), ["B", "D"]);
});

test("An output named P on a different node does not affect A", () => {
  const other = { source: "X", sourceHandle: "P", target: "Y" };
  const next = projectBranches("A", [p, q], [other, ...edges]);
  assert.deepEqual(targets(next), ["B", "D"]);
});

test("Two edges on a single-target output raise an error", () => {
  const extra = { ...edges[0], target: "C" };
  assert.throws(() => projectBranches("A", [p, q], [...edges, extra]), /multiple targets/);
});
