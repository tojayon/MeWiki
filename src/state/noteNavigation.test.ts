import { describe, expect, it } from "vitest";
import { createNotebookFixture } from "../domain/testUtils/notebook.ts";
import { checkNoteDestination, noteDestinationUrl, readNoteDestination } from "./noteNavigation.ts";

describe("external note links", () => {
  it("round-trips stable identifiers without copying host, settings or publication parameters", () => {
    const target = { libraryId: "default", noteId: "note/#?=+", blockId: "formula:1&2" };
    const link = new URL(noteDestinationUrl("http://127.0.0.1:5280/?embed=1&workspace=example&hostOrigin=test#old", target));
    expect([...link.searchParams.keys()]).toEqual(["library", "note", "block"]);
    expect(link.hash).toBe("");
    expect(readNoteDestination(link)).toEqual(target);
    expect(noteDestinationUrl(link.origin, { libraryId: "other", noteId: "n-1" })).toBe("http://127.0.0.1:5280/?library=other&note=n-1");
  });

  it("ignores normal entry URLs and rejects incomplete or ambiguous targets", () => {
    const read = (query: string) => readNoteDestination(new URL("http://127.0.0.1:5280/?" + query));
    expect(read("library=other&embed=1")).toBeUndefined();
    for (const query of [
      "note=n", "library=x&block=b", "library=x&note=", "library=x&note=n&block=",
      "library=x&library=y&note=n", "library=x&note=a&note=b", "library=x&note=n&block=a&block=b",
      "library=x&note=%0A", "library=x&note=n&embed=1", "library=x&note=n#other",
    ]) expect(() => read(query)).toThrow();
  });

  it("locates the requested note in its own library and the requested block only within that note", () => {
    const { notes } = createNotebookFixture();
    const target = { libraryId: "other", noteId: "fixture-definition", blockId: "fixture-definition:text" };
    expect(() => checkNoteDestination(target, "other", notes)).not.toThrow();
    expect(() => checkNoteDestination(target, "default", notes)).toThrow();
    expect(() => checkNoteDestination({ ...target, noteId: "missing" }, "other", notes)).toThrow();
    expect(() => checkNoteDestination({ ...target, blockId: "fixture-application:formula" }, "other", notes)).toThrow();
  });
});
