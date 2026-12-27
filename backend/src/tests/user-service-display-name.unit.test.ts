import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { displayNameError } from "../user-service/display-name.ts";

test("[display-name] accepts first-and-last names, including accents, hyphens and apostrophes", () => {
  for (const name of [
    "Marcus Webb",
    "Inês Duarte",
    "Mary-Jane O'Neill",
    "  Tom   Gallagher  ",
    "Jean de la Fontaine",
  ]) {
    assertEquals(displayNameError(name, "user"), null);
  }
});

test("[display-name] rejects ids, digits, single words, blanks and over-long names", () => {
  assertEquals(
    displayNameError("a1234", "a1234"),
    "display name must be a first and last name, letters only"
  );
  assertEquals(
    displayNameError("Trader 7", "t7"),
    "display name must be a first and last name, letters only"
  );
  assertEquals(
    displayNameError("testerertesterer", "testerer"),
    "display name must be a first and last name, letters only"
  );
  assertEquals(displayNameError(undefined, "x"), "display name must be 3 to 60 characters");
  assertEquals(
    displayNameError("A".repeat(30) + " " + "B".repeat(30), "x"),
    "display name must be 3 to 60 characters"
  );
  assertEquals(
    displayNameError("Bob Smith", "bob smith"),
    "display name must differ from the username"
  );
});
