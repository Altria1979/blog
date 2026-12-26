// branch-identity.test.mjs として保存し、node --test branch-identity.test.mjs で実行します。
// 架空のノードと接続線を使い、接続先が 1 つの出力だけを扱います。
import assert from "node:assert/strict";
import test from "node:test";

function projectBranches(nodeId, branches, edges) {
  const targets = new Map();
  for (const edge of edges) {
    if (edge.source !== nodeId) continue;
    if (targets.has(edge.sourceHandle)) {
      throw new Error(`出力 ${nodeId} / ${edge.sourceHandle} に複数の接続先があります`);
    }
    targets.set(edge.sourceHandle, edge.target);
  }
  return branches.map(branch => ({
    ...branch,
    targetNodeId: targets.get(branch.id) ?? null,
  }));
}

const p = { id: "P", label: "ログイン済" };
const q = { id: "Q", label: "未ログイン" };
const edges = [
  { source: "A", sourceHandle: "P", target: "B" },
  { source: "A", sourceHandle: "Q", target: "D" },
];
const targets = branches => branches.map(branch => branch.targetNodeId);

test("2 行を入れ替えても Q はログイン案内 D に接続する", () => {
  const rows = [q, p];
  // 行番号で元の配列を参照すると、誤って Q が B につながります。
  const wrong = rows.map((row, i) => [row.id, edges[i].target]);
  assert.deepEqual(wrong[0], ["Q", "B"]);
  const restored = projectBranches("A", rows, edges);
  assert.deepEqual(targets(restored), ["D", "B"]);
});

test("接続線の入力順を変えても各分岐の接続先は変わらない", () => {
  const reversed = [...edges].reverse();
  assert.deepEqual(targets(projectBranches("A", [p, q], reversed)), ["B", "D"]);
});

test("P に分岐ノード C を挿入して開き直すと R だけが B に接続する", () => {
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

test("P を切断すると P の接続先だけが消え、Q は変わらない", () => {
  const previous = projectBranches("A", [p, q], edges);
  const next = projectBranches("A", previous, [edges[1]]);
  assert.deepEqual(targets(next), [null, "D"]);
  assert.deepEqual(targets(previous), ["B", "D"]);
});

test("別のノードに出力 P があっても A には影響しない", () => {
  const other = { source: "X", sourceHandle: "P", target: "Y" };
  const next = projectBranches("A", [p, q], [other, ...edges]);
  assert.deepEqual(targets(next), ["B", "D"]);
});

test("接続先を 1 つに限る出力に 2 本の線をつなぐとエラーになる", () => {
  const extra = { ...edges[0], target: "C" };
  assert.throws(() => projectBranches("A", [p, q], [...edges, extra]), /複数の接続先/);
});
