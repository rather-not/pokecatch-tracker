# pokecatch-tracker

Read-only Chrome/Chromium (Manifest V3) extension for [Poke'Catch](https://pokecatch-online.app/). It reads the local save (`localStorage["gachamon-save-v1"]`) from the isolated content-script context to track Pokedex completion, roamers, timers, mega stones, boss teams, and battle statistics.

It does not modify `localStorage`, inject into the page's main JavaScript context, or send data to any external server.

## Features

- **Roam**: Active roaming legendaries, chapter locations, and move timers.
- **Catch**: Missing Pokemon currently catchable, weather/time-of-day and Friend Safari forecasts, evolutions ready, and prerequisite unlock tracking (Spiritomb souls, Axew fangs, Zygarde cells, Rotom forms).
- **Megas**: Normal and shiny Mega Stone checklist, drop locations, attempt counts, and hourly Mega Chapter Raid forecasts.
- **Boss**: Team optimizer for Legendary Mega Raids, Mega Chapter Raids, Roamers, and Legendary Zones (Normal and Elite Tiers I-V). Supports Balanced, Tanky, and Max DPS scoring, level-100 and Underground rank projections, a manual team tester, and local battle telemetry (up to 100 recorded fights per boss).
- **Rank**: Rank-up to level 100 candy planner. Uses the game's XP curve (`1.5^rank`) and bag inventory to check whether owned candies are enough after a rank-up reset to level 5, or computes the minimum-cost purchase across Battle Tower BP (Rare Candies above the crossover level), Event Shards, and Pokemart Exp Candies, along with feeding order.
- **Events**: Live status and timers for Underground expeditions, daily raids, World Boss, Candy Factory, Battle Tower, Pokebloc, Daycare, Berry Buffs, Daily Spots, and desktop notification toggles.
- **Goals**: Alternate forms (Unown, Rotom, Deerling/Sawsbuck, Vivillon, Castform, Flabebe line, Pumpkaboo line, Furfrou), Arceus plates, legendary capture attempt counts, and ready NPC trades.

## Installation

1. Clone or download this repository.
2. Open `chrome://extensions` in Chrome or any Chromium-based browser.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the root folder of this repository (the folder containing `manifest.json`).
5. Open or reload `https://pokecatch-online.app/`.

## Usage

- Click the extension icon in the toolbar to open the popup while `pokecatch-online.app` is open in a tab.
- Use the side panel or pop-out button in the header to keep the tracker visible while playing (refreshes every 5 seconds).
- To configure desktop alerts, open **Events -> Desktop Notifications** and toggle individual event types. Clicking a notification focuses the game tab.
- Battle telemetry records automatically while a boss fight runs on the game tab. Data is stored locally in `chrome.storage.local` and can be exported to JSON or cleared per boss from the **Boss** tab.

## Permissions

- `tabs`: Locate and focus the `pokecatch-online.app` tab.
- `scripting`: Attach the read-only content script to an already-open game tab after install or reload.
- `storage`: Persist battle telemetry logs and notification preferences locally.
- `alarms`: Run a 1-minute background check for badge counts and live Mega Chapter Raids.
- `sidePanel`: Open the tracker in the browser side panel.
- `notifications`: Show desktop notifications for enabled game events.

## License

MIT. See [LICENSE](LICENSE).
