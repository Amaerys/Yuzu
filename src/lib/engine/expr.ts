// A small, safe calculator for card formulas (bench cards). Cards carry data, never code: a formula is parsed here into a
// tree and worked out against named numbers. No eval, no property access, no loops. Unknown names and bad syntax throw.
// Grammar: ternary ( a ? b : c ) > or (||) > and (&&) > compare (< <= > >= == !=) > + - > * / % > unary - ! > power (^) > call / number / name
export type Vars = Record<string, number>;
type Node = { k: "n"; v: number } | { k: "v"; n: string } | { k: "u"; o: string; a: Node } | { k: "b"; o: string; a: Node; b: Node } | { k: "t"; c: Node; a: Node; b: Node } | { k: "f"; n: string; a: Node[] };

const FN: Record<string, (...a: number[]) => number> = {
  min: (...a) => Math.min(...a), max: (...a) => Math.max(...a), abs: Math.abs, sqrt: Math.sqrt, exp: Math.exp, ln: Math.log, log: Math.log10, log10: Math.log10,
  pow: Math.pow, round: (x, d = 0) => { const m = 10 ** d; return Math.round(x * m) / m; }, floor: Math.floor, ceil: Math.ceil,
  clamp: (x, lo, hi) => Math.min(hi, Math.max(lo, x)), sin: Math.sin, cos: Math.cos, tanh: Math.tanh,
  /** if(cond, a, b) */ if: (c, a, b) => (c ? a : b), step: (x, edge) => (x >= edge ? 1 : 0), between: (x, lo, hi) => (x >= lo && x <= hi ? 1 : 0),
};
const CONST: Vars = { pi: Math.PI, e: Math.E };
const MAX_LEN = 600, MAX_DEPTH = 40;

export function parse(src: string): Node {
  if (typeof src !== "string" || src.length > MAX_LEN) throw new Error("formula too long");
  const toks = src.match(/\s*(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+|[A-Za-z_][A-Za-z0-9_]*|<=|>=|==|!=|&&|\|\||[-+*/%^()<>!?:,])/gy);
  if (!toks || toks.join("").length !== src.length - (src.length - src.trimEnd().length) && toks.join("").trimEnd().length !== src.trimEnd().length) throw new Error("formula not understood");
  const t = toks.map((x) => x.trim()); let i = 0, depth = 0;
  const peek = () => t[i]; const take = (x?: string) => { if (x !== undefined && t[i] !== x) throw new Error(`expected ${x}`); return t[i++]; };
  const deeper = <T,>(f: () => T): T => { if (++depth > MAX_DEPTH) throw new Error("formula too deep"); try { return f(); } finally { depth--; } };
  const bin = (next: () => Node, ops: string[]) => (): Node => { let a = next(); while (ops.includes(peek())) { const o = take(); a = { k: "b", o, a, b: next() }; } return a; };
  const primary = (): Node => deeper(() => {
    const x = take(); if (x === undefined) throw new Error("formula ends early");
    if (x === "(") { const e = ternary(); take(")"); return e; }
    if (/^[\d.]/.test(x)) return { k: "n", v: Number(x) };
    if (/^[A-Za-z_]/.test(x)) { if (peek() === "(") { take(); const a: Node[] = []; if (peek() !== ")") { a.push(ternary()); while (peek() === ",") { take(); a.push(ternary()); } } take(")"); if (!Object.hasOwn(FN, x)) throw new Error(`unknown function ${x}`); return { k: "f", n: x, a }; } return { k: "v", n: x }; }
    throw new Error(`unexpected ${x}`);
  });
  const power = (): Node => { const a = primary(); if (peek() === "^") { take(); return { k: "b", o: "^", a, b: unary() }; } return a; };
  const unary = (): Node => (peek() === "-" || peek() === "!" ? deeper(() => ({ k: "u", o: take(), a: unary() })) : power());
  const mul = bin(unary, ["*", "/", "%"]); const add = bin(mul, ["+", "-"]); const cmp = bin(add, ["<", "<=", ">", ">=", "==", "!="]); const and = bin(cmp, ["&&"]); const or = bin(and, ["||"]);
  const ternary = (): Node => deeper(() => { const c = or(); if (peek() === "?") { take(); const a = ternary(); take(":"); return { k: "t", c, a, b: ternary() }; } return c; });
  const out = ternary(); if (i < t.length) throw new Error(`unexpected ${t[i]}`); return out;
}

function run(n: Node, v: Vars): number {
  switch (n.k) {
    case "n": return n.v;
    case "v": if (Object.hasOwn(v, n.n)) return Number(v[n.n]); if (Object.hasOwn(CONST, n.n)) return CONST[n.n]; throw new Error(`unknown value ${n.n}`);
    case "u": return n.o === "-" ? -run(n.a, v) : run(n.a, v) ? 0 : 1;
    case "t": return run(n.c, v) ? run(n.a, v) : run(n.b, v);
    case "f": return FN[n.n](...n.a.map((x) => run(x, v)));
    case "b": { const a = run(n.a, v); if (n.o === "&&") return a && run(n.b, v) ? 1 : 0; if (n.o === "||") return a || run(n.b, v) ? 1 : 0; const b = run(n.b, v);
      switch (n.o) { case "+": return a + b; case "-": return a - b; case "*": return a * b; case "/": return a / b; case "%": return a % b; case "^": return Math.pow(a, b);
        case "<": return a < b ? 1 : 0; case "<=": return a <= b ? 1 : 0; case ">": return a > b ? 1 : 0; case ">=": return a >= b ? 1 : 0; case "==": return Math.abs(a - b) < 1e-9 ? 1 : 0; default: return Math.abs(a - b) < 1e-9 ? 0 : 1; } }
  }
}
const cache = new Map<string, Node>();
/** Work out a formula. Throws on a bad formula or an unknown name. */
export function calc(src: string, vars: Vars): number { let n = cache.get(src); if (!n) { n = parse(src); if (cache.size > 500) cache.clear(); cache.set(src, n); } return run(n, vars); }
/** The same, but a bad formula gives NaN instead of throwing (for drawing). */
export function calcSafe(src: string, vars: Vars): number { try { return calc(src, vars); } catch { return NaN; } }
/** A number for the screen: fixed decimals, no "-0", "–" for anything that is not a number. */
export function fmt(x: number, dp = 1): string { if (!Number.isFinite(x)) return "–"; const s = x.toFixed(Math.max(0, Math.min(6, dp))); return Number(s) === 0 ? s.replace("-", "") : s; }
