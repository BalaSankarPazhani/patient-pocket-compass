import { readFileSync } from "node:fs";
import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  HELP,
  HelpSyntaxError,
  helpFor,
  inlineText,
  parseHelp,
  parseInline,
  renderBlocks,
  sectionOf,
  slugify,
  tourSection,
  type HelpBlock,
} from "./help";

const doc = (body: string) => parseHelp(`# Help\n\nIntro.\n\n${body}`);

describe("parseInline", () => {
  it("reads bold, italics and code, nested too", () => {
    expect(parseInline("Press **Save** now")).toEqual([
      { kind: "text", text: "Press " },
      { kind: "bold", children: [{ kind: "text", text: "Save" }] },
      { kind: "text", text: " now" },
    ]);
    expect(parseInline("*say it*, `anu`")).toEqual([
      { kind: "italic", children: [{ kind: "text", text: "say it" }] },
      { kind: "text", text: ", " },
      { kind: "code", text: "anu" },
    ]);
    expect(inlineText(parseInline("**Open *this* `x`**"))).toBe("Open this x");
  });

  it("refuses links, images, HTML, underscores and unclosed markers", () => {
    for (const bad of [
      "see [the docs](https://x)",
      "![a](b.png)",
      "a <b>bold</b>",
      "__bold__",
      "an _emphasis_ here",
      "**open",
      "*open",
      "`open",
    ]) {
      expect(() => parseInline(bad, 3), bad).toThrow(HelpSyntaxError);
    }
  });
});

describe("parseHelp", () => {
  it("reads headings, tags, tasks, paragraphs and both lists", () => {
    const [intro, desk] = doc(
      [
        "## Front desk [desk]",
        "",
        "### Check in",
        "1. First step",
        "   continues here.",
        "2. **Second**",
        "",
        "- a bullet",
        "- another",
        "",
        "A paragraph",
        "over two lines.",
      ].join("\n"),
    );
    expect(intro).toMatchObject({ id: "help", level: 1, tag: null });
    expect(intro!.blocks).toEqual([
      { kind: "paragraph", content: [{ kind: "text", text: "Intro." }] },
    ]);
    expect(desk).toMatchObject({ id: "front-desk", title: "Front desk", level: 2, tag: "desk" });
    expect(desk!.tasks).toEqual([{ id: "check-in", title: "Check in" }]);
    expect(desk!.blocks.map((b) => b.kind)).toEqual(["task", "list", "list", "paragraph"]);
    const [, ordered, bullets, para] = desk!.blocks;
    expect(ordered).toMatchObject({ kind: "list", ordered: true });
    expect(inlineText((ordered as Extract<HelpBlock, { kind: "list" }>).items[0]!)).toBe(
      "First step continues here.",
    );
    expect(bullets).toMatchObject({ kind: "list", ordered: false });
    expect(inlineText((para as Extract<HelpBlock, { kind: "paragraph" }>).content)).toBe(
      "A paragraph over two lines.",
    );
  });

  it("drops comments and rules, and keeps line numbers in errors", () => {
    const sections = parseHelp("<!--\n a\n b\n-->\n# Help\n\n---\n\nText.\n");
    expect(sections).toHaveLength(1);
    expect(() => parseHelp("<!--\nx\n-->\n# Help\n\n| a | b |")).toThrow(/line 6/);
  });

  it("refuses what it can't render", () => {
    for (const bad of [
      "#### Deep",
      "> 1. a numbered list in a box",
      "| a | b |",
      "* star bullet",
      "```\ncode\n```",
      "- item\n  - nested",
      "## Who [nurse]",
      "### Task [desk]",
      "   indented text",
    ]) {
      expect(() => doc(bad), bad).toThrow(HelpSyntaxError);
    }
    expect(() => parseHelp("Text before a heading")).toThrow(HelpSyntaxError);
  });

  it("reads a box: `> ` lines with a paragraph and bullets (spec 12 0.3)", () => {
    const [section] = doc(
      "> **Try it**\n> Two lines.\n>\n> - one\n>   continued\n> - two\n\nAfter.",
    );
    const [, box, after] = section!.blocks;
    expect(box!.kind).toBe("box");
    const inner = (box as Extract<HelpBlock, { kind: "box" }>).blocks;
    expect(inner.map((b) => b.kind)).toEqual(["paragraph", "list"]);
    const list = inner[1] as Extract<HelpBlock, { kind: "list" }>;
    expect(list.items.map(inlineText)).toEqual(["one continued", "two"]);
    expect(after!.kind).toBe("paragraph");
    const html = renderToStaticMarkup(<>{renderBlocks([box!])}</>);
    expect(html).toMatch(/^<aside[^>]*><p><strong[^>]*>Try it<\/strong> Two lines\.<\/p><ul/);
  });

  it("makes unique anchors", () => {
    const [, a, b] = doc("## Checkout [desk]\n\n## Checkout [doctor]\n");
    expect([a!.id, b!.id]).toEqual(["checkout", "checkout-2"]);
    expect(slugify("Send out and recall")).toBe("send-out-and-recall");
    expect(slugify("A patient's visit, step by step")).toBe("a-patient-s-visit-step-by-step");
  });
});

