# Upgrading from Electron to Tauri

If you already use Tavern Born, follow the row for your current installation. Get manual downloads from [Tavern Born Releases](https://github.com/kevinkickback/Tavern-Born/releases). The filenames below use `VERSION` for the release number.

| Current installation | What to do |
| --- | --- |
| Windows Setup for your account | Install the update from **Settings → Check Now**. For a manual upgrade, run `Tavern-Born-Electron-Upgrade-VERSION.exe`. |
| Windows Portable EXE | Close Tavern Born. Extract `Tavern-Born-VERSION-windows-x64.zip` into a new folder, then launch the new EXE from the extracted folder under the same Windows account. Keep the old EXE until your characters reopen. |
| macOS on Apple Silicon | Download `Tavern-Born-VERSION-arm64.dmg`. Quit Tavern Born and open the installer inside the disk image. Follow the installer prompts. |
| Linux AppImage | Close Tavern Born, keep the old AppImage in place, and download `Tavern-Born-Electron-Upgrade-VERSION.AppImage`. Make it executable and open it to transfer your saves. For later launches, use `~/.local/share/tavern-born/Tavern-Born.AppImage` or look under your configured `XDG_DATA_HOME`. |
| Debian or Ubuntu DEB | Use the desktop app’s update prompt or install `tavern-born_VERSION_amd64.deb` with your package manager. Launch Tavern Born from your application menu afterward. |

For a fresh installation, choose the standard Windows Setup, Windows ZIP, Apple Silicon DMG, Linux AppImage, or Debian DEB. The assets containing `Electron-Upgrade` are for the transition from an existing installation.

On first launch after the upgrade, open one of your existing characters to confirm the transfer. Tavern Born keeps a copy of the original library. The transfer is local and requires no internet connection after you have the installer. If the transfer reports a problem, keep the old app and your backup files and follow the recovery instructions on screen.

## Protect edits you make after the upgrade

The automatic migration backup records your characters at the time of the transfer. Before switching back to Electron, click **Save character** for any open edits. Then use **Export library** to save a `.tbclib` backup, or use a character’s **Export** action to save a `.tbc` file. Keep those exports separately. To recover the current saves in Electron, use the library’s **Import** action in v1.1.0. An import into a library that already contains the character can create another copy.
