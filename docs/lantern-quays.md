# Lantern Quays

Two to four players race to own four beaches or develop a whole side of a harbour. Each turn pairs a roll with one decision. You can play on one device or invite friends to a private room. See the [Vietnamese design notes](research/co-ty-phu.vi.md) for the choices behind the rules and [ADR 0012](adr/0012-private-market-replay.md) for the online design.

## How to win

| Goal | What counts |
| --- | --- |
| **Four beaches** | Own Ha Long, Pearl Bay, Nice and Rio at the same time. |
| **Whole side** | Own the beach on one side and at least a level 1 house on every city on that side. Hotels count. Bare land does not. |

The first player to complete either goal wins immediately. The two progress bars show the current player's beaches and closest side. In landscape they are hidden during a close-up. Open the coin button to compare everyone's progress, cash and wealth. Owning an entire colour doubles that group's rent. Collecting three colours no longer ends the game.

| Beach | Cities that need houses |
| --- | --- |
| Ha Long | Hue, Hoi An, Da Lat, Ha Noi, Sa Pa |
| Pearl Bay | Bali, Manila, Kobe, Tokyo |
| Nice | Lyon, Paris, Pisa, Rome, Milan |
| Rio | Lima, Cusco, Miami, Boston |

For example, a player with Pearl Bay, houses in Bali, Manila and Kobe, and bare land in Tokyo is one build away from winning. They can return to Tokyo, fly there, or send the festival crew.

## Start a game

- On **one device**, select 1–4 people and enough bots for 2–4 seats. Choose **Play here**. A star marks the player whose turn you are watching.
- In a **private room**, choose **Create room** and share the link or eight-character code. Friends can follow the link or choose **Enter code**. The host can adjust bots and start with at least two occupied seats. An eligible room starts automatically after three minutes. A new human taking a seat restarts the countdown. Reconnecting to a seat keeps the deadline.
- Click or tap, or use the arrow keys and Space. Open the guide at setup, while waiting in a room or before a roll. **More rules** explains special spaces. The guide and ledger pause local play. The room clock keeps running online.

The game switches between two views. A close-up follows the piece as it walks and stays on the square where it lands. The whole board appears before your own roll and whenever you pick a lot. During a close-up the map button in the corner shows the whole board. Press it again to return. The camera flies between the two in 0.7 seconds, or cuts when motion is reduced.

Tap a property before rolling to see its full name and code. A vacant lot shows the price and prospective rent for the active player. An occupied lot shows the owner, building and current rent. Tap again to restore the goals. For a flight, festival or crew, tap an eligible lot or use the arrows to preview a choice. Confirm with the action button.

Everyone starts at Start with 2,000,000 in game cash. The board has 32 spaces, including 18 cities in eight colour groups and four beaches. Amounts ending in K are thousands. Choose **Roll dice**, move by the sum, and settle the destination. Each occupied seat takes one turn per round. The opening seat rotates each round. In a two-player game one player can end a round and open the next one.

## Buying and building

City land costs 120,000 in the first colour, rising by 30,000 per colour to 330,000. Each button shows the cost of the transaction and the rent after it. For a city with a base price of 150,000 the schedule is as follows.

| Property | Total invested | Rent before bonuses | How to reach it |
| --- | ---: | ---: | --- |
| Land | 150,000 | 50,000 | Buy an empty lot |
| House 1 | 300,000 | 150,000 | Buy with a house or upgrade |
| House 2 | 450,000 | 250,000 | Available even on the first lap |
| House 3 | 600,000 | 400,000 | Walk past Start at least once |
| Hotel | 900,000 | 650,000 | Upgrade an existing house 3 |

Pay only the difference when upgrading. You may skip levels up to the highest available house you can afford. Keep or sell a lot when you return to it. Only a hotel is protected from takeovers.

