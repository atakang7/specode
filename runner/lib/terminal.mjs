import { MODEL } from "./config.mjs";

// ---------------------------------------------------------------------------
// Terminal output
// ---------------------------------------------------------------------------

export const C = {
  reset:  "\x1b[0m",  bold:  "\x1b[1m",  dim:    "\x1b[2m",
  cyan:   "\x1b[36m", green: "\x1b[32m",  yellow: "\x1b[33m",
  gray:   "\x1b[90m", white: "\x1b[97m",  red:    "\x1b[31m",
  blue:   "\x1b[34m",
};

export function renderTree(tree) {
  const icons = {
    complete: `${C.green}✓${C.reset}`, partial: `${C.yellow}~${C.reset}`,
    empty:    `${C.gray}○${C.reset}`,  "n/a":   `${C.dim}-${C.reset}`,
  };
  const lines = [];
  function rn(node, depth) {
    const indent = "  ".repeat(depth);
    const icon   = icons[node.status] || "?";
    const val    = node.value   ? `${C.dim}: ${node.value.slice(0, 60)}${C.reset}` : "";
    const ref    = node.sharedRef ? ` ${C.blue}[→shared]${C.reset}` : "";
    lines.push(`${indent}${icon} ${C.white}${node.label}${C.reset}${val}${ref}`);
    for (const child of node.children) rn(child, depth + 1);
  }
  for (const n of tree.nodes) rn(n, 0);
  if (tree.shared.length) {
    lines.push(`\n${C.gray}── shared subtrees ──${C.reset}`);
    for (const s of tree.shared) {
      const val = s.value ? `${C.dim}: ${s.value.slice(0, 60)}${C.reset}` : "";
      lines.push(`  ${C.cyan}◆ ${s.label}${C.reset}${val}`);
    }
  }
  return lines.join("\n");
}

export function divider() {
  process.stdout.write(C.gray + "─".repeat(process.stdout.columns || 80) + C.reset + "\n");
}

export function header(tree, sessionId) {
  const cov   = tree.completeness;
  const color = cov >= 85 ? C.green : cov >= 50 ? C.yellow : C.red;
  process.stdout.write(
    `\n${C.bold}${C.cyan}SPECODE${C.reset}  ` +
    `${C.gray}session:${C.reset} ${C.dim}${sessionId}${C.reset}\n` +
    `${C.gray}model:${C.reset} ${MODEL}  ` +
    `${C.gray}verbosity:${C.reset} ${tree.verbosity}  ` +
    `${C.gray}coverage:${C.reset} ${color}${cov}%${C.reset}\n`
  );
}
