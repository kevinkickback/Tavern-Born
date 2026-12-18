import AppKit
import Darwin
import Foundation

let recovery = "Close Tavern Born and reopen the installer from the disk image. If macOS blocked the installer from replacing the old app, check System Settings › Privacy & Security › App Management for Tavern Born Installer or Tavern Born, then retry. Keep the old app and any backups until your characters open in the new version."

struct InstallerAttention: Error { let message: String }

@MainActor
func showAlert(_ alert: NSAlert) -> NSApplication.ModalResponse {
    NSApplication.shared.activate(ignoringOtherApps: true)
    return alert.runModal()
}

@MainActor
func showRecovery(_ detail: String = recovery) {
    let alert = NSAlert()
    alert.alertStyle = .critical
    alert.messageText = "Tavern Born could not finish the update."
    alert.informativeText = detail
    alert.addButton(withTitle: "OK")
    _ = showAlert(alert)
}

@MainActor
func requestApproval(for path: String, updatingNative: Bool) -> Bool {
    NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
    let alert = NSAlert()
    alert.window.title = "Tavern Born"
    alert.messageText = "Approve Tavern Born to finish updating"
    alert.informativeText = updatingNative
        ? "macOS may ask you to approve the new version. Open System Settings, choose Privacy & Security, and select Open Anyway for Tavern Born. If Open Anyway is missing, open the copy shown in Finder first. Close the current Tavern Born app and any staged copy that macOS opens, then return here and choose Continue. Your characters and settings stay in your existing library."
        : "Tavern Born has moved to a new framework. macOS may ask you to approve the new app once. Open System Settings, choose Privacy & Security, and select Open Anyway for Tavern Born. If the option is missing, open the Tavern Born copy shown in Finder first. If the app stays open after approval, quit it. Then return here and choose Continue. The installer will transfer and check your data, replace the old app, and keep a backup."
    alert.addButton(withTitle: "Continue")
    alert.addButton(withTitle: "Finish Later").keyEquivalent = "\u{1b}"
    return showAlert(alert) == .alertFirstButtonReturn
}

func runInstaller() async throws {
    let bundle = Bundle.main
    guard bundle.bundleIdentifier == "com.tavernborn.macos-installer",
          let resources = bundle.resourceURL, let account = getpwuid(getuid()),
          let directory = account.pointee.pw_dir,
          let configuration = Data(base64Encoded: installerDigestConfiguration) else {
        throw InstallerFailure.invalid("Invalid macOS installer bundle.")
    }
    let home = try canonical(String(cString: directory))
    let digests = try JSONDecoder().decode(InstallerDigests.self, from: configuration)
    let temporary = try makePrivateDirectory(
        canonical(FileManager.default.temporaryDirectory.path), prefix: "tavern-born-mac-upgrade-"
    )
    let identity = try requireDirectory(temporary, owner: getuid(), forbidden: 0o077)
    defer { removePrivateDirectory(temporary, identity: identity) }
    try await MacInstaller(bundles: InstallerBundles(
        home: home, resources: canonical(resources.path), temporary: temporary, digests: digests
    )).run()
}

@MainActor
final class InstallerDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        Task {
            do {
                try await Task.detached { try await runInstaller() }.value
                exit(0)
            } catch InstallerFailure.canceled {
                exit(1)
            } catch let error as InstallerAttention {
                showRecovery(error.message)
                exit(1)
            } catch {
                FileHandle.standardError.write(Data("The macOS installer stopped: \(error)\n".utf8))
                showRecovery()
                exit(1)
            }
        }
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        // The approval alert offers Finish Later. An active transfer must be
        // allowed to finish handing the verified bundle to the receiver.
        return .terminateCancel
    }
}

@main
struct Installer {
    @MainActor
    static func main() {
        guard CommandLine.arguments.count == 1, getuid() != 0, geteuid() == getuid() else { exit(1) }
        signal(SIGPIPE, SIG_IGN)
        let app = NSApplication.shared
        let delegate = InstallerDelegate()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        withExtendedLifetime(delegate) { app.run() }
    }
}
