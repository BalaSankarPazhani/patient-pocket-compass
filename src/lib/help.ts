/**
 * The in-app help (spec 10a, Task A). `docs/help/help.md` is imported as text at build time and
 * parsed here into sections, with a renderer for exactly the subset of Markdown it uses:
 *
 * - `#`, `##`, `###` headings; `##` (and `#`) headings may end in a tag: [desk] [doctor] [both] [tour]
 * - paragraphs (lines joined until a blank line)
 * - numbered (`1. `) and bulleted (`- `) lists, one level; an item continues on indented lines
 * - inline `**bold**`, `*italics*` and `` `code` ``
 * - a box: consecutive `> ` lines (paragraphs and `- ` bullets inside), shown as a framed aside
 * - `<!-- comments -->` and `---` rules are dropped
 *
 * Anything else (links, images, tables, nested lists, HTML, deeper headings, an unclosed
 * marker) throws a HelpSyntaxError naming the line, and a test parses the real file, so the help
 * can't silently render broken. The renderer builds React elements; never raw HTML.
 */
import { createElement, Fragment, type ReactNode } from "react";

import helpSource from "../../docs/help/help.md?raw";

export type HelpTag = "desk" | "doctor" | "both" | "tour";

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "bold"; children: Inline[] }
  | { kind: "italic"; children: Inline[] }
  | { kind: "code"; text: string };

export type HelpBlock =
  | { kind: "task"; id: string; title: string }
  | { kind: "paragraph"; content: Inline[] }
  | { kind: "list"; ordered: boolean; items: Inline[][] }
  | { kind: "box"; blocks: HelpBlock[] };

export interface HelpTask {
  id: string;
  title: string;
}

export interface HelpSection {
  id: string;
  title: string;
  /** 1 for a `#` heading (the intro, the tour), 2 for `##`. */
  level: 1 | 2;
  tag: HelpTag | null;
  blocks: HelpBlock[];
  /** The `###` tasks in this section, for the contents list. */
  tasks: HelpTask[];
}

export class HelpSyntaxError extends Error {
  constructor(line: number, message: string) {
    super(`help.md line ${line}: ${message}`);
    this.name = "HelpSyntaxError";
  }
}

const TAGS: readonly HelpTag[] = ["desk", "doctor", "both", "tour"];

/** "Register a new patient" → "register-a-new-patient"; anchors for /help#… */
export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

/** `**bold**`, `*italics*` and `` `code` ``; anything else that looks like markup throws. */
export function parseInline(text: string, line = 0): Inline[] {
  if (/!?\[[^\]]*\]\(/.test(text))
    throw new HelpSyntaxError(line, "links and images aren't supported");
  if (/<\/?[a-z!]/i.test(text)) throw new HelpSyntaxError(line, "HTML isn't supported");
  if (/(^|[^\\])__|(^|\s)_[^\s_][^_]*_(\s|$)/.test(text)) {
    throw new HelpSyntaxError(line, "use * and ** for emphasis, not _");
  }
  const out: Inline[] = [];
  let buffer = "";
  const flush = () => {
    if (buffer) out.push({ kind: "text", text: buffer });
    buffer = "";
  };
  let i = 0;
  while (i < text.length) {
    if (text[i] === "`") {
      const end = text.indexOf("`", i + 1);
      if (end < 0) throw new HelpSyntaxError(line, "unclosed `code`");
      flush();
      out.push({ kind: "code", text: text.slice(i + 1, end) });
      i = end + 1;
    } else if (text.startsWith("**", i)) {
      const end = closing(text, i + 2, "**");
      if (end < 0) throw new HelpSyntaxError(line, "unclosed **bold**");
      flush();
      out.push({ kind: "bold", children: parseInline(text.slice(i + 2, end), line) });
      i = end + 2;
    } else if (text[i] === "*") {
      const end = closing(text, i + 1, "*");
      if (end < 0) throw new HelpSyntaxError(line, "unclosed *italics*");
      flush();
      out.push({ kind: "italic", children: parseInline(text.slice(i + 1, end), line) });
      i = end + 1;
    } else {
      buffer += text[i];
      i += 1;
    }
  }
  flush();
  return out;
}

/** Where a marker closes, skipping `code` spans and (for `*`) any `**` inside. */
function closing(text: string, from: number, marker: "*" | "**"): number {
  let i = from;
  while (i < text.length) {
    if (text[i] === "`") {
      const end = text.indexOf("`", i + 1);
      if (end < 0) return -1;
      i = end + 1;
    } else if (text.startsWith("**", i)) {
      if (marker === "**") return i;
      const end = text.indexOf("**", i + 2);
      if (end < 0) return -1;
      i = end + 2;
    } else if (text[i] === "*" && marker === "*") {
      return i;
    } else {
      i += 1;
    }
  }
  return -1;
}

