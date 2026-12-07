<div align="center">

<img src="docs/assets/logo_name.png" alt="Tavern Born Logo" width="500"/>

**A desktop character creator and PDF exporter for Dungeons & Dragons**

[![Latest](https://img.shields.io/badge/Latest-v1.0.0-brightgreen)](https://github.com/kevinkickback/Tavern-Born/releases/latest)
[![Electron](https://img.shields.io/badge/Electron-45.3.2-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
![Platforms: Windows, Linux, macOS](https://img.shields.io/badge/Platforms-Windows%20%7C%20Linux%20%7C%20macOS-8757BC)
[![License](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
[![5etools](https://img.shields.io/badge/Data-5etools-orange)](https://wiki.tercept.net/en/home)

</div>

## ✨ Features

Create and edit characters, browse the bundled rules, and export PDFs offline.

### Build and advance a character

- **Choose rules per character.** Build for 5e (2014) or 5.5e (2024) with included SRD material and optional 5etools-compatible data you supply. Revised characters can use Origin feats and Weapon Mastery where their choices grant them.
- **Create a character step by step.** Pick a race or species, class, and background, then set ability scores with point buy, standard array, or manual entry for rolled or custom scores.
- **Plan the next level.** Preview class gains before leveling up or multiclassing. Choose subclasses, feats, and ability score improvements when they become available. Use fixed hit point gains, roll, or enter a result.
- **Review the build.** Overview puts key stats and pending choices in one place. The Build page brings your selections and saved change history together.

### Set up spells and equipment

- **Spellcasting.** Browse class spell lists, build a Wizard spellbook, choose prepared spells, and review spell slots for multiclass characters.
- **Equipment.** Pick starting gear, equip weapons and armor, and review carrying weight, attunement, and currency.

### Organize and export your characters

- **Modern desktop interface.** Choose light or dark mode, customize the accent color, and adjust the interface scale.
- **Character library.** Find, favorite, or duplicate characters. Import and export individual characters or back up the whole library.
- **Rules and PDF sheets.** Look up rules in the Compendium, personalize your character's portrait and details, and preview and export a PDF. Choose from several layouts, including D&D Beyond, with extra pages where the template supports them.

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

**Prerequisites:** [Node.js](https://nodejs.org/) 24 or newer and npm.

```bash
git clone https://github.com/kevinkickback/Tavern-Born.git
cd Tavern-Born
npm ci
npm run dev
```

## 📊 Game Data

> **⚠️ Important:** Tavern Born only includes content from the 2014/2024 D&D 5e System Reference Documents (SRDs), which offer a limited selection of rules and character options.

For options beyond the SRD, you must provide your own compatible 5etools JSON files from a local folder or remote URL (HTTPS only).
Unsure where to begin? The [5etools community wiki](https://wiki.tercept.net/en/5eTools/InstallGuide#step-1-downloading-the-site) might know a thing or two about finding compatible files.

## 📄 License

This project is licensed under the GNU General Public License v3.0 - see the [LICENSE](LICENSE) file for details.
