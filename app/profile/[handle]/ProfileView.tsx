"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { SignInAction } from "@/app/auth/AuthProvider";
import { AuthorLink } from "@/app/AuthorLink";
import { ArenaIcon, ContrarianIcon, DaredevilIcon, LinkIcon, LockIcon, MessagesIcon, PatientIcon, PinIcon, SwiftIcon } from "@/app/icons";
import { EmberFlame } from "@/app/EmberFlame";
import { avatarGradient } from "@/app/lib/avatar";
import { showMessages } from "@/app/lib/messages";
import type { Profile, ProfileActivity, ProfilePortfolio } from "@/app/lib/profiles";
import { bannerBackground, websiteLabel } from "@/app/lib/profileEdit";
import {
  ARCHETYPE_NAMES,
  ASSET_META,
  MAX_PINS,
  accuracyTone,
  isPinnableMatch,
  signatureAsset,
  type Archetype,
  type ArchetypeId,
  type AssetAccuracy,
  type Highlight,
  type ProfileRecords,
} from "@/app/lib/profileTraits";
import { betaModeEnabled } from "@/app/lib/betaMode";
import { followProfile, togglePinnedMatch } from "@/app/profile/actions";
import { EditProfileDialog, type EditableProfile } from "@/app/profile/EditProfileDialog";
import type { BlockState } from "@/lib/blocks";
import type { MatchHistoryEntry, MatchRecord } from "@/lib/match";
import { rankTier } from "@/app/lib/rank";
import { BlockMenu, UnblockButton } from "@/app/profile/[handle]/BlockMenu";
import { ChallengeControl, type ChallengeState } from "@/app/profile/[handle]/ChallengeDialog";
import { PinnedHighlight } from "@/app/profile/[handle]/PinnedHighlight";
import { PnlChart, type PnlPoint } from "@/app/profile/[handle]/PnlChart";
import { ProfileKpis } from "@/app/profile/[handle]/ProfileKpis";
import { cancelChallenge, dismissChallenge } from "@/app/profile/challengeActions";
import { PostCard } from "@/app/PostCard";
import { RankBadge } from "@/app/RankBadge";

// "Pro Terminal" layout, top to bottom in one ≤1200px column: header (avatar,
// identity, actions — no card), KPI strip (ProfileKpis), performance row (own
// P&L chart | Accuracy by asset + Pinned highlight), own match history
// table, then the Omens / Comments / Portfolio tabs when beta mode allows them.

type TabId = "omens" | "comments" | "portfolio";

const TABS: { id: TabId; label: string }[] = [
  { id: "omens", label: "Omens" },
  { id: "comments", label: "Comments" },
  { id: "portfolio", label: "Portfolio" },
];

// How often a friend's profile re-checks whether they're online (GET /api/presence).
const PRESENCE_POLL_MS = 5_000;
// Beta mode hides Omens (and their Comments) and the 24h Portfolio — every tab.
const tabsFor = () => (betaModeEnabled() ? [] : TABS);

const compactCount = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usdCents = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const signedPct = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
const signedUsd = (n: number) => `${n >= 0 ? "+" : "−"}${usdCents.format(Math.abs(n))}`;
const signedCount = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "±0");
const tone = (n: number | null) => (n === null || n === 0 ? "" : n > 0 ? " is-up" : " is-down");
const roundLength = (seconds: number) =>
  seconds % 3600 === 0 ? `${seconds / 3600}h` : seconds % 60 === 0 ? `${seconds / 60}m` : `${seconds}s`;
const RESULT_LABEL = { won: "Win", lost: "Loss", tie: "Tie" } as const;

// A settled match plus what the server resolved for display: the opponent's
// name (+ profile link when they're a real account with a handle) and a relative time (formatted server-side so SSR and hydration agree).
export type ProfileMatch = MatchHistoryEntry & { opponentName: string; playedLabel: string; opponentHref?: string };

export type OwnProfile = {
  matches: ProfileMatch[];
  record: MatchRecord;
  edit: EditableProfile;
  pinnedMatchIds: string[];
  // Pinned won matches, in pin order (the Pinned highlight card).
  highlights: Highlight[];
  // Every settled round's P&L, oldest first, and the server's clock (the P&L chart).
  pnl: PnlPoint[];
  now: number;
  challenges: SentChallenge[];
  // False until /welcome is finished; shows a card linking back to it.
  onboarded: boolean;
};

