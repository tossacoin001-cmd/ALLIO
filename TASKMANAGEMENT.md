# Lux Catalog: task management

One place for what is being done, by whom, and how we know it is finished.
Read `AGENTS.md` first (this is not the Next.js you know), then this file,
then `docs/AGENT-WORKFLOW.md` before you touch anything.

**People and agents:** the **Founder** decides and runs production SQL and
payments. **Claude Code** builds and designs. **Cline** audits, checks and
makes small, tested fixes. Anyone may add a task; only the Founder moves a
task to *approved*.

## Rules that never bend

1. **Plan, then tests, then build.** A task is not started until it has a
   written goal and an acceptance test. The test is written and seen failing
   before the fix.
2. **Verify before you fix.** Reproduce the problem and say how. A report from
   another agent is a lead, not a fact (see T-001: half of one report was
   wrong).
3. **Own branch, small commits.** `cline/<task-id>-<short-name>` or
   `claude/<task-id>-<short-name>`. Never push to `main`. Never force-push.
4. **Production is read-only for agents.** Production SQL is run by the
   Founder in the Neon editor. Paystack stays in test mode. Secrets live in
   gitignored `.env*.local` files and are never printed or sent anywhere.
5. **Money and outbound messages need a human.** Refunds, payouts, live
   payments, and any message to people we have not met.
6. **Every claim has evidence.** Quote the file and line, the command and its
   output, or the test name. If a tool failed, say so; do not guess.
7. **Update this file in the same change.** Status, branch, evidence.

## Board

Status: `idea` → `approved` → `in progress` → `in review` → `done`
(or `blocked: <who>`)

