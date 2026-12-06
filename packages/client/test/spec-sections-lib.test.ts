import { describe, expect, test } from "bun:test";
import { splitSpec } from "../src/lib/spec-sections";

describe("a spec's sections", () => {
  test("the text before the first ## is the intro, and each ## opens a section", () => {
    const parts = splitSpec("Resumo.\n\n## Spec\n\nO que muda.\n\n## Design\n\nLink.\n");
    expect(parts.intro).toBe("Resumo.");
    expect(parts.sections).toEqual([
      { id: "spec", title: "Spec", body: "O que muda." },
      { id: "design", title: "Design", body: "Link." },
    ]);
  });

  test("a ## inside a code block is code, and a ### stays in its section", () => {
    const parts = splitSpec("## Testes\n\n```md\n## nao e secao\n```\n\n### Sub\n\ntexto");
    expect(parts.sections).toHaveLength(1);
    expect(parts.sections[0]?.body).toContain("## nao e secao");
    expect(parts.sections[0]?.body).toContain("### Sub");
  });

  test("titles with accents and repeats get readable, distinct ids", () => {
    const ids = splitSpec("## Métricas\n\na\n\n## Métricas\n\nb\n\n## 100% pronto?\n\nc").sections.map((s) => s.id);
    expect(ids).toEqual(["metricas", "metricas-2", "100-pronto"]);
  });

  test("no heading is all intro, nothing at all is empty, and a section with no text has an empty body", () => {
    expect(splitSpec("só texto")).toEqual({ intro: "só texto", sections: [] });
    expect(splitSpec("")).toEqual({ intro: "", sections: [] });
    expect(splitSpec("## Vazia\n## Cheia\n\nx").sections.map((s) => s.body)).toEqual(["", "x"]);
  });

  test("a closing run of # and spaces is not part of the title", () => {
    expect(splitSpec("## Spec ##\n\nx").sections[0]?.title).toBe("Spec");
  });
});