// A pending challenge you sent, resolved for display (target name/rank from
// their profile, `terms` from challengeTerms, relative `sentLabel`).
export type SentChallenge = { id: string; handle: string; name: string; rank: string; href?: string; terms: string; sentLabel: string; status: "pending" | "declined" | "expired" };

// How they trade: per-asset accuracy (+ signature asset) and archetype.
// `accuracySource` explains where the numbers come from (Arena round P&L).
export type ProfileTraits = { accuracy: AssetAccuracy[]; archetype: Archetype | null; accuracySource?: string };

const ARCHETYPE_ICONS: Record<ArchetypeId, (props: { className?: string }) => React.JSX.Element> = {
  swift: SwiftIcon,
  patient: PatientIcon,
  contrarian: ContrarianIcon,
  daredevil: DaredevilIcon,
};

type ProfileViewProps = {
  profile: Profile;
  activity: ProfileActivity;
  // All-time records for the KPI strip (lib/activity.ts); null before any activity.
  records: ProfileRecords | null;
  // null when locked (never sent) or when this user has no session.
  portfolio: ProfilePortfolio | null;
  portfolioLocked: boolean;
  viewerRank: string;
  initiallyFollowing: boolean;
  // Follow saves via followProfile; signed out it opens sign-in instead.
  signedIn?: boolean;
  // Someone else's profile: they follow you back, which (with your Follow) unlocks Challenge.
  followsYou?: boolean;
  // Friends only: they have the app open right now (challenges need you both online).
  online?: boolean;
  // Someone else's profile: show Message beside Follow (never in beta mode).
  messageable?: boolean;
  // Signed in on a real account's profile: blocks either way (lib/blocks.ts).
  // Either one swaps Follow/Message/Challenge for a note (and Unblock, if it's yours).
  block?: BlockState;
  traits: ProfileTraits;
  // Someone else's profile only: which Challenge button to show.
  challenge?: ChallengeState;
  // Set on /profile (the signed-in viewer's own page): Edit profile + Challenge
  // (→ Arena) in place of Follow, Net Embers + W/L/T in the KPI strip, the P&L
  // chart, Pinned highlight and the match history table with Pin buttons.
  self?: OwnProfile;
};

