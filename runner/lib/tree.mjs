import { randomUUID } from "./ids.mjs";

// ---------------------------------------------------------------------------
// Spec tree (mirrors core/src/tree — kept in sync manually)
// ---------------------------------------------------------------------------

export const KIND_PRIORITY = {
  intent: 100, platform: 90, "user-role": 80, "tech-stack": 75,
  feature: 70, flow: 60, "data-model": 55, integration: 50,
  constraint: 40, shared: 30,
};

export function makeNode(label, kind) {
  return {
    id: randomUUID(), label, kind,
    status: "empty", value: null,
    children: [], dependsOn: [], openQuestions: [],
    attempts: 0,
    updatedAt: new Date().toISOString(),
  };
}

export function initTree(intent, verbosity) {
  const intentNode       = makeNode("Intent",       "intent");
  intentNode.value       = intent;
  // Intent starts complete — the user already stated it.
  // The AI can add detail later but should not block on it.
  intentNode.status      = "complete";
  const platform         = makeNode("Platform",     "platform");
  const userRoles        = makeNode("User Roles",   "user-role");
  const techStack        = makeNode("Tech Stack",   "tech-stack");
  const features         = makeNode("Features",     "feature");
  const dataModels       = makeNode("Data Models",  "data-model");
  const integrations     = makeNode("Integrations", "integration");
  const constraints      = makeNode("Constraints",  "constraint");

  features.dependsOn     = [intentNode.id, platform.id];
  dataModels.dependsOn   = [features.id];
  integrations.dependsOn = [features.id];
  constraints.dependsOn  = [platform.id];

  const tree = {
    id: randomUUID(), title: intent.slice(0, 60),
    nodes: [intentNode, platform, userRoles, techStack, features, dataModels, integrations, constraints],
    shared: [], completeness: 0, verbosity,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  tree.completeness = scoreTree(tree);
  return tree;
}

export function flattenNodes(nodes) {
  const out = [];
  for (const n of nodes) {
    out.push(n);
    if (n.children.length) out.push(...flattenNodes(n.children));
  }
  return out;
}

export function scoreTree(tree) {
  const all = flattenNodes(tree.nodes);
  if (!all.length) return 0;
  let total = 0, filled = 0;
  for (const n of all) {
    const w = KIND_PRIORITY[n.kind] !== undefined ? KIND_PRIORITY[n.kind] : 30;
    total += w;
    if      (n.status === "complete") filled += w;
    else if (n.status === "partial")  filled += w * 0.5;
    else if (n.status === "n/a")      filled += w;
  }
  return Math.round((filled / total) * 100);
}

export function analyzeGaps(tree) {
  const all = flattenNodes(tree.nodes);
  const incomplete = all
    .filter(n => (n.status === "empty" || n.status === "partial") && !n.sharedRef)
    .filter(n => !n.dependsOn.length || n.dependsOn.every(depId => {
      const dep = all.find(x => x.id === depId);
      return !dep || dep.status === "partial" || dep.status === "complete" || dep.status === "n/a";
    }))
    .sort((a, b) => (KIND_PRIORITY[b.kind] || 0) - (KIND_PRIORITY[a.kind] || 0));

  const ambiguous = all.filter(n => n.status === "complete" && n.openQuestions.length > 0);

  return {
    priorityNode:    incomplete[0] || ambiguous[0] || null,
    incompleteNodes: incomplete,
    ambiguousNodes:  ambiguous,
    isComplete:      tree.completeness >= 85 && !incomplete.length && !ambiguous.length,
  };
}

// Match by full ID or 8-char prefix — the model returns prefixes
export function nodeMatches(node, nodeId) {
  return node.id === nodeId || node.id.startsWith(nodeId);
}

export function patchNodes(nodes, nodeId, patch) {
  return nodes.map(n => {
    if (nodeMatches(n, nodeId)) return { ...n, ...patch, updatedAt: new Date().toISOString() };
    if (n.children.length) return { ...n, children: patchNodes(n.children, nodeId, patch) };
    return n;
  });
}

export function insertChild(nodes, parentId, child) {
  return nodes.map(n => {
    if (nodeMatches(n, parentId)) return { ...n, children: [...n.children, child] };
    if (n.children.length) return { ...n, children: insertChild(n.children, parentId, child) };
    return n;
  });
}

// ---------------------------------------------------------------------------
// Apply mutations from LLM response to the tree
// Returns { tree, mutations[] }
// ---------------------------------------------------------------------------

export function applyMutations(tree, parsed) {
  const mutations = [];

  if (parsed.nodeUpdate && parsed.nodeUpdate.nodeId) {
    const { nodeId, value, status, openQuestions } = parsed.nodeUpdate;
    tree = { ...tree, nodes: patchNodes(tree.nodes, nodeId, { value, status, openQuestions }) };
    mutations.push({ type: "node:update", nodeId, value, status });
  }

  for (const child of parsed.newChildren) {
    // Never add children to a node that's already complete — it's done, no sub-questions needed
    const allNodes  = flattenNodes(tree.nodes);
    const parentNode = allNodes.find(n => nodeMatches(n, child.parentId));
    if (parentNode && parentNode.status === "complete") continue;
    // Don't add duplicate children (same label already exists under this parent)
    if (parentNode && parentNode.children.some(c => c.label.toLowerCase() === child.label.toLowerCase())) continue;
    const newChild = {
      ...makeNode(child.label, child.kind),
      status: child.value ? "partial" : "empty",
      value:  child.value != null ? child.value : null,
    };
    tree = { ...tree, nodes: insertChild(tree.nodes, child.parentId, newChild) };
    mutations.push({ type: "node:add", parentId: child.parentId, nodeId: newChild.id, label: child.label });
  }

  if (parsed.sharedPatternDetected) {
    const already = tree.shared.find(s => s.label.toLowerCase() === parsed.sharedPatternDetected.toLowerCase());
    if (!already) {
      const sn = makeNode(parsed.sharedPatternDetected, "shared");
      tree = { ...tree, shared: [...tree.shared, sn] };
      mutations.push({ type: "shared:hoist", label: parsed.sharedPatternDetected });
    }
  }

  tree.completeness = scoreTree(tree);
  tree.updatedAt    = new Date().toISOString();
  return { tree, mutations };
}
