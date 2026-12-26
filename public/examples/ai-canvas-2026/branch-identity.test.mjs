// 保存为 branch-identity.test.mjs 后执行 node --test branch-identity.test.mjs
// 只演示单目标分支，节点、边和出口都是虚构的。
import assert from "node:assert/strict";
import test from "node:test";

function projectBranches(nodeId, branches, edges) {
  const targets = new Map();
  for (const edge of edges) {
    if (edge.source !== nodeId) continue;
    if (targets.has(edge.sourceHandle)) {
      throw new Error(`出口 ${nodeId} / ${edge.sourceHandle} 有多个目标`);
    }
    targets.set(edge.sourceHandle, edge.target);
  }
  return branches.map(branch => ({
    ...branch,
    targetNodeId: targets.get(branch.id) ?? null,
  }));
}

const p = { id: "P", label: "已登录" };
const q = { id: "Q", label: "未登录" };
const edges = [
  { source: "A", sourceHandle: "P", target: "B" },
  { source: "A", sourceHandle: "Q", target: "D" },
];
const targets = branches => branches.map(branch => branch.targetNodeId);

test("调换两行后，Q 仍然指向登录页 D", () => {
  const rows = [q, p];
  // 反例：用行号去找原数组的目标，Q 会被错误地接到 B。
  const wrong = rows.map((row, i) => [row.id, edges[i].target]);
  assert.deepEqual(wrong[0], ["Q", "B"]);
  const restored = projectBranches("A", rows, edges);
  assert.deepEqual(targets(restored), ["D", "B"]);
});

test("改变边的输入顺序，分支目标不变", () => {
  const reversed = [...edges].reverse();
  assert.deepEqual(targets(projectBranches("A", [p, q], reversed)), ["B", "D"]);
});

test("在 P 上插入判断节点 C，重新打开后只有 R 接回 B", () => {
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

test("断开 P 后清空旧目标，Q 不变", () => {
  const previous = projectBranches("A", [p, q], edges);
  const next = projectBranches("A", previous, [edges[1]]);
  assert.deepEqual(targets(next), [null, "D"]);
  assert.deepEqual(targets(previous), ["B", "D"]);
});

test("另一个节点也有出口 P，不影响 A", () => {
  const other = { source: "X", sourceHandle: "P", target: "Y" };
  const next = projectBranches("A", [p, q], [other, ...edges]);
  assert.deepEqual(targets(next), ["B", "D"]);
});

test("单目标出口意外连出两条边时，示例主动报错", () => {
  const extra = { ...edges[0], target: "C" };
  assert.throws(() => projectBranches("A", [p, q], [...edges, extra]), /多个目标/);
});