- A beach costs 200,000. It cannot host houses, hotels or festivals. Each beach rents for 50,000 with one beach, 100,000 with two and 200,000 with three.
- On a rival's property, pay rent or take over the property at its current level. The owner gets the rent plus twice the total investment for a city or three times the purchase price for a beach. Purchases and upgrades require cash in hand.
- Selling clears the property and returns 75% of its investment. To cover an unavoidable payment the game sells the fewest properties possible. It sells the cheapest property that covers the shortfall. If none can cover it, it sells the most valuable one and repeats. Ties follow board order. The transaction names up to three sold properties and counts any others. Only the amount paid changes hands. A player with zero cash stays in the game.

## Other spaces

| Space | Effect |
| --- | --- |
| Start | Crossing or reaching Start on foot pays 500,000 and unlocks house 3. Landing on Start pays an additional 100,000. |
| Castaway isle | Doubles let you leave on either of the next two rolls. After two misses any roll works. You can also pay 150,000 for the ferry before your next roll. Doubles never give an extra turn. |
| Festival | Take 100,000, host the festival in one of your cities, or send a building crew. Hosting doubles rent. Hosting there again takes it to triple. Moving the festival starts at double. The bonus stays on the square through sales and takeovers. |
| Building crew | At the festival, pay to upgrade one of your cities by one level if you own that side's beach. The same building and affordability rules apply. The crew can build the last house needed for a win. |
| Airport | Stay or book a flight for 50,000. |
| Fortune | Take the event on the button or book a flight instead. The six equally likely events pay 150,000, 250,000, 300,000 or 100,000 plus 30,000 per holding, or charge 80,000 or 150,000. Choosing a flight instead can save cash now, but a rival may collect rent on arrival. |
| Tax | Pay 10% of the cost of your properties rounded down to 10,000, with a minimum of 50,000. |

Use the arrows to preview a destination and the middle button to confirm. Flights can target a city or beach, including a rival's property that can be taken over. The next roll sends you directly there. Flying never pays a salary or unlocks house 3. Ownership at arrival determines the bill, even if the property changed hands after booking.

## Time, results and points

**One device** has no round or time limit. Once 20 minutes of play have passed and round one is complete, the next roll pauses for a choice. **Keep playing** is the default. Choose **End by wealth** to finish. After continuing you can reopen the choice with **Review settlement** in the ledger before a roll. A roll takes 2.35 seconds including the dice, and the transaction stays visible for 1.15 seconds. The local bot shows its intended decision for 0.85 seconds.

**Private rooms** allow 20 seconds to roll and another 20 to decide. A bot steps in on timeout. After two missed actions a connected player has eight seconds per action to take back control. A dropped connection allows up to eight seconds to reconnect within the original deadline. A returning player can resume from the same device while the seat is held. A late arrival waits for the next game.

At 20 minutes the server starts no more rolls. A bot resolves any outstanding decision. If nobody completes a goal, the room ranks by wealth. The same rule applies at the online replay bound of 720 actions.

Wealth is cash plus the full investment in properties still owned. Tied leaders share first place. The first local seat earns 40 arcade score per purchase, build or takeover and 20 for receiving rent or a takeover payment. Those awards stop at 1,200. First place adds 120, including on a tie. A multi-level build counts once. Choose **See arcade score** to finish the run. [Score limits](backend.md) apply. Private rooms award no arcade points and use no stakes or arcade coins.

When the arcade records points online, a run ticket expires two hours after issue, including pauses. A longer game on one device can still finish and show its winner, but the server will decline that score.

The [room protocol](online-tables.md#lantern-quays-private-rooms) covers deployment and recovery. The client and Worker need matching rules. A stored game from a different rules version ends with `rules_error` before replay. A new game can then start normally.

## Check it locally

Run `scripts/check.sh` for the full suite. The main commands for focused checks are below. Browser checks read the release build in `dist/`.

```sh
cargo test -p quays
cargo run --release -p core-wasm --example quays_balance
cargo test -p retro-wasm-arcade lantern_quays
cargo test -p proto --test quays_view
scripts/build-rules-wasm.sh
(cd server && npm test -- test/quays)
trunk build --release
node tools/harness/check.js --games lantern_quays
node tools/harness/online.js --quays-only
```
