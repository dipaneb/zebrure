import { describe, expect, test } from "vitest";
import { applyPattern, cleanName, DEFAULT_PATTERN, stem, uniqueNames } from "../src/names";

const parts = { original: "CNI recto.jpg", position: 3, total: 12, date: new Date(2027, 2, 2) };

describe("modèle de nom", () => {
  test("nom par défaut", () => {
    expect(applyPattern(DEFAULT_PATTERN, parts)).toBe("CNI recto-filigrane");
  });

  test("tous les repères, date dans l'ordre alphabétique", () => {
    expect(applyPattern("{date} {n} {nom}", parts)).toBe("2027-03-02 03 CNI recto");
  });

  test("la numérotation garde l'ordre au tri alphabétique, même au-delà de 99", () => {
    const numbered = Array.from({ length: 120 }, (_, i) =>
      applyPattern("{n}", { ...parts, position: i + 1, total: 120 }),
    );
    expect(numbered.toSorted()).toEqual(numbered);
  });

  test("un repère inconnu ou présent dans le nom d'origine est laissé tel quel", () => {
    expect(applyPattern("{autre}-{nom}", { ...parts, original: "{n}.pdf" })).toBe("{autre}-{n}");
  });
});

test.each([
  ["bail.signé.pdf", "bail.signé"],
  ["sans extension", "sans extension"],
  [".pdf", ".pdf"],
  ["Avis d'imposition 2026.PDF", "Avis d'imposition 2026"],
  ["facture n.12 du mois", "facture n.12 du mois"],
])("extension de « %s »", (name, expected) => {
  expect(stem(name)).toBe(expected);
});

describe("noms acceptés partout", () => {
  test.each([
    ["a/b\\c:d*e?f\"g<h>i|j", "a-b-c-d-e-f-g-h-i-j"],
    ["../../etc/passwd", "-..-etc-passwd"],
    ["  espaces   multiples  ", "espaces multiples"],
    ["fin avec point.", "fin avec point"],
    ["CON", "CON-"],
    ["", "document"],
    ["...", "document"],
    // Ce caractère invisible afficherait « facturefdp.exe » à l'envers.
    ["facture\u202efdp.exe", "facturefdp.exe"],
    ["pie\u0300ce", "pièce"],
  ])("%j", (name, expected) => {
    expect(cleanName(name)).toBe(expected);
  });

  test("longueur limitée", () => {
    expect(cleanName("a".repeat(500))).toHaveLength(120);
  });

  test("les doublons sont numérotés, majuscules comprises", () => {
    expect(uniqueNames(["scan", "Scan", "scan-2", "scan"])).toEqual(["scan", "Scan-2", "scan-2-2", "scan-3"]);
  });
});
