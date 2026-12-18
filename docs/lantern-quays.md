# Lantern Quays

Roll two dice, buy city lots and build houses or hotels. Take over rivals' lots, host the festival and fly between quays. A whole side of the board or three colour groups wins at once. Otherwise, the player with the most wealth after 12 rounds wins. Two to four people can share a device or join a private room. See the [Vietnamese research notes](research/co-ty-phu.vi.md) for the design references and [ADR 0012](adr/0012-private-market-replay.md) for the online design.

## Start a game

- **One device.** Select 1–4 people and enough bots for 2–4 seats in total. Choose **Play here**. Pass the device to the player marked with a star after their turn. A single person can play against 1–3 bots.
- **Several devices.** Choose **Create room** and share the link or eight-character code. Friends can follow the link or select **Enter code**. The host can add or remove bots and start with at least two occupied seats. An eligible room starts automatically after three minutes. Rooms are private.
- **Controls.** Click or tap, or use the arrow keys and Space. The coin button shows everyone's cash, number of lots and wealth. The question mark opens the rules. The local clock pauses when reading either sheet. The online clock keeps running.

## One turn

Everyone starts together with 2,000,000 in game cash. Choose **Roll dice** and move the sum of both dice. Settle the destination before passing the device. Doubles give no extra roll. They matter only for leaving the castaway isle. Each occupied seat plays once per round. The opening player rotates each round, so the same person can end one round and start the next on a two-player board.

There are 22 cities in eight colour groups around a 32-space board. Each level costs the same on a given lot, starting at 120,000 in the first group and rising by 30,000 per group to 330,000 in the last.

| Destination | Choice | Rent on a lot with a 150,000 price per level |
| --- | --- | ---: |
| Unowned | Buy land, buy it with a house for twice the price, or pass | 50,000 on bare land |
| Your land | Add a house or sell the lot | 150,000 with a house |
| Your house | Upgrade to a hotel or sell the lot | 300,000 with a hotel |
| Your hotel | Keep it or sell it | 300,000 |
| Another player's land or house | Pay rent, or pay rent plus twice the lot's cost to take it over | Double the above when the owner holds the entire colour group |
| Another player's hotel | Pay rent. A hotel can never be taken over. | |

Land rents for a third of the level price. A house rents for the level price and a hotel for twice as much. You can only buy, build or take over with cash in hand. A takeover pays the rent and then twice the total invested to the owner. The lot keeps its level. You may sell even if you cannot afford an upgrade. A sale returns 75% of the total invested and clears the lot. If you cannot cover a compulsory payment, the game sells your cheapest holding first, breaking ties in board order. It repeats until you can pay or have no property left. The recipient gets only the amount paid. Play continues at zero cash without debt or elimination.

| Other spaces | Effect |
| --- | --- |
| Start | Collect 300,000 on passing or reaching Start, plus 100,000 on landing there. |
| Castaway isle | Landing strands you. Your next two rolls leave only on doubles. The third roll leaves on any total. You can take the ferry for 150,000 on the turn you land or on a turn you stay, and then the next roll moves you normally. |
| Festival | Collect 100,000, or host the festival on one of your lots. Its rent doubles. Hosting again on the same lot raises it to triple. Hosting elsewhere moves the festival, back to double. The festival stays on the square when the lot changes hands or is sold. |
| Airport | Stay, or pay 50,000 to book a flight to an unowned city or one of your lots. At your next turn you fly there instead of moving with the dice, even if a rival has bought the lot meanwhile. You collect the Start bonus if the flight passes Start. Then you settle the destination. |
| Tax (two spaces) | Pay a tenth of the cost of your properties, rounded down to 10,000, at least 50,000. |
| Fortune (four spaces) | One of six equally likely outcomes. Collect 150,000, 250,000, 300,000 or 100,000 plus 30,000 per lot, or pay 80,000 or 150,000. |

To choose a festival lot or a flight, use the arrows and then the middle button. The board highlights the selected square. The first suggestion is the bot's choice.

## Final ranking

A purchase or takeover ends the game at once when the buyer then owns every city on one side of the board, or three complete colour groups. That player wins alone. Otherwise, the game ranks the players after 12 rounds.

Wealth equals cash plus the full cost of the properties you still own. For example, buying a 150,000 lot with a house leaves 1,700,000 cash and 300,000 in property. Selling it returns 225,000 and reduces wealth by 75,000. All players tied at the top win. A local game also ranks the players if the 20-minute clock runs out.

The first local seat earns 40 arcade score per purchase, construction or takeover, 20 per positive rent payment or takeover received and 120 for first place, including a tie. Buying land with a house in one action awards 40. Select **See arcade score** to finish the run. The [server caps](backend.md) apply to this score. Game cash and property expire with the game. Online rooms are practice with no points, stakes or transfers of arcade coins.

## Online play and recovery

The server gives each connected player 12 seconds to roll, then another 12 to settle the destination. A bot acts on timeout. The shared service shortens the wait for offline players or those who miss two actions. The 20-minute service limit aborts a stalled room. The maximum 96 normal action windows fit within that limit. A returning player can resume on their original device while their seat is held. A guest entering during play waits for the next game. At results, choose **Play again** or have the host return to **Room settings**.

The server runs `crates/quays` in its rules WebAssembly module. It validates the choice against the authenticated seat, game number, action count and legal actions. The client reconstructs the same position from revealed rolls and accepted actions. The [room protocol](online-tables.md#lantern-quays-private-rooms) explains recovery. A release needs the matching Worker and client builds, and migration `0010_quays_awake.sql` (the columns the deal counts [awake time](online-tables.md#awake-time-the-games-daily-line) in). No new binding is required. A stored game records no rules version. If a deploy changes the rules while a game is in progress, that game aborts with `rules_error` when the table replays it, and the next game deals normally.

## Check it locally

Run `scripts/check.sh` for the full suite. The main commands for focused checks are below. Browser checks read the release build in `dist/`.

```sh
cargo test -p quays
cargo run --release -p core-wasm --example quays_balance
cargo test -p retro-wasm-arcade lantern_quays
cargo test -p proto --test quays_view
scripts/build-rules-wasm.sh
(cd server && npm test -- test/quays.test.ts)
trunk build --release
node tools/harness/check.js --games lantern_quays
node tools/harness/online.js --quays-only
```
