/**
 * A card's spec as its sections (ADR 0315): the text before the first `##` heading, and one section per `##` after it.
 * The card's Spec tab draws an index from them. Pure, so the rule is read in one place: a `##` inside a fenced code
 * block is code, not a heading, and two sections with one title get distinct ids.
 */
export interface SpecSection {
  /** Stable for the same title; what the index scrolls to. */
  id: string;
  title: string;
  /** The markdown under the heading, without it. */
  body: string;
}

export interface SpecParts {
  /** The text before the first section: a line or two of what the spec is about. */
  intro: string;
  sections: SpecSection[];
}

const slug = (title: string) =>
  title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "secao";

export function splitSpec(markdown: string): SpecParts {
  const intro: string[] = [];
  const sections: { title: string; lines: string[] }[] = [];
  let fence: string | null = null;
  for (const line of markdown.split("\n")) {
    const mark = /^\s*(```|~~~)/.exec(line)?.[1];
    if (mark) fence = fence === null ? mark : fence === mark ? null : fence;
    const heading = fence === null ? /^##\s+(\S.*?)\s*#*\s*$/.exec(line) : null;
    if (heading?.[1]) {
      sections.push({ title: heading[1], lines: [] });
      continue;
    }
    (sections.at(-1)?.lines ?? intro).push(line);
  }
  const seen = new Map<string, number>();
  return {
    intro: intro.join("\n").trim(),
    sections: sections.map((s) => {
      const base = slug(s.title);
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return { id: n === 1 ? base : `${base}-${n}`, title: s.title, body: s.lines.join("\n").trim() };
    }),
  };
}
