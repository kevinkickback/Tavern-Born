import AppKit
import Darwin
import Foundation

let messagePrefix = Data("TAVERN_BORN_MAC_UI_V1 ".utf8)
let maxLineBytes = 16 * 1024
let recovery = "Close Tavern Born and reopen the installer from the disk image. If macOS blocked the installer from replacing the old app, check System Settings › Privacy & Security › App Management for Tavern Born Installer or Tavern Born, then retry. Keep the old app and any backups until your characters open in the new version."

struct Request: Decodable {
    enum Kind: String, Decodable { case approval, attention, recovery }
    let type: Kind
    let app: String?
    let updatingNative: Bool?
    let detail: String?
}

enum InstallerError: Error { case invalidBundle, invalidRequest }

@MainActor
func showAlert(_ alert: NSAlert) -> NSApplication.ModalResponse {
    let app = NSApplication.shared
    app.activate(ignoringOtherApps: true)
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

@MainActor
func runCoordinator() async throws -> Int32 {
    let bundle = Bundle.main
    guard bundle.bundleIdentifier == "com.tavernborn.macos-installer",
          let resources = bundle.resourceURL,
          let executable = bundle.executableURL else {
        throw InstallerError.invalidBundle
    }

    let requests = Pipe()
    let replies = Pipe()
    let worker = Process()
    worker.executableURL = executable.deletingLastPathComponent().appendingPathComponent("installer-node")
    worker.arguments = [
        "--no-global-search-paths", "--no-addons",
        resources.appendingPathComponent("macos-installer.mjs").path,
    ]
    worker.environment = [
        "HOME": NSHomeDirectory(),
        "PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
        "TMPDIR": FileManager.default.temporaryDirectory.path,
    ]
    worker.currentDirectoryURL = resources
    worker.standardInput = replies
    worker.standardOutput = requests
    worker.standardError = FileHandle.standardError
    try worker.run()
    let input = replies.fileHandleForWriting
    defer { try? input.close() }

    var line = Data()
    var recoveryShown = false
    var canceled = false
    for try await byte in requests.fileHandleForReading.bytes {
        if byte != 10 {
            guard line.count < maxLineBytes else { throw InstallerError.invalidRequest }
            line.append(byte)
            continue
        }
        if line.starts(with: messagePrefix) {
            guard !recoveryShown, !canceled else { throw InstallerError.invalidRequest }
            let request = try JSONDecoder().decode(
                Request.self, from: Data(line.dropFirst(messagePrefix.count))
            )
            switch request.type {
            case .approval:
                guard let path = request.app, path.hasPrefix("/"),
                      URL(fileURLWithPath: path).lastPathComponent == "Tavern-Born.app",
                      let updatingNative = request.updatingNative else {
                    throw InstallerError.invalidRequest
                }
                canceled = !requestApproval(for: path, updatingNative: updatingNative)
                try input.write(contentsOf: Data(canceled ? [48] : [49]))
            case .attention, .recovery:
                showRecovery(request.detail ?? recovery)
                recoveryShown = true
            }
        } else {
            line.append(byte)
            try? FileHandle.standardOutput.write(contentsOf: line)
        }
        line.removeAll(keepingCapacity: true)
    }
    guard line.isEmpty else { throw InstallerError.invalidRequest }
    worker.waitUntilExit()
    if worker.terminationReason == .exit && worker.terminationStatus == 0 {
        return 0
    }
    if !recoveryShown && !canceled { showRecovery() }
    return 1
}

@MainActor
final class InstallerDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        Task {
            do {
                exit(try await runCoordinator())
            } catch {
                showRecovery()
                exit(1)
            }
        }
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        // The approval alert offers Finish Later. During a transaction the
        // app stays responsible for the coordinator until its work finishes.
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