describe("the help for a role", () => {
  const sections = doc(
    [
      "## Getting started [both]",
      "## Front desk [desk]",
      "## Doctor [doctor]",
      "## Privacy [both]",
      "# Tour for judges [tour]",
    ].join("\n\n"),
  );
  const ids = (s: { id: string }[]) => s.map((x) => x.id);

  it("shows the shared sections and the role's own, never the tour", () => {
    expect(ids(helpFor("desk", false, sections))).toEqual([
      "help",
      "getting-started",
      "front-desk",
      "privacy",
    ]);
    expect(ids(helpFor("doctor", false, sections))).toEqual([
      "help",
      "getting-started",
      "doctor",
      "privacy",
    ]);
    expect(ids(helpFor("desk", true, sections))).toContain("doctor");
    expect(ids(helpFor(null, false, sections))).toEqual(["help", "getting-started", "privacy"]);
    expect(tourSection(sections)?.id).toBe("tour-for-judges");
  });
});

describe("docs/help/help.md (the real file)", () => {
  it("parses without anything outside the subset", () => {
    const source = readFileSync("docs/help/help.md", "utf8");
    expect(() => parseHelp(source)).not.toThrow();
    expect(HELP.length).toBeGreaterThan(5);
  });

  it("has the sections /help and /tour need, tagged", () => {
    const tagged = Object.fromEntries(HELP.map((s) => [s.id, s.tag]));
    expect(tagged).toMatchObject({
      "getting-started": "both",
      "a-patient-s-visit-step-by-step": "both",
      "front-desk": "desk",
      doctor: "doctor",
      "privacy-in-short": "both",
      "tour-for-judges": "tour",
    });
  });

  it("has every anchor the context links use", () => {
    for (const anchor of [
      "the-queue-as-lanes",
      "your-queue",
      "register-a-new-patient",
      "the-patient-page",
      "follow-up-calls",
      "practice",
      "settings",
      "finish-the-visit",
      "checkout",
    ]) {
      expect(sectionOf(anchor), anchor).not.toBeNull();
    }
  });

  it("renders to elements with no raw HTML", () => {
    const nodes = HELP.flatMap((s) => renderBlocks(s.blocks));
    expect(nodes.every((n) => isValidElement(n))).toBe(true);
    const html = renderToStaticMarkup(<>{nodes as ReactElement[]}</>);
    expect(html).toContain("<strong");
    expect(html).toContain('<h3 id="register-a-new-patient"');
    expect(html).not.toContain("**");
    expect(html).not.toContain("[desk]");
  });
});
