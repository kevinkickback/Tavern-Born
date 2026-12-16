<div align="center">

<img src="docs/assets/logo_name.png" alt="Tavern Born Logo" width="500"/>

**A desktop character creator and PDF exporter for Dungeons & Dragons**

[![Latest](https://img.shields.io/badge/Latest-v1.1.0-brightgreen)](https://github.com/kevinkickback/Tavern-Born/releases/latest)
[![Electron](https://img.shields.io/badge/Electron-45.3.2-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
![Platforms: Windows, Linux, macOS](https://img.shields.io/badge/Platforms-Windows%20%7C%20Linux%20%7C%20macOS-8757BC)
[![License](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
[![5etools](https://img.shields.io/badge/Data-5etools-orange)](https://wiki.tercept.net/en/home)

</div>

## ✨ Features

- **Offline first.** Create characters, browse bundled rules, and export PDFs without an internet connection.
- **5e (2014) & 5.5e (2024) rulesets.** Choose an edition and sourcebooks for each character.
- **Quick & guided leveling.** Advance or multiclass directly and finish pending choices later, or follow the step-by-step wizard.
- **Spells and equipment.** Set up spellbooks, prepared spells, and gear.
- **Character library.** Find, favorite, duplicate, and back up characters.
- **Modern UI.** Choose light or dark mode, an accent color, and an interface scale.
- **PDF templates.** Choose from multiple layouts when exporting a character sheet.

## 📸 Screenshots

<details>
<summary>🏠 Home</summary>

![Home](docs/assets/home.png)
*Browse and manage your characters*

</details>

<details>
<summary>🧭 Overview</summary>

![Overview](docs/assets/overview.png)
*See character stats, pending choices, and key details at a glance*

</details>

<details>
<summary>🎲 Ability Scores</summary>

![Ability Scores](docs/assets/ability_scores.png)
*Set ability scores using Point Buy, Standard Array, Rolling, or Manual Entry*

</details>

<details>
<summary>📖 Spell Selection</summary>

![Spell Selection](docs/assets/spell_select.png)
*Browse and select spells with full descriptions and filters*

</details>

<details>
<summary>✨ Spell List</summary>

![Spell List](docs/assets/spell_list.png)
*Manage prepared spells, cantrips, and view spellcasting details*

</details>

<details>
<summary>⚔️ Equipment</summary>

![Equipment](docs/assets/equipment.png)
*Track inventory, weight, attunement slots, armor class, and currency*

</details>

<details>
<summary>⬆️ Level Up & Multiclassing</summary>

![Level Up](docs/assets/level_up.png)
*Level up, multiclass, and select ASIs or feats*

</details>

## 🚀 Getting Started

### Option 1: Download a Release (Recommended)

Download the latest installer or portable build for your platform from the
[Releases](../../releases) page.

### Option 2: Build from Source

Install Node.js 24 or newer, npm, Rust, and the system dependencies for your operating system.
[Node.js](https://nodejs.org/) · [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
git clone https://github.com/kevinkickback/Tavern-Born.git
cd Tavern-Born
npm ci
npm run dev:tauri
```

## 📊 Game Data

> **⚠️ Important:** Tavern Born only includes content from the 2014/2024 D&D 5e System Reference Documents (SRDs), which offer a limited selection of rules and character options.

For options beyond the SRD, you must provide your own compatible 5etools JSON files from a local folder or remote URL (HTTPS only).
Unsure where to begin? The [5etools community wiki](https://wiki.tercept.net/en/5eTools/InstallGuide#step-1-downloading-the-site) might know a thing or two about finding compatible files.

## 📄 License

This project is licensed under the GNU General Public License v3.0 - see the [LICENSE](LICENSE) file for details.
