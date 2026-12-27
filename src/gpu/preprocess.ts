// The first half of turning GLSL into WGSL (glsl.ts): what a GLSL compiler does before it reads any code. Takes out comments, follows #if and
// #define, and gives back the pieces of code that are left.

/** One word, number or sign of code. */
export type Token = string;
interface Macro { args: string[] | null; body: Token[] }

const WORDS = /[A-Za-z_]\w*|0[xX][0-9a-fA-F]+[uU]?|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[uUfF]?|<<=|>>=|\+\+|--|<=|>=|==|!=|&&|\|\||\^\^|[-+*/%&|^]=|<<|>>|[^\s\w]/g;
export const words = (s: string): Token[] => s.match(WORDS) ?? [];
export const isName = (t: Token | undefined): boolean => t !== undefined && /^[A-Za-z_]/.test(t);

/** How tightly each sign binds, loosest first. */
export const BINDS: Record<string, number> = { "||": 1, "^^": 2, "&&": 3, "|": 4, "^": 5, "&": 6, "==": 7, "!=": 7, "<": 8, ">": 8, "<=": 8, ">=": 8, "<<": 9, ">>": 9, "+": 10, "-": 10, "*": 11, "/": 11, "%": 11 };

/** Work out whole-number sums, as in #if and in the sizes of arrays. */
export function sum(tokens: Token[]): number {
  let at = 0;
  const one = (): number => {
    const t = tokens[at++];
    if (t === "(") {
      const v = all(0);
      at++;
      return v;
    }
    if (t === "!") return one() ? 0 : 1;
    if (t === "-") return -one();
    if (t === "+") return one();
    const v = Number((t ?? "").replace(/[uUfF]$/, ""));
    if (Number.isNaN(v) && !isName(t)) throw new Error(`can't work out ${tokens.join(" ")}`);
    return v || 0; // a name nobody defined counts as 0
  };
  const all = (from: number): number => {
    let a = one();
    for (;;) {
      const op = tokens[at], binds = BINDS[op];
      if (!binds || binds <= from) return a;
      at++;
      const b = all(binds);
      a = { "||": +(a || b ? 1 : 0), "&&": +(a && b ? 1 : 0), "^^": +(!a !== !b), "|": a | b, "^": a ^ b, "&": a & b, "==": +(a === b), "!=": +(a !== b), "<": +(a < b), ">": +(a > b), "<=": +(a <= b), ">=": +(a >= b), "<<": a << b, ">>": a >> b, "+": a + b, "-": a - b, "*": a * b, "/": a / b, "%": a % b }[op]!;
    }
  };
  return all(0);
}

export function preprocess(source: string): Token[] {
  const macros = new Map<string, Macro>(), out: Token[] = [], lines = source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, "").replace(/\\\r?\n/g, " ").split("\n");
  const expand = (tokens: Token[], not: string[]): Token[] => {
    const got: Token[] = [];
    for (let k = 0; k < tokens.length; k++) {
      const t = tokens[k], m = macros.get(t);
      if (!m || not.includes(t) || (m.args && tokens[k + 1] !== "(")) {
        got.push(t);
        continue;
      }
      if (!m.args) {
        for (const x of expand(m.body, [...not, t])) got.push(x);
        continue;
      }
      const given: Token[][] = [[]];
      let deep = 0;
      for (k += 1; ; k++) {
        const x = tokens[k];
        if (x === undefined) throw new Error(`${t}( never closes`);
        if (x === "(" && deep++ === 0) continue;
        if (x === ")" && --deep === 0) break;
        if (x === "," && deep === 1) given.push([]);
        else given[given.length - 1].push(x);
      }
      const ready = given.map((g) => expand(g, not));
      for (const x of expand(m.body.flatMap((b) => { const n = m.args!.indexOf(b); return n < 0 ? [b] : ready[n]; }), [...not, t])) got.push(x);
    }
    return got;
  };
  /** Code between two #defines, which can hold a macro's arguments spread over lines. */
  let kept: string[] = [];
  const flush = () => {
    if (kept.length) for (const t of expand(words(kept.join("\n")), [])) out.push(t);
    kept = [];
  };
  const holds = (rest: string) => {
    const t = words(rest), flat: Token[] = [];
    for (let k = 0; k < t.length; k++) {
      if (t[k] !== "defined") flat.push(t[k]);
      else if (t[k + 1] === "(") {
        flat.push(macros.has(t[k + 2]) ? "1" : "0");
        k += 3;
      } else flat.push(macros.has(t[++k]) ? "1" : "0");
    }
    return !!sum(expand(flat, []));
  };
  /** For each #if that's open: whether its lines count now, whether one of its branches did already, and whether what it stands in does. */
  const open: { now: boolean; been: boolean; around: boolean }[] = [];
  let live = true;
  for (const line of lines) {
    const s = line.trimStart();
    if (s[0] !== "#") {
      if (live && s) kept.push(s);
      continue;
    }
    const [, what, rest] = s.match(/^#\s*(\w*)\s*(.*)$/)!, top = open[open.length - 1];
    if (what === "if" || what === "ifdef" || what === "ifndef") {
      const yes: boolean = live && (what === "if" ? holds(rest) : macros.has(rest.trim()) === (what === "ifdef"));
      open.push({ now: yes, been: yes, around: live });
      live = yes;
    } else if (what === "elif" || what === "else") {
      live = top.now = top.around && !top.been && (what === "else" || holds(rest));
      top.been ||= live;
    } else if (what === "endif") live = open.pop()!.around;
    else if (live && what === "define") {
      flush();
      const [, name, args, body] = rest.match(/^(\w+)(?:\(([^)]*)\))?\s*(.*)$/)!;
      macros.set(name, { args: args === undefined ? null : args.split(",").map((a) => a.trim()).filter(Boolean), body: words(body) });
    } else if (live && what === "undef") {
      flush();
      macros.delete(rest.trim());
    }
  }
  flush();
  return out;
}
