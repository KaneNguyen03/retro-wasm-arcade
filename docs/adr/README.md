# Architecture decision records

Short records of decisions that shape the code, so a later change can see why
a boundary is where it is. Copy [0000-template.md](0000-template.md) to the
next number. A decision visible in the code but never written down when it
was made says "inferred from the code" in its Source line.

A PR that changes one of these decisions adds a new record that supersedes
the old one, and updates [../architecture.md](../architecture.md),
`tools/architecture/check.js` and the `path_instructions` in
`.coderabbit.yaml` where they describe it.

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](0001-shared-no-std-rules-crate.md) | One no_std rules crate for client and server, compiled to wasm for the server | Accepted, amended 2026-12-08 and 2026-12-17 |
| [0002](0002-server-authoritative-tables-on-durable-objects.md) | Server-authoritative card tables on Durable Objects | Accepted |
| [0003](0003-everything-drawn-in-code.md) | No image assets: everything drawn in code | Accepted; amended by 0014 for Bomb Factory's pictures and by 0018 for the small games' covers and link previews |
| [0004](0004-cloudflare-free-plan-with-budgets.md) | Cloudflare free plan, with write budgets and daily caps | Accepted |
| [0005](0005-self-hosted-jenkins.md) | Self-hosted Jenkins that polls GitHub and deploys main; pull requests checked on GitHub Actions without secrets; a nightly fuzz there too | Accepted, amended 2026-12-05 and 2026-12-15 |
| [0006](0006-coins-are-free-never-bought-or-sold.md) | Coins are earned free, never bought, sold or transferred | Accepted |
| [0007](0007-rust-core-thin-typescript-shell.md) | A Rust core behind a thin TypeScript shell; shared values in `crates/proto`, generated for the server and the page | Accepted |
| [0008](0008-card-strings-fetched-as-json.md) | The card screens' strings are fetched at start as JSON, keyed by compiled `S` variants | Accepted |
| [0009](0009-online-hands-earn-weekly-points.md) | Online Tiến lên hands earn weekly points: decided in Rust, banked once per hand and account in D1, behind `TABLE_POINTS` | Accepted, amended 2026-12-14 |
| [0010](0010-modular-monolith-not-microservices.md) | One Worker and one D1 split into domain folders checked in CI, not microservices; one credit is never split across batches | Accepted; "one Worker" superseded by 0013 |
| [0011](0011-arena-lockstep-with-a-server-clock.md) | The bomb arena runs in lockstep: every client steps the same integer simulation; the server is the clock, stamps inputs and judges a disagreement by replaying the log; a server-run simulation is the fallback | Accepted, amended 2026-12-20, 2026-12-21 and 2026-12-22 |
| [0012](0012-private-market-replay.md) | Lantern Quays shares deterministic rules and replays public turns in private rooms | Retired with the game; [0016](0016-board-game-steps-and-chances.md) is the board game's record |
| [0013](0013-game-hub-platform-and-game-services.md) | A game hub: today's Worker is the platform and the only script with D1; a real-time game gets its own Worker with one Durable Object class and no D1, reached from the platform ([contract v1](../game-services.md)); one credit stays one batch in the platform | Accepted, amended 2026-12-20, 2026-12-21, 2026-12-22 and 2026-12-31 |
| [0014](0014-bomb-factory-pictures-as-files.md) | Bomb Factory's beach look: pictures as WebP files next to their manifest, decoded by the page, each with a code-drawn fallback | Accepted, amended 2027-01-01 |
| [0015](0015-property-game-as-its-own-page.md) | The property game in 3D, Phố Nghề, is a page of its own (`pages/pho_nghe/`) that draws its pictures in code; its lobby card takes Lantern Quays' place | Accepted; Lantern Quays since removed, the card has its own place |
| [0016](0016-board-game-steps-and-chances.md) | The property board game online: the server runs `crates/street`, a step is one number, chance is drawn only for an accepted step, and steps and chances are the public record; private rooms on the shared table, switched off | Accepted, amended 2026-12-31 |
| [0017](0017-board-game-charms-and-sealed-duel-picks.md) | Craft charms and duels in the property board game: the rules take both picks of a duel in one step that the table builds, so no pick is public before the other; charms are drawn with the roll, only in a game dealt with them | Accepted |
| [0018](0018-small-games-in-one-package.md) | Small games live in one package at `/choi/`: `pages/choi/client/games.js` is a second list of games; rules in plain JavaScript with fixed ticks, whole numbers and a seed; best scores on the device; no points, coins, accounts or server calls | Accepted, amended 2027-01-01 and 2027-01-02 |
| [0019](0019-two-person-board-games.md) | Board games two people play by turns (cờ caro first): rules in `crates/boards`, run on the card tables' Durable Object behind `TABLE_DUEL`, drawn in the hub's wasm; no points, coins or ranking | Accepted |
