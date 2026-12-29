import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { formatSize } from "../src/files";
import { describeNotices, describeTraces, explain } from "../src/messages";
import { EngineError } from "../src/protocol";
import { fillTemplate, leftover, TEMPLATES } from "../src/templates";

const rust = (file: string) =>
  readFileSync(new URL(`../../crates/zebrure/src/${file}`, import.meta.url), "utf8");
/** Codes texte renvoyés par une fonction `code()` du moteur. */
const codes = (source: string) => {
  const body = source.slice(source.indexOf("fn code("));
  return [...body.slice(0, body.indexOf("\n    }\n")).matchAll(/=> "([a-z-]+)"/g)].map(([, code]) => code!);
};
const unexpected = explain(new Error("?"));

describe("chaque code du moteur a son message", () => {
  // Celui-ci est géré avant l'envoi : le texte vide n'atteint pas le moteur.
  const errors = codes(rust("error.rs")).filter((code) => code !== "empty-text");

  test("la lecture du code Rust fonctionne", () => {
    expect(errors.length).toBeGreaterThan(8);
  });
  test.each(errors)("erreur %s", (code) => {
    expect(explain(new EngineError(code))).not.toBe(unexpected);
  });
  test.each(codes(rust("metadata.rs")))("métadonnée %s", (code) => {
    expect(describeTraces([code])).toMatch(/^Sera retiré : .+\.$/);
  });
  test.each(codes(rust("source.rs")))("avertissement %s", (code) => {
    expect(describeNotices([code])).not.toBe("");
  });
});

test("rien à dire, rien d'affiché", () => {
  expect(describeTraces([])).toBe("");
  expect(describeNotices([])).toBe("");
});

test("les caractères refusés sont cités", () => {
  expect(explain(new EngineError("unsupported-characters", "日本"))).toContain("日本");
});

describe("exemples de textes", () => {
  const date = new Date(2027, 2, 12);
  test.each(TEMPLATES)("$label tient dans la limite et sélectionne la partie à remplacer", (template) => {
    const { text, start, end } = fillTemplate(template, date);
    expect(text.length).toBeLessThanOrEqual(120);
    expect(text.slice(start, end)).toBe(template.recipient);
    expect(text).toContain("12/03/2027");
    expect(leftover(text)).toBe(template.recipient);
    expect(leftover(text.replace(template.recipient, "agence Dupont"))).toBeNull();
  });
});

test.each([
  [900, "1\u00a0Ko"],
  [355_000, "355\u00a0Ko"],
  [1_340_000, "1,3\u00a0Mo"],
  [24_000_000, "24\u00a0Mo"],
])("%i octets", (bytes, expected) => {
  expect(formatSize(bytes)).toBe(expected);
});
