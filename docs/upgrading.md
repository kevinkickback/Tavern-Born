# Upgrading from Electron to Tauri

If you already use Tavern Born, follow the row for your current installation. Get manual downloads from [Tavern Born Releases](https://github.com/kevinkickback/Tavern-Born/releases). The filenames below are for the v1.2.0 cutover.

| Current installation | What to do |
| --- | --- |
| Windows Setup | Install the update from **Settings → Check Now**. For a manual upgrade, run `Tavern-Born-Setup-1.2.0.exe`. If Tavern Born is installed for all users, Windows may ask for an administrator to approve replacement. |
| Windows Portable EXE | Close Tavern Born. Extract `Tavern-Born-1.2.0-windows-x64.zip` into a new folder, then launch the new EXE from the extracted folder under the same Windows account. Keep the old EXE until your characters reopen. |
| macOS on Apple Silicon | Download `Tavern-Born-1.2.0-arm64.dmg`. Quit Tavern Born and open the installer inside the disk image. Follow the installer prompts. |
| Linux AppImage | Close Tavern Born, keep the old AppImage in place, and download `Tavern-Born-Electron-Upgrade-1.2.0.AppImage`. Make it executable and open it to transfer your saves. For later launches, use `~/.local/share/tavern-born/Tavern-Born.AppImage` or look under your configured `XDG_DATA_HOME`. |
| Debian or Ubuntu DEB | Use the desktop app’s update prompt or install `tavern-born_1.2.0_amd64.deb` with your package manager. Launch Tavern Born from your application menu afterward. |

For a fresh installation, choose the standard Windows Setup, Windows ZIP, Apple Silicon DMG, Linux AppImage, or Debian DEB. Use the AppImage with **Electron-Upgrade** in its name when moving from the old AppImage.

For a later update of a Tauri installation shared by all Windows users, check the new release notes for explicit support for updating an existing shared Tauri installation before running Setup.

On first launch after the upgrade, open one of your existing characters to confirm the transfer. Tavern Born keeps a copy of the original library. The transfer is local and requires no internet connection after you have the installer. If the transfer reports a problem, keep the old app and your backup files and follow the recovery instructions on screen.

## If macOS asks for approval

Use the DMG from the official Tavern Born release. macOS may ask you to approve the installer and the new Tavern Born app separately. In **System Settings → Privacy & Security**, choose **Open Anyway** for the indicated app if macOS offers that option. If the copy shown in Finder opens a message after approval, close it and select **Continue** in the installer. [Apple’s guide to opening downloaded apps](https://support.apple.com/en-us/102445).

If the installer pauses because macOS prevented it from replacing Tavern Born, quit any open copy. Check **System Settings → Privacy & Security → App Management** for Tavern Born Installer, then reopen the installer. Keep the app and backup until your characters open. If the installer identifies an unused staged copy it could not remove, follow the Finder instructions it shows.

## Protect edits you make after the upgrade

The automatic migration backup records your characters at the time of the transfer. Before switching back to Electron, click **Save character** for any open edits. Then use **Export library** to save a `.tbclib` backup, or use a character’s **Export** action to save a `.tbc` file. Keep those exports separately. To recover the current saves in Electron, use the library’s **Import** action in v1.1.0. An import into a library that already contains the character can create another copy.