export function ProfileView({ profile, activity, records, portfolio, portfolioLocked, viewerRank, initiallyFollowing, signedIn = false, followsYou = false, online = false, messageable = false, block, traits, challenge, self }: ProfileViewProps) {
  // Beta mode leaves no tabs at all: no tab bar or panel then.
  const tabs = tabsFor();
  const [tab, setTab] = useState<TabId | null>(() => tabs[0]?.id ?? null);
  const [editing, setEditing] = useState(false);
  // Own profiles may have no handle yet; the page supplies a stable seed instead.
  const seed = self?.edit.avatarSeed ?? profile.handle;
  const [following, setFollowing] = useState(initiallyFollowing);
  const [followError, setFollowError] = useState<string | null>(null);
  const [, startFollow] = useTransition();
  const friends = signedIn && following && followsYou;
  const [friendOnline, setFriendOnline] = useState(online);

  // Keep a friend's online status (and with it the Challenge button) current while you're on their page.
  useEffect(() => {
    if (!friends) return;
    const check = () =>
      fetch(`/api/presence?handle=${encodeURIComponent(profile.handle)}`, { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((data: { online: boolean } | null) => {
          if (data) setFriendOnline(data.online);
        })
        .catch(() => {});
    void check();
    const timer = setInterval(check, PRESENCE_POLL_MS);
    return () => clearInterval(timer);
  }, [friends, profile.handle]);
  const followers = profile.followers + Number(following) - Number(initiallyFollowing);
  const [pinPendingId, setPinPendingId] = useState<string | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const [, startPin] = useTransition();
  const ArchetypeIcon = traits.archetype ? ARCHETYPE_ICONS[traits.archetype.id] : null;
  const signature = signatureAsset(traits.accuracy);
  const showAccuracy = traits.accuracy.length > 0;

  // Optimistic; Challenge re-checks the saved follow on the server.
  const toggleFollow = () => {
    const next = !following;
    setFollowing(next);
    setFollowError(null);
    startFollow(async () => {
      const result = await followProfile(profile.handle, next).catch(() => ({ ok: false as const, error: "Couldn't save your follow — try again." }));
      if (!result.ok) {
        setFollowing(!next);
        setFollowError(result.error);
      }
    });
  };

  // Pin/unpin from the match history; the action refreshes the page, so Pinned highlight updates too.
  const togglePin = (id: string) => {
    setPinPendingId(id);
    setPinError(null);
    startPin(async () => {
      try {
        const result = await togglePinnedMatch(id);
        if (!result.ok) setPinError(result.error);
      } catch {
        setPinError("Couldn't update your pins — try again.");
      }
      setPinPendingId(null);
    });
  };

  return (
    <div className={`profile-terminal${profile.banner ? " has-banner" : ""}`}>
      {profile.banner && <div className="profile-banner" aria-hidden="true" style={{ background: bannerBackground(profile.banner) }} />}
      <header className="profile-header" data-rank={rankTier(profile.rank)}>
        <div className="profile-avatar" aria-hidden="true" style={{ background: avatarGradient(seed) }}>
          {/* Clerk-hosted; a plain img avoids allow-listing its domain for next/image. */}
          {profile.imageUrl ? <img src={profile.imageUrl} alt="" /> : profile.avatarInitial}
        </div>
        <div className="profile-identity">
          <div className="profile-name-row">
            <h1>{profile.name}</h1>
            <RankBadge rank={profile.rank} seed={seed} size="lg" />
          </div>
          <p className="profile-subline">
            {profile.handle ? (
              <span className="profile-handle">
                {profile.handle}
                {followsYou && <span className="profile-follows-you">Follows you</span>}
                {friends && friendOnline && <span className="profile-online">Online</span>}
              </span>
            ) : (
              self && (
                <button type="button" className="profile-handle-prompt" onClick={() => setEditing(true)}>
                  Choose your @handle
                </button>
              )
            )}
            {traits.archetype && ArchetypeIcon && (
              <>
                {(profile.handle || self) && (
                  <span className="profile-sep" aria-hidden="true">
                    ·
                  </span>
                )}
                <span className="profile-archetype" data-archetype={traits.archetype.id}>
                  <ArchetypeIcon />
                  <strong>{ARCHETYPE_NAMES[traits.archetype.id]}</strong>
                  <span className="muted">— {traits.archetype.detail}</span>
                </span>
              </>
            )}
          </p>
          <p className="profile-stats">
            <span>
              <strong>{compactCount.format(followers).toLowerCase()}</strong> {followers === 1 ? "follower" : "followers"}
            </span>
            <span>
              <strong>{compactCount.format(profile.following).toLowerCase()}</strong> following
            </span>
            <span>Joined {profile.joined}</span>
            {signature && (
              <span>
                Signature <strong>{signature.asset}</strong>
              </span>
            )}
          </p>
          {profile.bio && <p className="profile-bio">{profile.bio}</p>}
          {(profile.location || profile.website) && (
            <p className="profile-meta">
              {profile.location && (
                <span>
                  <PinIcon />
                  {profile.location}
                </span>
              )}
              {profile.website && (
                // User-supplied link: only ever http(s) (normalizeWebsite), and nofollow/ugc.
                <a href={profile.website} target="_blank" rel="noopener noreferrer nofollow ugc">
                  <LinkIcon />
                  {websiteLabel(profile.website)}
                </a>
              )}
            </p>
          )}
        </div>
        <div className="profile-header-actions">
          {self ? (
            <div className="profile-actions">
              <button type="button" className="profile-follow is-following" onClick={() => setEditing(true)}>
                Edit profile
              </button>
              {/* Nobody to challenge on your own page: find an opponent in the Arena lobby. */}
              <Link href="/duel" className="profile-follow profile-arena-link">
                <ArenaIcon />
                Challenge
              </Link>
            </div>
          ) : block && (block.youBlocked || block.blockedYou) ? (
            <>
              <div className="profile-actions">
                <BlockMenu handle={profile.handle} blocked={block.youBlocked} />
                {block.youBlocked && <UnblockButton handle={profile.handle} />}
              </div>
              <p className="profile-challenge-note muted">
                {block.youBlocked
                  ? `You blocked ${profile.handle} — you can't follow or message each other, and their posts are hidden from your feed.`
                  : `${profile.handle} blocked you — you can't follow or message them.`}
              </p>
            </>
          ) : (
            <ChallengeControl
              state={challenge ?? { kind: "ready" }}
              target={{ handle: profile.handle, name: profile.name, rank: profile.rank }}
              viewerRank={viewerRank}
              following={following}
              followsYou={followsYou}
              online={friends && friendOnline}
            >
              {/* Blocking unfollows you both; drop the optimistic Follow until the refresh lands. */}
              {block && <BlockMenu handle={profile.handle} blocked={false} onSaved={(blocked) => blocked && setFollowing(false)} />}
              {signedIn ? (
                <button
                  type="button"
                  className={`profile-follow${following ? " is-following" : ""}`}
                  aria-pressed={following}
                  onClick={toggleFollow}
                >
                  {following ? "Following" : "Follow"}
                </button>
              ) : (
                <SignInAction>
                  <button type="button" className="profile-follow">
                    Follow
                  </button>
                </SignInAction>
              )}
              {/* Opens the Messages dock on this conversation (app/MessagesDock.tsx). */}
              {messageable && !betaModeEnabled() &&
                (signedIn ? (
                  <button
                    type="button"
                    className="profile-message-button"
                    aria-label={`Message ${profile.name}`}
                    title="Message"
                    onClick={() => showMessages({ kind: "thread", peer: { handle: profile.handle, name: profile.name, imageUrl: profile.imageUrl } })}
                  >
                    <MessagesIcon />
                  </button>
                ) : (
                  <SignInAction>
                    <button type="button" className="profile-message-button" aria-label={`Message ${profile.name}`} title="Message">
                      <MessagesIcon />
                    </button>
                  </SignInAction>
                ))}
            </ChallengeControl>
          )}
          {followError && (
            <p className="profile-edit-error" role="alert">
              {followError}
            </p>
          )}
        </div>
      </header>

      {self && !self.onboarded && (
        <Link href="/welcome" className="profile-setup">
          <span className="profile-setup-mark" aria-hidden="true">
            ✦
          </span>
          <span className="profile-setup-text">
            <strong>Finish setting up your account</strong>
            <span className="muted">Two minutes: why you&apos;re here, your experience, what to follow.</span>
          </span>
          <span aria-hidden="true">→</span>
        </Link>
      )}
      {self && editing && <EditProfileDialog initial={self.edit} onClose={() => setEditing(false)} />}

      <ProfileKpis records={records} record={self?.record} />

      {(self || showAccuracy) && (
        <div className="profile-performance">
          {self && <PnlChart points={self.pnl} now={self.now} />}
          <div className="profile-performance-side">
            {showAccuracy && <AccuracyCard accuracy={traits.accuracy} source={traits.accuracySource} />}
            {self && <PinnedHighlight highlights={self.highlights} editable />}
          </div>
        </div>
      )}

      {self && (
        <>
          <SentChallenges challenges={self.challenges} />
          <MatchHistory
            matches={self.matches}
            record={self.record}
            pinnedIds={self.pinnedMatchIds}
            pendingId={pinPendingId}
            error={pinError}
            onTogglePin={togglePin}
          />
        </>
      )}

      {tab && (
        <section className="profile-activity" aria-label="Activity">
          <div className="feed-tabs profile-tabs" role="tablist" aria-label="Activity">
            {tabs.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`profile-tab-${id}`}
                aria-selected={tab === id}
                aria-controls="profile-panel"
                className={tab === id ? "active" : ""}
                onClick={() => setTab(id)}
              >
                {label}
                {id === "portfolio" && portfolioLocked && <LockIcon className="profile-tab-lock" />}
              </button>
            ))}
          </div>

          <div id="profile-panel" role="tabpanel" aria-labelledby={`profile-tab-${tab}`}>
            {tab === "omens" && <OmensTab activity={activity} />}
            {tab === "comments" && <CommentsTab activity={activity} />}
            {tab === "portfolio" &&
              (self ? (
                <p className="muted feed-empty">
                  Your live 24h session is in the Arena.{" "}
                  <Link href="/duel/portfolio" className="profile-empty-link">
                    Open Portfolio →
                  </Link>
                </p>
              ) : portfolioLocked ? (
                <LockedPortfolio profile={profile} viewerRank={viewerRank} />
              ) : (
                <PortfolioTab portfolio={portfolio} />
              ))}
          </div>
        </section>
      )}
    </div>
  );
}