| ID | Task | Owner | Status | Test (acceptance) |
|----|------|-------|--------|-------------------|
| T-001 | Approval gate: nothing goes live without an admin (partner, team, and any edit); an edit changes only what it sends | Claude Code | **done, deployed 2026-10-18** (64/64 e2e, 32/32 unit; full regression green after fixes) | `listing-policy-unit`, `listing-approval-e2e` |
| T-002 | Team portal and team profile; role-correct names (menu link, page titles) | Claude Code | **deployed 2026-10-18** (team profile page, "Team Desk" / "Partner Dashboard" labels); a browser check of the menu label is still to add | `listing-approval-e2e` section 10, `portal-ui` (to write) |
| T-003 | Finish Discover v2 (own rules engine, per-kind questions and budgets) | Claude Code | **done, deployed 2026-10-18** (88 unit, 42 API, 106 browser checks; a real crash found and fixed: choosing a second category) | `discover-unit`, `discover-e2e`, `discover-ui` |
| T-004 | Services page without the word "Private"; menu and overlays hold the page still | Claude Code | **done, deployed 2026-10-18** (59 browser checks). Note: the main menu has no Private Services link; that name remains only in the browser tab title, the catalogue picker and the home page | `polish-ui` |
| T-005 | Buy the domain and move the site to it | Founder + Claude Code | blocked: Founder buys | checklist in `docs/DOMAIN.md` |
| T-006 | "Lux" assistant: a real chat (greeting from the visitor's clock, tappable questions, cards, live availability, a person on request) | Claude Code | **chat built 2026-10-23** on our own rules (lux-chat-unit 65, lux-chat-e2e 64, lux-chat-ui 72); model wording (Groq/Gemini) needs the Founder's keys; conversation storage (D6) later | `docs/LUX-CHAT.md` |
| T-007 | Re-categorise the live lease listing "Brand new three bedroom" (stored as for-sale) | Founder (admin page) | ready | n/a (data) |
| T-008 | Remove test accounts and the test enquiry from production | Founder (SQL) | ready | n/a (data) |
| T-009 | Lawyer review of the partner agreements (incl. Schedule H) | Founder | blocked: Founder | n/a |
| T-010 | Switch Paystack to live keys; register the business for transfers | Founder | blocked: Founder | live keys are never used by the suites |
| T-011 | SEO foundations: canonical, `metadataBase`, social image, JSON-LD, local keywords, manifest, Search Console and Bing | Claude Code | **foundations deployed 2026-10-19** (76 unit + 246 page checks). Still open: Search Console and Bing codes (Founder), domain, Google Business Profile, social profiles, real photos with alt text | `seo-unit`, `seo-e2e` |
| T-012 | One price formatter: full figures, light ₦, unit line, "price on request" for trophy items | Claude Code | plan written (`docs/LAUNCH-PLAN.md`); confirm with 5 real clients | `pricing-unit`, browser check |
| T-013 | Security pass A: dependency fixes (1 critical, 10 high found), step-up 2FA for sensitive actions, Founder alerts, CSP report-only, security.txt, monitoring | Claude Code | **13a done and deployed 2026-10-19: Next.js 16.2.9 to 16.4.2, production audit 0 vulnerabilities.** Open: step-up 2FA for sensitive actions, Founder alerts, CSP report-only, security.txt, monitoring | `security-e2e` (T-015) |
| T-014 | UI refinement ("vibe-coded"): quiet-luxury look on every page (ivory ground, ink text, one brass accent, Newsreader + Hanken Grotesk, square corners, no glow) | Claude Code + Founder review | **built 2026-10-22, awaiting deploy**: design-ui 682/682, site-audit-ui 533/533, all older UI suites green after updating look-ui and polish-ui to the new standard. Remaining: finish admin and booking-flow polish, Founder review on phone | before/after on phone and desktop; design-ui, site-audit-ui |
| T-015 | `security-e2e`: every private route refused to signed-out, customers, partners and wrong-area team; cron and webhook; private files; sign-up cannot grant a role; headers; reflection; sign-in rate limit and enumeration | Claude Code | **done 2026-10-23, 31/31, no hole found** (step-up 2FA, CSP, security.txt, monitoring still open under T-013) | security-e2e |
| T-016 | Supply: 10 live listings in each of three launch categories; concierge-assisted listing | Founder + Claude Code | idea | count on the live site |
| T-017 | Fix the live data: typo "Masionette" in a live listing slug and title, lease stored as sale (T-007) | Founder (admin page) | ready | n/a (data) |
| T-019 | Human check (Turnstile) broken on live: site key saved without the NEXT_PUBLIC_ prefix, widget never showed while the secret blocked guests | Claude Code | **fixed and deployed 2026-10-20** (key served at runtime by /api/turnstile-config; 18/18 turnstile-e2e) | turnstile-e2e |
| T-020 | Team members keep their own name, phone and payment method; the administrator can correct a member's details; in-page confirmation instead of browser pop-ups (the dead "cancel invitation" button); only the administrator deletes enquiries | Claude Code | **done 2026-10-23** (team-profile-unit 39, team-profile-e2e 54, team-manage-ui 70) | those three |
| T-021 | Team programme: how a member earns, why they stay, daily table, points, emails, admin daily report | Claude Code + Founder | **plan approved 2026-10-24: no tokens (D7), rates (D8), scoreboard (D10).** Waiting on the accountant (D11) before any payout; Phase 3 (daily table, points, emails, admin report) is next, tests first | `docs/TEAM-PROGRAM.md`, `docs/TEAM-FUNDING.md`, `docs/ACCOUNTANT-QUESTIONS.md` |
| T-018 | Cline: run `qa/run.sh --all` on its own clone and report counts; first fix its broken diff | Cline | **blocked: its diff has a syntax error (`'admin;`); repair on a branch** | its report matches `qa/out/` |
| T-022 | Neon free allowance used up (uptime check kept the database awake): light health check, backup and restore tools, standby plan | Claude Code + Founder | **fix live 2026-10-24** (health-e2e 10, db-backup-e2e 21). Founder: take the first backup, then weekly | `docs/NEON-RUNWAY.md` |
| T-023 | Customers can change their budget while looking: Lux chat (quick amounts, cheaper, a bit more, any budget, typed amount), catalogue and category pages (From/To boxes, quick amounts, in the address) | Claude Code | **built 2026-10-24, in test** (budget-unit 32, lux-chat-unit 87) | budget-unit, lux-chat-e2e, lux-chat-ui, budget-ui |
| T-024 | Link previews: a real photo for the home page, every collection, and each listing shared on its own (that product's first photo, 1200x630 JPEG under 300 KB); a simple, clear icon set (tab, Apple, Android) | Claude Code | **built 2026-10-25, in test** (share-preview-unit 25; share-preview-e2e and seo-e2e to run) | share-preview-unit, share-preview-e2e, seo-e2e |
| T-025 | Clean lint, 0 vulnerabilities, design leftovers: lint errors in the budget work (T-023) fixed (catalog reads the budget from the address without an effect; budget boxes follow the applied budget during render); Next.js 16.4.2 to 16.5.1 and npm audit 11 to 0 (critical cross-spawn; zod and effect patched by override, not downgraded); black rings around the home page How-it-works steps (old dark-theme shadow) now ivory; every email (notifications and sign-in emails) in the site's ivory, ink and brass instead of the old dark green and gold; `.env.example` lists every setting the code reads | Claude Code | **done 2026-12-07** (eslint and tsc clean; 13 unit suites 603/603; budget-ui 85, design-ui 258, look-ui 36, polish-ui 59, site-audit-ui 533, health-e2e 10, security-e2e 31, seo-e2e 246, share-preview-e2e 122, team-e2e 54, team-profile-e2e 54, lux-chat-e2e 84, lux-chat-ui 112, discover-e2e 42, discover-ui 106, all passing). Payment suites not run (no Paystack test keys on this machine) | those suites |
| T-027 | Abuse limits and sign-in: the site's own limits are one atomic statement and are no longer cleared early by the auth library's tidy-up (for `lux:` rows `lastRequest` now holds when the window ends); one trusted rule for the visitor address; Better Auth 1.7.7 to 1.7.30 (no schema change); new suites auth-e2e and ratelimit-e2e | Claude Code | **built 2026-12-08, Founder approved going live 2026-12-08** | payment suites not run: no Paystack test key on the build PC |
| T-028 | Design audit polish, look unchanged: readable Partners paragraph, focus outline on dark ground, visible form edges, tablets get the menu button and a one-line footer, a pause control on the moving strip, listing photos show if scripts fail; new suite a11y-polish-ui | Claude Code | **built 2026-12-08, Founder approved going live 2026-12-08** | listing data to check: Banana Island land price |
| T-029 | Rebrand Lux Catalog to ALLIO ("All in one. Privately yours."): name, tagline and booking-reference rule in one file (`src/lib/brand.ts`); new bookings `ALO-`, payment notices for `ALO-` and old `LUX-` both confirmed; titles, structured data (alternateName Lux Catalog), manifest, sign-in and two-step label, emails, newsletters, chat, terms; partner agreements to version 2.0 ("formerly Lux Catalog"); keyhole-A icons and logos from `qa/fixtures/allio`; old address redirects 308 to the same path, payment webhook exempt; internal keys (`lux-cart`, `lux:`) unchanged | Claude Code | **built 2026-12-11, in preview, not live** (brand-unit 65, rebrand-e2e 43, rebrand-ui 26, install-app-e2e 35, install-app-ui 13, plus the older suites all pass; Paystack-key suites not run) | brand-unit, rebrand-e2e, rebrand-ui, then every suite. Needs: domain bought, CAC name for the agreements |
| T-031 | Trust phase 0: only claim what was checked (src/lib/trust.ts), police certificate optional at launch and switchable, partners cannot open guest ID documents, Schedule H 2.1 | Claude | Live since 2026-12-24 (PR #14). Built on claude/T-031-trust-phase0 | trust-unit, trust-e2e |
| T-032 | Trust phase 1: a record per professional with their own documents, review queue (verify, ask for more, reject, suspend, reinstate, with reason), lapse and reminder job, "What we checked" badge that lists only recorded checks. Needs prisma/sql/2026-12-21-professionals.sql (run in Neon) | Claude | Live since 2026-12-24 (PR #14). Built on claude/T-032-professionals-phase1 | professionals-unit, professionals-e2e, professionals-ui |
| T-033 | Trust phase 2: name who is coming to a booking (partner names a verified person, eligibility and double-booking refused, customer sees name, role and checks, replacements need the customer, recipient and on-site contact kept apart) | Claude | Live since 2026-12-24 (PR #14). Built on claude/T-033-named-assignment (builds on T-032, PR #10): rules, BookingAssignment table, partner and customer routes, screens; unit 58, e2e 65, browser 62 pass. SQL file run in Neon |
| T-035 | Trust phase 3: Arrival Pass (six digit code worked out from a server secret and never stored, shown only to the booker inside the window, five wrong tries lock it and alert ALLIO, void on replacement or cancellation, mismatch button, support reissue and phone confirm with a reason, ALLIO arrivals page for late, locked and overdue) | Claude | Live since 2026-12-24 (PR #14). Built on claude/T-035-arrival-pass (builds on T-033, PR #11); local tests pass; SQL file run in Neon; optional env ARRIVAL_CODE_SECRET (falls back to BETTER_AUTH_SECRET; changing it changes every live code). Launch checklist: a safety rota (named owner + backup for urgent alerts, stated hours) is STILL NEEDED: the alerts are live now |
| T-034 | Locked out at sign-in or password reset: the human check could be skipped or fail silently, so people were told their password was wrong or "something went wrong". Button now waits for the check, explains a check that cannot load, and server faults are no longer called a wrong password | Claude | Live since 2026-12-24 (PR #14). On claude/T-034-auth-lockout from main (independent of the trust phases); unit 42, browser 53 pass |
| T-037 | Slow connections: the sign-in check no longer says it "could not load" while it is still working (calm line after 12 seconds, retries by itself, a working "Try again" only when it has really failed), and one dropped request no longer makes a whole month look unavailable in the service calendar | Claude | Live since 2026-12-25 (PR #15). Tests written first | slow-network-unit, slow-network-ui, auth-errors-unit, auth-captcha-ui |
| T-038 | Trust phase 4: booking messages (one thread per paid Private Services booking for the booker and the partner, system lines, one-off location pin, report to ALLIO, emails without the message or an address, staff read only with a logged reason, deleted after 12 months unless a concern is open). No attachments until malware scanning is chosen. `BOOKING_MESSAGES=off` hides it | Claude | On claude/T-038-booking-messages from main. Not merged or deployed. Run prisma/sql/2026-12-25-booking-messages.sql in Neon BEFORE merging | messages-unit, messages-e2e, messages-ui |

## Task template

```
### T-0xx  Title
Goal (one sentence, in the customer's or admin's words):
Why it matters:
How to reproduce today:
Acceptance test (suite and the checks that must pass):
Out of scope:
Owner / branch / PR:
Evidence (files, lines, command output):
Decisions needed (link to docs/DECISIONS.md):
```

## Lanes

**Claude Code:** designs, new features, anything touching auth, payments,
bookings or the database schema, migrations (additive and re-runnable SQL in
`prisma/sql/`), the concierge.

**Cline:** read-only audits and reports; reproducing bugs; small fixes where a
failing test already exists; docs; running the suites and reporting results.
Cline does not edit `prisma/schema.prisma`, `src/lib/auth.ts`,
`src/lib/admin-auth.ts`, payment or webhook code, or anything in `prisma/sql/`
without a task that names it and the Founder's approval.

## Definition of done

- The acceptance test passes, one suite at a time (`bash qa/run.sh <suite>`).
- The neighbouring suites still pass (`docs/QA.md` lists which).
- `npx tsc --noEmit` and `npx eslint src` are clean.
- Phone (390px) and desktop checked in a browser for anything visible.
- This file and `docs/DECISIONS.md` updated, with a summary for the Founder in
  plain words (what changed for a customer, partner or admin).

---

## Task notes

### T-001  Listing approval (verified 2026-10-17)

**Reproduced from the code, not from a report:**

- `src/app/api/admin/listings/route.ts` lines 15 and 97: `isVendor` is true only
  for partners, so a **team member with the Listings area** gets
  `published: true` on create, can also set `featured`, hire terms and `status`,
  and goes live with no admin review.
- `src/app/api/admin/listings/[id]/route.ts` lines 69-77: for anyone who is not
  a partner the request can publish or unpublish, and
  `src/app/admin/listings/page.tsx` passes `canPublish={!isVendor}`, so team
  members see the Publish button.
- **It is by design today:** `src/lib/access.ts` describes Listings as "Add,
  edit and publish any listing", and the schema comment only promises approval
  for **partners**. So this is a policy decision (D1), not an accident.
- **A second bug the report missed (real data loss):** the PATCH handler writes
  `featured: !!featured` and the hire fields whenever the caller is not a
  partner. The Publish button sends only `{ published: true }`, so **publishing
  a listing silently un-features it and wipes its hire terms**. The same
  happens on any title-only edit by an admin. (D4.)

**Cline's proposed diff, reviewed:** changing create to
`published: staff.role === 'admin'` is right under D1. The PATCH change is not
enough and has side effects: it would take a live listing offline on every team
edit, silently ignore feature and hire changes, leave the Publish button on
screen doing nothing, and not fix the data-loss bug. The test says what we want.

### T-002  Portal wording (verified 2026-10-17)

- Not a security fault: `src/lib/admin-auth.ts` reads role and permissions from
  the database on every request, and the team access sweep (`team-e2e`, 54
  checks) shows a team member cannot open pages or APIs outside their areas.
- Cline's "2FA turns the denial into a wrong redirect" is **incorrect**:
  `requirePage` sends a staff member without 2FA to `/account?setup=2fa`
  before it checks areas.
- Cline's "the client session role is trusted" is **incorrect**: the session
  has no cookie cache (`src/lib/auth.ts`), and the menu only decides whether to
  show a link; the server re-checks.
- What is real: `src/components/UserMenu.tsx` line 74 labels the staff link
  **"Admin Panel" for team members and partners too**, and
  `src/app/admin/page.tsx` sets the browser title to "Admin" for everyone. That
  is what a team member reads as "I am in the admin portal". The fix is wording
  (D5).
- **Founder: please tell us exactly what you saw** (which page, what text) so we
  fix what you actually met, not only what the code suggests.
