import type { Metadata } from "next";
import { Cinzel, Geist, Geist_Mono, IBM_Plex_Mono, Instrument_Serif, Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import { headers } from "next/headers";
import { AccountMenu } from "./AccountMenu";
import { ActiveMatchBar } from "./ActiveMatchBar";
import { AuthProvider, SignedIn, type AuthConfiguration } from "./auth/AuthProvider";
import { BalancePill } from "./BalancePill";
import { Brand } from "./Brand";
import { FriendSearch, FriendSearchButton } from "./FriendSearch";
import { HandleGate } from "./HandleGate";
import { LiveChallenges } from "./LiveChallenges";
import { MessagesButton } from "./MessagesButton";
import { MessagesDock } from "./MessagesDock";
import { MobileBottomNav } from "./MobileBottomNav";
import { MobileChromeAutoHide } from "./MobileChromeAutoHide";
import { NotificationsMenu } from "./NotificationsMenu";
import { RankBackgroundHost } from "./RankBackgroundHost";
import { SkyPicker } from "./SkyPicker";
import { TabNav } from "./TabNav";
import { DEFAULT_THEME } from "./theme";
import { betaModeEnabled } from "@/app/lib/betaMode";
import { embeddedWalletAuthEnabled } from "@/lib/embeddedWalletFeature";
import { hasDatabase } from "@/db";
import { handleFor } from "@/lib/profile";
import { getViewer } from "@/lib/viewer";
import "./globals.css";
// Universal liquid-glass chrome (header, field, /welcome); after globals so it wins ties.
import "./glass.css";

// Cinzel carries the ancient-inscription weight for headings; Inter keeps
// body copy and the header (wordmark + nav) legible; IBM Plex Mono gives
// prices, timers, and balances a console/oracle-readout feel. See the
// font-family assignments in globals.css (.display-font, .tabular-nums).
const cinzel = Cinzel({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-cinzel" });
const inter = Inter({ subsets: ["latin"], variable: "--font-sans" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-mono" });
// Arena page only (app/duel, .arena-* in globals.css): JetBrains Mono for its
// numbers, Space Grotesk for the PULSE wordmark.
const jetbrainsMono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500", "600", "700", "800"], variable: "--font-arena-mono" });
const spaceGrotesk = Space_Grotesk({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-arena-display" });
// Pulse match screen's liquid-glass look (app/PulseMatch.tsx, app/pulse-glass.css):
// Geist for UI text, Geist Mono for numbers, Instrument Serif for the timer,
// avatars and Sibyl's quote. Not preloaded: only the match screen uses them.
const geist = Geist({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-geist", preload: false });
const geistMono = Geist_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-geist-mono", preload: false });
const instrumentSerif = Instrument_Serif({ subsets: ["latin"], weight: "400", style: ["normal", "italic"], variable: "--font-instrument-serif", preload: false });

export const metadata: Metadata = {
  title: "Prophecy — Live market arenas",
  description: "Wager your foresight against the market. Live crypto arenas, decided in seconds.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // proxy.ts sends a per-request nonce CSP; Next.js only stamps that nonce on
  // scripts while rendering a request, so a prerendered page's scripts would
  // all be blocked. Reading headers makes every route render dynamically.
  await headers();

  let authConfig: AuthConfiguration = { provider: "clerk" };
  if (embeddedWalletAuthEnabled()) {
    const projectId = process.env.NEXT_PUBLIC_CDP_PROJECT_ID;
    if (!projectId) throw new Error("NEXT_PUBLIC_CDP_PROJECT_ID is required when embedded wallet auth is enabled");
    authConfig = { provider: "cdp", projectId };
  }
  // The account menu heads with your @handle, not the provider's name/email.
  // Profile saves call refresh(), which re-renders this layout with the new one.
  const viewer = await getViewer();
  const handle = viewer ? await handleFor(viewer.userId) : null;

  return (
    <html
      lang="en"
      data-theme={DEFAULT_THEME}
      suppressHydrationWarning
      className={`${cinzel.variable} ${inter.variable} ${plexMono.variable} ${jetbrainsMono.variable} ${spaceGrotesk.variable} ${geist.variable} ${geistMono.variable} ${instrumentSerif.variable}`}
    >
      {/* Obsidian only: the theme picker is gone, so a stored Navy/Moonstone choice is ignored. */}
      <body>
          <AuthProvider config={authConfig}>
          {/* The rank-tiered sky behind Pulse surfaces (lobby, match, tutorial); off elsewhere. */}
          <RankBackgroundHost />
          <header className="app-header">
          <div className="app-header-inner">
          <div className="desktop-header-content">
          <Brand />
          {/* Beta mode: no top nav — the Arena is the only section and it's home — so the friend finder takes the middle. */}
          {betaModeEnabled() ? <FriendSearch className="header-search" /> : <TabNav />}
          <div className="header-actions">
          <SignedIn><SkyPicker /></SignedIn>
          <SignedIn><BalancePill /></SignedIn>
          {/* Beta mode: no messaging (button, dock, profile Message button). */}
          {!betaModeEnabled() && <SignedIn><MessagesButton /></SignedIn>}
          <SignedIn><NotificationsMenu /></SignedIn>
          <AccountMenu handle={handle} />
          </div>
          </div>
          <div className="mobile-header-content">
          <Brand />
          <div className="mobile-header-actions">
          <SignedIn><SkyPicker /></SignedIn>
          <SignedIn><BalancePill /></SignedIn>
          {/* No Messages button on mobile (no room); beta mode's friend finder magnifier takes its slot. */}
          {betaModeEnabled() && <FriendSearchButton />}
          <SignedIn><NotificationsMenu /></SignedIn>
          <div className="mobile-account-control">
          <AccountMenu compact handle={handle} />
          </div>
          </div>
          </div>
          </div>
          </header>
          {/* One heartbeat for both header layouts' bells: presence + incoming challenges + unread messages. */}
          <SignedIn><LiveChallenges /></SignedIn>
          {/* The Messages dock, bottom-right (opened from the desktop header's Messages button). */}
          {!betaModeEnabled() && <SignedIn><MessagesDock /></SignedIn>}
          {/* Signed in without an @handle: pick one before anything else. */}
          <SignedIn><HandleGate initiallyNeeded={viewer !== null && handle === null && hasDatabase()} serverSignedIn={viewer !== null} /></SignedIn>
          {children}
          {/* Beta mode: no bottom nav either — the Arena is the only section. */}
          {!betaModeEnabled() && <MobileBottomNav />}
          <MobileChromeAutoHide />
          <ActiveMatchBar />
          </AuthProvider>
      </body>
    </html>
  );
}