// Every asset they've played, most accurate first: ticker | bar | percentage (≥60% up, <45% down).
function AccuracyCard({ accuracy, source }: { accuracy: AssetAccuracy[]; source?: string }) {
  const signature = signatureAsset(accuracy);
  const rows = [...accuracy].sort((a, b) => b.accuracy - a.accuracy);
  return (
    <section className="profile-card profile-accuracy" aria-label="Accuracy by asset">
      <div className="profile-card-head">
        <h2 className="profile-card-label" title={source}>
          Accuracy by asset
        </h2>
        {signature && (
          <span className="profile-card-meta">
            Signature <strong>{signature.asset}</strong>
          </span>
        )}
      </div>
      <ul className="profile-accuracy-list">
        {rows.map((row) => {
          const meta = ASSET_META[row.asset];
          const pct = Math.round(row.accuracy * 100);
          const inProfit = Math.round(row.accuracy * row.calls);
          return (
            <li key={row.asset} className="profile-accuracy-row" title={`${inProfit} of ${row.calls} ${row.calls === 1 ? "round" : "rounds"} in profit`}>
              <span className="profile-accuracy-asset">
                {meta && (
                  <span className={`market-symbol ${meta.symbolClass}`} aria-hidden="true">
                    {meta.symbol}
                  </span>
                )}
                {row.asset}
              </span>
              <span className="profile-accuracy-bar" aria-hidden="true">
                <span style={{ width: `${pct}%` }} />
              </span>
              <strong className={`profile-accuracy-pct ${accuracyTone(row.accuracy)}`}>{pct}%</strong>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// Challenges you've sent that are still waiting, plus declined and expired
// ones until you clear them, above your match history.
function SentChallenges({ challenges }: { challenges: SentChallenge[] }) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startUpdate] = useTransition();
  if (challenges.length === 0) return null;
  const count = (status: SentChallenge["status"]) => challenges.filter((challenge) => challenge.status === status).length;
  const [pendingCount, declinedCount, expiredCount] = [count("pending"), count("declined"), count("expired")];

  // Cancel a pending one, or clear a declined/expired one.
  const close = ({ id, status }: SentChallenge) => {
    setBusyId(id);
    setError(null);
    startUpdate(async () => {
      const action = status === "pending" ? cancelChallenge : dismissChallenge;
      const result = await action(id).catch(() => ({ ok: false as const, error: "Couldn't update — try again." }));
      if (!result.ok) setError(result.error);
      setBusyId(null);
    });
  };

  return (
    <section className="profile-sent" aria-label="Sent challenges">
      <p className="profile-trade-summary muted">
        {[
          pendingCount > 0 && `${pendingCount} pending ${pendingCount === 1 ? "challenge" : "challenges"}`,
          declinedCount > 0 && `${declinedCount} declined`,
          expiredCount > 0 && `${expiredCount} expired`,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <ul className="profile-matches">
        {challenges.map((challenge) => (
          <li key={challenge.id} className="profile-match profile-sent-row">
            <span className="profile-match-result profile-sent-icon" aria-hidden="true">
              <ArenaIcon />
            </span>
            <div className="profile-match-main">
              <strong>
                vs {challenge.href ? <Link href={challenge.href}>{challenge.name}</Link> : challenge.name}{" "}
                <RankBadge rank={challenge.rank} seed={challenge.handle} />
              </strong>
              <span className="muted">
                {challenge.terms} · sent {challenge.sentLabel}
              </span>
            </div>
            <span className="profile-sent-status" data-status={challenge.status}>
              {challenge.status === "pending" ? "Pending" : challenge.status === "declined" ? "Declined" : "Expired"}
            </span>
            <div className="profile-match-pin">
              <button type="button" className="profile-pin" disabled={busyId === challenge.id} onClick={() => close(challenge)}>
                {busyId === challenge.id ? "…" : challenge.status === "pending" ? "Cancel" : "Clear"}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {error && (
        <p className="profile-pin-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

type MatchHistoryProps = {
  matches: ProfileMatch[];
  record: MatchRecord;
  pinnedIds: string[];
  pendingId: string | null;
  error: string | null;
  onTogglePin: (id: string) => void;
};

// Own profile: the newest settled matches as a table (numeric columns right-aligned,
// mono numerals), Pin on profitable wins in the last column (shown on row hover
// where there is hover). ≤639px each row restacks: result pill | opponent +
// "ASSET · stake · time" | your P&L over net Embers (CSS only, same markup).
function MatchHistory({ matches, record, pinnedIds, pendingId, error, onTogglePin }: MatchHistoryProps) {
  const full = pinnedIds.length >= MAX_PINS;
  const stakeText = (wager: number) => (wager > 0 ? `${wager} Embers` : "No stakes");
  return (
    <section className="profile-card profile-history" aria-labelledby="profile-history-title">
      <div className="profile-card-head">
        <h2 id="profile-history-title" className="profile-card-title">
          Match history
        </h2>
        <span className="profile-card-meta">
          {record.played} {record.played === 1 ? "match" : "matches"}
          {record.played > matches.length && ` · last ${matches.length} shown`}
        </span>
      </div>
      {error && (
        <p className="profile-pin-error" role="alert">
          {error}
        </p>
      )}
      {matches.length === 0 ? (
        <p className="muted profile-history-empty">
          No matches yet.{" "}
          <Link href="/duel" className="profile-empty-link">
            Play a round in the Arena →
          </Link>
        </p>
      ) : (
        <div className="profile-history-scroll">
          <table className="profile-history-table">
            <thead>
              <tr>
                <th scope="col">Result</th>
                <th scope="col">Opponent</th>
                <th scope="col">Asset</th>
                <th scope="col" className="is-num">Round</th>
                <th scope="col" className="is-num">Stake</th>
                <th scope="col" className="is-num">Your P&amp;L</th>
                <th scope="col" className="is-num">Their P&amp;L</th>
                <th scope="col" className="is-num">Embers</th>
                <th scope="col" className="is-num">When</th>
                <th scope="col">
                  <span className="sr-only">Pin</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {matches.map((match) => {
                const pinned = pinnedIds.includes(match.id);
                return (
                  <tr key={match.id} data-result={match.result} className={pinned ? "is-pinned" : undefined}>
                    <td className="profile-history-result">
                      <span className="profile-result-pill">{RESULT_LABEL[match.result]}</span>
                    </td>
                    <td className="profile-history-opponent">
                      <span className="profile-history-name">
                        {match.opponentHref ? <Link href={match.opponentHref}>{match.opponentName}</Link> : match.opponentName}
                      </span>
                      <span className="profile-history-meta">
                        {match.market.toUpperCase()} · {stakeText(match.wager)} · {match.playedLabel}
                      </span>
                    </td>
                    <td className="profile-history-asset">{match.market.toUpperCase()}</td>
                    <td className="is-num profile-history-round">{roundLength(match.timerSeconds)}</td>
                    <td className="is-num profile-history-stake">{match.wager > 0 ? match.wager : "—"}</td>
                    <td className={`is-num profile-history-pnl${tone(match.yourProfit)}`}>{match.yourProfit === null ? "—" : signedUsd(match.yourProfit)}</td>
                    <td className="is-num profile-history-their">{match.opponentProfit === null ? "—" : signedUsd(match.opponentProfit)}</td>
                    <td className={`is-num profile-history-embers${tone(match.net)}`}>
                      {signedCount(match.net)} <EmberFlame size={13} decorative />
                    </td>
                    <td className="is-num profile-history-when">{match.playedLabel}</td>
                    <td className="profile-history-pin">
                      {isPinnableMatch(match) && <PinButton pinned={pinned} full={full} pending={pendingId === match.id} onClick={() => onTogglePin(match.id)} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function PinButton({ pinned, full, pending, onClick }: { pinned: boolean; full: boolean; pending: boolean; onClick: () => void }) {
  const blocked = !pinned && full;
  return (
    <button
      type="button"
      className={`profile-pin${pinned ? " is-pinned" : ""}`}
      aria-pressed={pinned}
      disabled={pending || blocked}
      title={blocked ? `Unpin one first — ${MAX_PINS} max` : pinned ? "Unpin from your highlights" : "Pin to your highlights"}
      onClick={onClick}
    >
      <span aria-hidden="true">✦</span>
      <span className="profile-pin-label">{pending ? "…" : pinned ? "Pinned" : "Pin"}</span>
    </button>
  );
}

function OmensTab({ activity }: { activity: ProfileActivity }) {
  if (activity.omens.length === 0) return <p className="muted feed-empty">No omens yet.</p>;
  return (
    <div className="feed-list feed-panel">
      {activity.omens.map((post) => (
        <PostCard key={post.id} post={post} />
      ))}
    </div>
  );
}

function CommentsTab({ activity }: { activity: ProfileActivity }) {
  if (activity.comments.length === 0) return <p className="muted feed-empty">No comments yet.</p>;
  return (
    <div className="feed-list">
      {activity.comments.map(({ reply, post }) => (
        <article key={reply.id} className="profile-comment">
          <p className="profile-comment-context muted">
            Replying to <AuthorLink handle={post.handle} name={post.author} account={post.saved} />
            <span className="profile-comment-snippet">“{post.content}”</span>
          </p>
          <p className="profile-comment-body">{reply.content}</p>
          <p className="profile-comment-meta muted">
            {reply.timestamp} · ♡ {reply.likes}
          </p>
        </article>
      ))}
    </div>
  );
}

function PortfolioTab({ portfolio }: { portfolio: ProfilePortfolio | null }) {
  if (!portfolio) return <p className="muted feed-empty">No active portfolio session.</p>;
  return (
    <section className="profile-portfolio">
      <div className="profile-portfolio-head">
        <div>
          <span className="eyebrow">24h session · ends in {portfolio.endsIn}</span>
          <strong className="profile-portfolio-equity">{usd.format(portfolio.equity)}</strong>
        </div>
        <span className={`profile-pnl ${portfolio.pnlPct >= 0 ? "is-up" : "is-down"}`}>{signedPct(portfolio.pnlPct)}</span>
      </div>
      <ul className="profile-lots">
        {portfolio.lots.map((lot) => (
          <li key={`${lot.symbol}-${lot.kind}`} className="profile-lot">
            <span className="profile-lot-icon" aria-hidden="true" style={{ background: avatarGradient(lot.symbol) }}>
              {lot.symbol[0]}
            </span>
            <strong>{lot.symbol}</strong>
            <span className="profile-lot-kind">
              {lot.kind === "spot" ? "Spot" : `${lot.leverage}× ${lot.side === "short" ? "Short" : "Long"}`}
            </span>
            <span className="profile-lot-value">{usd.format(lot.value)}</span>
            <span className={`profile-pnl ${lot.pnlPct >= 0 ? "is-up" : "is-down"}`}>{signedPct(lot.pnlPct)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Shown in place of the portfolio when the viewer ranks below the profile.
// The blurred rows behind the card are empty placeholders — the real
// portfolio was never sent (see app/profile/[handle]/page.tsx).
function LockedPortfolio({ profile, viewerRank }: { profile: Profile; viewerRank: string }) {
  return (
    <section className="profile-locked">
      <div className="profile-locked-preview" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="profile-lot profile-lot--ghost">
            <span className="profile-lot-icon" />
            <span />
            <span />
          </div>
        ))}
      </div>
      <div className="profile-locked-card">
        <LockIcon className="profile-locked-icon" />
        <h2>Portfolio locked</h2>
        <p className="muted">
          Only <RankBadge rank={profile.rank} seed={profile.handle} /> and above can see {profile.name}&rsquo;s portfolio.
          You&rsquo;re <RankBadge rank={viewerRank} seed="viewer" />.
        </p>
        <Link href="/duel" className="profile-locked-cta">
          Rank up in the Arena
        </Link>
      </div>
    </section>
  );
}
