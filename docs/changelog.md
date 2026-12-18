## Unreleased

<details>
<summary><strong>v1.2.0</strong></summary>

## Upgrading to v1.2.0

* If you use the Linux Electron AppImage, download `Tavern-Born_1.2.0_amd64.AppImage` from [Releases](https://github.com/kevinkickback/Tavern-Born/releases), make it executable, and open it to transfer your saves. Keep the old AppImage in place until your characters reopen in v1.2.0.
* Tavern Born now uses Tauri 2 on Windows, Apple Silicon Macs, and Linux. If you use v1.0.0 or v1.1.0, upgrade through v1.2.0 and reopen your characters before installing a later version. v1.2.0 is the last release that migrates Electron installations directly. It transfers your characters, portraits, online game-data settings, and preferences such as your theme, and keeps a backup of your original library.
* Windows Setup and Debian users can update in the app. Windows Setup keeps your existing install folder. Windows Portable users can extract the new ZIP and open Tavern Born using the same Windows account. On Apple Silicon Macs, quit Tavern Born and open Tavern Born Installer in the new DMG.
* If you use a local game-data folder, go to **Settings → Game Data → Add additional content → This Computer** and select the folder again. Tavern Born shows your previous folder path.
* After upgrading, per-user Windows Setup, Linux AppImage, and Debian can update in the app. Windows Portable and macOS use the release download. For Windows installations shared by all users, use the later release’s Setup.

## Changes

* Reworked the companion Actions & Traits editor. Actions, traits, bonus actions, and reactions now share a grouped, filterable list and a single editor with a live preview. The template menu warns before replacing a rule’s name and description, and Tag help opens by default when there’s room.
* Improved compact desktop layouts. Equipment gives the inventory more room with compact currency controls and a category dropdown. Portrait keeps the full character card in view, and image libraries keep thumbnails in separate rows. Characteristics places icons next to field labels, and page headers keep the character summary centered at a consistent height.
* Set the Tauri window’s minimum size to 1080 × 768 logical pixels. At that size, Home fits two cards per row, the full-width companion roster fits three, and compact headers show **Level** and **Save**.
* Restored a visible bounce when one-time hints first appear. Hints stay still when reduced motion is enabled.
* Removed the accent border from the startup overlay.
* Fixed the first-launch welcome so it opens without highlighting the **Add additional content** button.
* Simplified About by removing the Platform field and listing Tauri 2 under **Built With** in the Tauri app.
* The Windows app remembers its window size and position after closing.
* The first launch after migration loads available Additional Content so characters can open with their saved options.
* With a character open, Ctrl+P or Command+P opens the Character Sheet page. Use the page’s controls to generate or save the PDF.
* On packages with in-app updates, download progress, cancellation, and installation controls are in **Settings → General → App Updates**. Tavern Born saves your active character before restarting to install an update.
* On macOS, quitting from the Dock with unsaved changes still offers **Save**, **Discard**, or **Cancel**.
* Added an app description to the Linux Debian installer and software-center details to the Debian and AppImage packages.

</details>

<details>
<summary><strong>v1.1.0</strong></summary>

## ✨ Changes

* Added 4 new character portrait images and updated the 11 previous ones
* Added a Notification Center to the status bar and updated toast notifications
* Added a Companion Manager with full support for stats, traits, actions, and more
* Improved desktop accessibility in alignment with WCAG 2.2 standards, including keyboard navigation, screen reader support, and interface scaling

## 🐛 Fixes

* Fixed some tooltips rendering with no descriptions

</details>

<details>
<summary><strong>v1.0.0</strong></summary>

## ✨ Changes

* Renamed Builder to Editor, reorganized navigation, and introduced the following page updates:
    - Added a new Build Manager page for viewing and editing all available character choices, complete with a history timeline
    - Updated Race, Class, and Background pages with a dedicated options panel containing all choices associated with your selection
    - Redesigned the Spells page with clearer spell lists and additional filters
    - Moved quick level-up and multiclass controls to the Class page (guided level-up still accessible by the level up button on any editor page)
    - Added PDF portrait preview and editing directly to the Portrait page
    - Redesigned the ability score bonus selector to make it easier to compare and choose ability score bonuses
* Improved guided level-up with a better preview of what you gain and a cleaner review step
* Improved the Manual Actions form with clearer fields for timing, attacks, saves, and recovery
* Improved the Character Creator with clearer options and the ability to advance without completing all required selections
* Expanded support for replacing class spells and cantrips during level-up
* Expanded support for background-granted feats and their associated choices
* Added favorites feature to character cards and lists that pins them to the top
* Downloaded app updates can now be installed on the next launch or through Settings → General
* Improved loading performance when opening the Overview and Compendium pages
* Added a D&D Beyond character sheet template for PDF export

## 🐛 Fixes

* Fixed initiative bonuses from 2014 Alert and Jack of All Trades
* Fixed some feats failing to grant Expertise and some magic armor failing to grant its swimming speed
* Fixed Skilled's mixed skill and tool picks and missing spellcasting ability choices for feats
* Fixed missing Pact of the Blade weapon picks, Warlock invocation choices, and Dragonmark spells
* Fixed the missing Common language grant on some 2024 characters
* Fixed character sheet PDFs omitting some selected choices, granted spells, multiclass levels, and damage cantrips
* Fixed 2014 character sheet PDFs so they include custom organization names and descriptions

## ⚠️ Important

* Characters created before v1.0.0 are no longer supported and must be recreated. All characters created from v1.0.0 onward will be compatible with future versions of the app.

</details>

<details>
<summary><strong>v0.8.1</strong></summary>

## 🐛 Fixes (v0.8.1)

* Fixed an incorrect “Needs attention” warning on the Overview page for Warlocks with Pact of the Chain
* Fixed an issue where attack and resource previews on the Overview page displayed unnecessary information
* Fixed an issue where the Proficiencies weapon picker offered weapons already covered by a weapon category proficiency
* Fixed an issue with the feat eligibility checker that incorrectly flagged some feats with “Prerequisites need review”
* Improved Character Creator feedback when choices overlap between race, class, and background selections

## ✨ Changes (Introduced in v0.8.0)

* Review changed to Overview: See what your character already has and what they still need at a glance; quickly manage AC, HP, movement, and more
* Added a Level Log under Manage Hit Points, allowing you to review, reroll, or manually adjust HP gains from previous level-ups
* The Level Up wizard now guides you through character choices as you level up (skip this by using the level controls on the Overview page)
* The Character Creation wizard now guides you through required race, class, and background choices before moving to the next section
* Customize PDF can now combine spells from different sources into a single 5e spell page
* Removed Common as an option for additional language choices and standardized language capitalization in PDFs
* Added two new optional rules: ignore heavy weapon restriction & allow ability scores over 20
* Partial additional content is better supported and informs you on what was skipped
* Complete changelog history now available offline in the app
* Brand-new logo and icon

</details>

<details>
<summary><strong>v0.8.0</strong></summary>

## ✨ Changes

* Review changed to Overview: See what your character already has and what they still need at a glance; quickly manage AC, HP, movement, and more
* Added a Level Log under Manage Hit Points, allowing you to review, reroll, or manually adjust HP gains from previous level-ups
* The Level Up wizard now guides you through character choices as you level up (skip this by using the level controls on the Overview page)
* The Character Creation wizard now guides you through required race, class, and background choices before moving to the next section
* Customize PDF can now combine spells from different sources into a single 5e spell page
* Removed Common as an option for additional language choices and standardized language capitalization in PDFs
* Added two new optional rules: ignore heavy weapon restriction & allow ability scores over 20
* Partial additional content is better supported and informs you on what was skipped
* Complete changelog history now available offline in the app
* Brand-new logo and icon

</details>

<details>
<summary><strong>v0.7.0</strong></summary>

## ✨ Changes

* Significantly expanded level 1–20 progression for 5e and 5.5e, with support for more class features and character choices
* Expanded equipment support with magic weapon bonuses, new shield variants, and clearer rules
* Improved Skills management with clearer proficiency and Expertise sources
* Improved character sheet PDFs with more rules, resource details, and accurate companion stats
* Improved race, subrace, and feat benefits, including granted spells and ability bonuses
* Improved starting equipment selection with clearer packages, search, and multiple-item support
* Improved spell and tool pickers with better filters, clearer choices, and unavailable-option guidance
* Added color, greyscale, and image-free options for character sheet PDFs
* Added the ability to collapse the secondary sidebar for more workspace
* Added two new accent colors & refreshed the existing ones
* Added individual selection of optional class features, replacements, and expanded spell lists
* Added sourcebook searching and filtering to Rules → Additional Content
* Restored additional content automatically at startup when a rebuilt cache preserves saved characters’ rules, including older local and HTTPS caches without file hashes
* Added missing hazards, statuses, Disease category to the Compendium, with improved rule previews
* Reorganized Characters and Settings navigation using the secondary sidebar
* Redesigned character creation with clearer choices, better previews, and protection against accidental closure
* Many bug fixes...

## ⚠️ Important

* macOS in-app downloads currently not working. Please download new versions manually for now.
* Characters created before v0.7.0 are no longer supported and must be recreated. When incompatible characters are found, Tavern Born offers to export them before removal in case you would like to use them in an older compatible version.

</details>

<details>
<summary><strong>v0.6.0</strong></summary>

## ✨ Changes

* Redesigned Character Review page
* Added bulk character backup and import
* Uploaded images are now saved to the portrait library for reuse
* Equipment item details now show full property names instead of abbreviations
* Polished PDF exports, including weapon details and character organizations
* Fixed level-up hit points, equipment restrictions, and 5etools content display

</details>

<details>
<summary><strong>v0.5.0</strong></summary>

## ✨ Changes

* Tavern Born now includes limited D&D rules available through the SRD
* Expanded PDF character sheets support with additional pages, new templates, and content customization
* Expanded support for subclass-specific options, including companions, runes, and similar selections
* Creature stat blocks and subclass features are now searchable in the Compendium
* Fixed additional content not being ruleset-aware (no more combining 2014 & 2024 core books)
* Fixed character portrait previews showing a different crop from the finished character card
* Fixed startup not finishing game data checks/updates before app became available

</details>

<details>
<summary><strong>v0.4.1</strong></summary>

## ✨ Changes

* Fixed 5.5e (2024) backgrounds missing descriptions
* Fixed shields not counting as armor when filtering equipment
* Fixed Review page warnings for valid ability score and feat choices
* Fixed some weapon proficiencies and spells not being recognized correctly
* Fixed adding multiple items to equipment only added the last selected item
* Fixed potion and scroll options missing when Dungeon Master's Guide was not an active source
* One-time hints now close after using the control they describe
* Improved contrast and reduced glare throughout the light theme

</details>

<details>
<summary><strong>v0.4.0</strong></summary>

## ✨ Changes

* Support for Weapon Masteries in 5.5e (2024) rulesets added
* Custom Actions & Effects page added
* Character Review page added to the Builder
* PDF export now checks for incomplete or unsupported character data
* Spells page improved for multiclass characters, Pact Magic, and spell preparation
* Level-up choices and subclass spellcasting improved
* Character calculations, movement, Hit Points, and Armor Class management improved
* One-click character duplication and clearer export actions added
* Equipment browsing, filtering, and item details improved
* Character Rules and Sources pages added to Rules navigation
* Race, background, class, and feat setup improved
* Class resource and multiclass hit-die tracking corrected
* Light theme, tooltips, contextual hints, and small-window layouts improved
* Organization emblems added to 2014 character sheets
* Remote game-data loading and update reliability improved
* Too many bug fixes to count

## ⚠️ Important

* Characters created before v0.4.0 are no longer supported and must be recreated. When incompatible characters are found, Tavern Born offers to export their original `.tbc` before removal in case you would like to use them in an older compatible version.

</details>

<details>
<summary><strong>v0.3.0</strong></summary>

## ✨ Changes

* Characters can now use average HP, roll hit die, or enter a roll manually when leveling up
* Click the heart in the app header panel to manage current, temporary, and custom HP values
* Click the shield in the app header panel to manage Armor Class bonuses, penalties, and custom values
* Character rules can now be reviewed and changed after creation from the new Rules page
* The Conditions page now provides focused trackers, condition reminders, and ruleset-specific exhaustion guidance
* PDF generation for both 2014 & 2024 character sheets should be mostly complete
* Enabling armor-slot and proficiency enforcement now automatically unequips invalid equipment
* Tooltip previews are now fully recursive and should work across the entire app, not just certain pages
* Fixed class icons not being displayed properly


</details>

<details>
<summary><strong>v0.2.0</strong></summary>

## ✨ Changes

* **Complete UI overhaul with a redesigned look and feel**
* New app icon
* Added zoom controls to PDF character sheet previews
* Future updates will install automatically after download
* Various security and stability improvements
* Fixed several issues affecting subclass-granted spells
* Fixed ASIs, feats, and subclasses from overlapping when multiclassing
* Imported or persisted characters with duplicate IDs receive new UUIDs

## ⚠️ Known Issues

* Due to security improvements, users may need to reconfigure their game data source. Local folder users may need to reselect their game data directory, while remote URL users may need to update their source URL because only HTTPS URLs are now supported.
* PDF generation for the 2014 and 2024 character sheets is working but incomplete. Still under active development

</details>

<details>
<summary><strong>v0.1.6</strong></summary>

## ✨ Changes

* Refreshed the header and sidebar for clearer navigation and improved layouts on smaller screens
* Exhaustion details now display the cumulative effects of the selected level and all previous levels
* Contextual hints now hide when their related control is obscured and return when it becomes visible again
* Improved the responsiveness of equipment, spell, and other selection windows containing large lists
* Automatic game data refreshes now provide a notification only when new data has been successfully applied

## ⚠️ Known Issues

* PDF generation for both the 2014 and 2024 character sheets is incomplete. The 2024 format is especially unfinished and still under active development

</details>

<details>
<summary><strong>v0.1.5</strong></summary>

## ✨ Changes

* Fixed pdf generation not working at all (oops!)
* Starting equipment no longer added when multiclassing
* Original subclass selection no longer leaks onto other class tabs when they have a subclass choice pending
* Races should no longer display a dropdown box if no subclass options exsist
* Racial spells aquired after level 1 now properly display on spells page
* Class resource tracker expanded with more options
* Character equipment now added to 2014 pdf generation

## ⚠️ Known Issues

* PDF generation for both the 2014 and 2024 character sheets is incomplete. The 2024 format is especially unfinished and still under active development

</details>

<details>
<summary><strong>v0.1.4</strong></summary>

## ✨ Changes

* Adjusted size and spacing of character cards on home page at different resolutions
* Collapse/expand either side of the display on build pages
* Sorting options added to proficiencies tabs
* Optional Class Features properly hidden when disabled
* More fields added to 2014/2024 PDF fields

## ⚠️ Known Issues

* PDF generation for both the 2024 character sheets is incomplete and under active development

</details>

<details>
<summary><strong>v0.1.3</strong></summary>

## ✨ Changes

* Character save file extension changed from `.dndchar` to `.tbc`
* Added missing skill expertise logic
* Added ability grouping to the skill proficiency tab
* Compendium and Languages now respect allowed sources

## ⚠️ Known Issues

* PDF generation for both the 2014 and 2024 character sheets is incomplete. The 2024 format is especially unfinished and still under active development

</details>

<details>
<summary><strong>v0.1.2</strong></summary>

## Initial Public Release

As this is the initial public release, bugs and incomplete features are expected. If you encounter any issues, please report them using the GitHub Issues page

## ⚠️ Known Issues

* PDF generation for both the 2014 and 2024 character sheets is incomplete. The 2024 format is especially unfinished and still under active development

</details>
