import { describe, expect, it } from "vitest";
import { lobbyInviteIn, lobbyInviteMatchId, lobbyInvitePath } from "./lobbyInvite";

describe("lobbyInviteIn", () => {
  it("finds a full invite URL and keeps only its path", () => {
    const body = `Join my private BTC Pulse lobby · 60s round\nhttps://evil.example${lobbyInvitePath("btc", "4f1c-9a")}`;
    expect(lobbyInviteIn(body)).toEqual({ href: "/duel/btc/pulse/4f1c-9a?invite=1", text: "Join my private BTC Pulse lobby · 60s round" });
  });

  it("accepts a bare path", () => {
    expect(lobbyInviteIn("/duel/eth/pulse/abc?invite=1")?.href).toBe("/duel/eth/pulse/abc?invite=1");
  });

  it("ignores ordinary messages and other links", () => {
    expect(lobbyInviteIn("gg, rematch?")).toBeNull();
    expect(lobbyInviteIn("https://prophecy.example/duel/btc/pulse/abc")).toBeNull();
    expect(lobbyInviteIn("/duel/btc/pulse/abc?invite=1&next=//evil")).toBeNull();
  });
});

describe("lobbyInviteMatchId", () => {
  it("reads the match id from an invite path", () => {
    expect(lobbyInviteMatchId(lobbyInvitePath("btc", "4f1c-9a"))).toBe("4f1c-9a");
  });

  it("rejects anything that isn't an invite path", () => {
    expect(lobbyInviteMatchId("/duel/btc/pulse/abc")).toBeNull();
    expect(lobbyInviteMatchId("https://x.example/duel/btc/pulse/abc?invite=1")).toBeNull();
  });
});
