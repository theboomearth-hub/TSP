import { describe, expect, it } from "vitest";
import { cleanFocus, forgetPendingFocus, peekPendingFocus, rememberPendingFocus, takePendingFocus } from "./pending-focus";

function memory() {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value), removeItem: (key: string) => void data.delete(key) };
}

describe("pending focus (home page sentence carried into setup)", () => {
  const sentence = "I lead growth at a B2B fintech in India, writing for CFOs.";

  it("keeps a full sentence once, then forgets it", () => {
    const store = memory();
    expect(rememberPendingFocus(`  ${sentence}  `, store, 1_000)).toBe(true);
    expect(peekPendingFocus(store, 2_000)).toBe(sentence);
    expect(takePendingFocus(store, 2_000)).toBe(sentence);
    expect(takePendingFocus(store, 2_000)).toBeNull();
  });

  it("ignores text too short to start setup from, and trims long text", () => {
    const store = memory();
    expect(rememberPendingFocus("founder", store)).toBe(false);
    expect(takePendingFocus(store)).toBeNull();
    expect(cleanFocus("x".repeat(900))).toHaveLength(500);
    expect(cleanFocus("I   run\n a  bakery chain")).toBe("I run a bakery chain");
  });

  it("expires after two hours and rejects tampered values", () => {
    const store = memory();
    rememberPendingFocus(sentence, store, 0);
    expect(takePendingFocus(store, 2 * 60 * 60_000 + 1)).toBeNull();
    store.setItem("tsp:pending-focus", JSON.stringify({ focus: 42, at: 0 }));
    expect(takePendingFocus(store, 1)).toBeNull();
    store.setItem("tsp:pending-focus", "{not json");
    expect(takePendingFocus(store, 1)).toBeNull();
    rememberPendingFocus(sentence, store, 0);
    forgetPendingFocus(store);
    expect(peekPendingFocus(store, 1)).toBeNull();
  });

  it("works when storage is unavailable", () => {
    expect(rememberPendingFocus(sentence, undefined)).toBe(false);
    expect(takePendingFocus(undefined)).toBeNull();
  });
});
