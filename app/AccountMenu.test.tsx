// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  openAccountSettings: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("@/app/auth/AuthProvider", () => ({
  SignInAction: ({ children }: { children: React.ReactNode }) => children,
  useAppAuth: () => ({
    error: null,
    isLoaded: true,
    isSignedIn: true,
    openAccountSettings: auth.openAccountSettings,
    provider: "clerk",
    signOut: auth.signOut,
    user: {
      userId: "user-1",
      firstName: "Ada",
      username: "ada",
      imageUrl: null,
      smartAccountAddress: null,
      walletChainId: null,
    },
  }),
}));

import { AccountMenu } from "@/app/AccountMenu";

describe("AccountMenu", () => {
  afterEach(cleanup);

  it("closes when a pointer press lands outside the dropdown", () => {
    const { container } = render(<AccountMenu handle="ada" />);
    const menu = container.querySelector("details");
    expect(menu).toBeTruthy();
    menu!.open = true;

    fireEvent.pointerDown(document.body);

    expect(menu!.open).toBe(false);
  });

  it("stays open for pointer presses inside the dropdown", () => {
    const { container } = render(<AccountMenu handle="ada" />);
    const menu = container.querySelector("details");
    expect(menu).toBeTruthy();
    menu!.open = true;

    fireEvent.pointerDown(screen.getByRole("link", { name: "Profile" }));

    expect(menu!.open).toBe(true);
  });
});