/** Plain text of inline content (for headings, labels, checks). */
export function inlineText(content: Inline[]): string {
  return content
    .map((n) => (n.kind === "text" || n.kind === "code" ? n.text : inlineText(n.children)))
    .join("");
}

function splitTag(title: string, line: number): { title: string; tag: HelpTag | null } {
  const m = title.match(/^(.*?)\s*\[([a-z]+)\]$/);
  if (!m) return { title, tag: null };
  if (!TAGS.includes(m[2] as HelpTag)) throw new HelpSyntaxError(line, `unknown tag [${m[2]}]`);
  return { title: m[1]!, tag: m[2] as HelpTag };
}

/** Parses help.md into sections. Throws HelpSyntaxError on anything outside the subset. */
export function parseHelp(source: string): HelpSection[] {
  // Comments go, but keep their newlines so line numbers stay right.
  const text = source.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ""));
  const lines = text.split("\n");
  const sections: HelpSection[] = [];
  const used = new Set<string>();
  const uniqueId = (title: string) => {
    const base = slugify(title) || "section";
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  };

  let section: HelpSection | null = null;
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[]; line: number } | null = null;
  let paragraphLine = 0;

  const flush = () => {
    if (paragraph.length) {
      current(paragraphLine).blocks.push({
        kind: "paragraph",
        content: parseInline(paragraph.join(" "), paragraphLine),
      });
      paragraph = [];
    }
    if (list) {
      const l = list;
      current(l.line).blocks.push({
        kind: "list",
        ordered: l.ordered,
        items: l.items.map((item) => parseInline(item, l.line)),
      });
      list = null;
    }
  };
  let box: { lines: string[]; line: number } | null = null;
  const flushBox = () => {
    if (!box) return;
    const b = box;
    box = null;
    const blocks: HelpBlock[] = [];
    let para: string[] = [];
    let items: string[] = [];
    const end = () => {
      if (para.length)
        blocks.push({ kind: "paragraph", content: parseInline(para.join(" "), b.line) });
      if (items.length)
        blocks.push({
          kind: "list",
          ordered: false,
          items: items.map((i) => parseInline(i, b.line)),
        });
      para = [];
      items = [];
    };
    for (const inner of b.lines) {
      const bullet = inner.match(/^-\s+(.*)$/);
      if (inner.trim() === "") end();
      else if (bullet) {
        if (para.length) end();
        items.push(bullet[1]!.trim());
      } else if (/^\s+/.test(inner) && items.length) items[items.length - 1] += ` ${inner.trim()}`;
      else if (/^(\d+\.\s|[*+]\s|>|\|)/.test(inner))
        throw new HelpSyntaxError(b.line, `unsupported markup in a box: ${inner.slice(0, 20)}`);
      else {
        if (items.length) end();
        para.push(inner.trim());
      }
    }
    end();
    current(b.line).blocks.push({ kind: "box", blocks });
  };
  const current = (line: number): HelpSection => {
    if (!section) throw new HelpSyntaxError(line, "text before the first heading");
    return section;
  };

  lines.forEach((raw, index) => {
    const n = index + 1;
    const line = raw.replace(/\s+$/, "");
    if (/^>(\s|$)/.test(line)) {
      flush();
      if (!box) box = { lines: [], line: n };
      box.lines.push(line.replace(/^>\s?/, ""));
      return;
    }
    flushBox();
    if (line === "") {
      flush();
      return;
    }
    if (line === "---") {
      flush();
      return;
    }
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      flush();
      const level = heading[1]!.length;
      if (level > 3) throw new HelpSyntaxError(n, `${heading[1]} headings aren't supported`);
      const { title, tag } = splitTag(heading[2]!.trim(), n);
      if (level === 3) {
        if (tag) throw new HelpSyntaxError(n, "tags go on ## headings");
        const s = current(n);
        const task = { id: uniqueId(title), title };
        s.tasks.push(task);
        s.blocks.push({ kind: "task", ...task });
        return;
      }
      section = { id: uniqueId(title), title, level: level as 1 | 2, tag, blocks: [], tasks: [] };
      sections.push(section);
      return;
    }
    const ordered = line.match(/^(\d+)\.\s+(.*)$/);
    const bullet = line.match(/^-\s+(.*)$/);
    if (ordered || bullet) {
      if (paragraph.length) flush();
      const isOrdered = Boolean(ordered);
      if (list && list.ordered !== isOrdered) flush();
      if (!list) list = { ordered: isOrdered, items: [], line: n };
      list.items.push((ordered ? ordered[2] : bullet![1])!.trim());
      return;
    }
    if (/^\s+/.test(line)) {
      const rest = line.trim();
      if (/^(\d+\.|[-*+])\s/.test(rest))
        throw new HelpSyntaxError(n, "nested lists aren't supported");
      if (list) {
        list.items[list.items.length - 1] += ` ${rest}`;
        return;
      }
      throw new HelpSyntaxError(n, "indented text outside a list");
    }
    if (/^([*+]\s|>|\||```|={3,}|-{3,}|\d+\)\s)/.test(line)) {
      throw new HelpSyntaxError(n, `unsupported markup: ${line.slice(0, 20)}`);
    }
    if (list) flush();
    if (!paragraph.length) paragraphLine = n;
    paragraph.push(line.trim());
  });
  flushBox();
  flush();
  return sections;
}

/** The parsed help, once per load (the source is bundled at build time). */
export const HELP: HelpSection[] = parseHelp(helpSource);

export type HelpRole = "desk" | "doctor";

/**
 * What /help shows a role: the intro, the shared sections and the role's own section, in the
 * file's order. `other` adds the other role's section (read-only text, no data). Never the tour.
 */
export function helpFor(
  role: HelpRole | null,
  other = false,
  sections: HelpSection[] = HELP,
): HelpSection[] {
  return sections.filter((s) => {
    if (s.tag === "tour") return false;
    if (s.tag === null || s.tag === "both") return true;
    if (role === null) return false;
    return s.tag === role || other;
  });
}

/** The tour for judges (/tour). */
export function tourSection(sections: HelpSection[] = HELP): HelpSection | null {
  return sections.find((s) => s.tag === "tour") ?? null;
}

/** The tour's numbered steps, in order (from docs/help/help.md). */
export function tourSteps(): Inline[][] {
  const tour = tourSection();
  const list = tour?.blocks.find((b) => b.kind === "list" && b.ordered);
  return list && list.kind === "list" ? list.items : [];
}

/** The section that holds an anchor (a section or task id), for context links. */
export function sectionOf(anchor: string, sections: HelpSection[] = HELP): HelpSection | null {
  return sections.find((s) => s.id === anchor || s.tasks.some((t) => t.id === anchor)) ?? null;
}

// ---------------------------------------------------------------------------------------------
// Rendering (React elements, no HTML strings)

export function renderInline(content: Inline[], keyPrefix = "i"): ReactNode[] {
  return content.map((node, i) => {
    const key = `${keyPrefix}-${i}`;
    switch (node.kind) {
      case "text":
        return createElement(Fragment, { key }, node.text);
      case "bold":
        return createElement(
          "strong",
          { key, className: "font-semibold text-foreground" },
          renderInline(node.children, key),
        );
      case "italic":
        return createElement("em", { key }, renderInline(node.children, key));
      case "code":
        return createElement(
          "code",
          { key, className: "rounded bg-secondary px-1.5 py-0.5 font-mono text-[0.9em]" },
          node.text,
        );
    }
  });
}

export function renderBlocks(blocks: HelpBlock[]): ReactNode[] {
  return blocks.map((block, i) => {
    const key = `b-${i}`;
    switch (block.kind) {
      case "task":
        return createElement(
          "h3",
          {
            key,
            id: block.id,
            className: "scroll-mt-24 pt-4 font-display text-xl leading-snug text-foreground",
          },
          block.title,
        );
      case "paragraph":
        return createElement("p", { key }, renderInline(block.content, key));
      case "list":
        return createElement(
          block.ordered ? "ol" : "ul",
          {
            key,
            className: block.ordered
              ? "list-decimal space-y-1.5 pl-6 marker:text-muted-foreground"
              : "list-disc space-y-1.5 pl-6 marker:text-muted-foreground",
          },
          block.items.map((item, j) =>
            createElement(
              "li",
              { key: `${key}-${j}`, className: "pl-1" },
              renderInline(item, `${key}-${j}`),
            ),
          ),
        );
      case "box":
        return createElement(
          "aside",
          { key, className: "space-y-2 rounded-lg border border-border bg-secondary/40 p-4" },
          renderBlocks(block.blocks),
        );
    }
  });
}
