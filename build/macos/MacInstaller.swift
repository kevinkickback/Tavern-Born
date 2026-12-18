import Darwin
import Foundation

struct MacInstaller {
    let bundles: InstallerBundles

    var home: String { bundles.home }
    var config: String { installerPath(home, "Library/Application Support") }

    func source() throws -> LegacyProfile? {
        var profiles: [(String, stat)] = []
        for name in ["tavern-born", "Tavern-Born"] {
            let candidate = installerPath(config, name)
            if let info = try fileInfo(candidate) { profiles.append((candidate, info)) }
        }
        guard let selected = profiles.first else {
            var existing = config
            while try fileInfo(existing) == nil { existing = parentPath(existing) }
            _ = try requireDirectory(existing, owner: getuid(), forbidden: 0o022)
            return nil
        }
        _ = try requireDirectory(config, owner: getuid(), forbidden: 0o022)
        guard profiles.allSatisfy({ sameFile($0.1, selected.1) }) else {
            throw InstallerFailure.invalid("More than one Electron profile was found.")
        }
        let path = try canonical(selected.0)
        guard parentPath(path) == config else {
            throw InstallerFailure.invalid("The Electron profile was redirected.")
        }
        try verifyDirectory(path, identity: selected.1, owner: getuid(), forbidden: 0o022)
        return try LegacyProfile(path: path, identity: selected.1)
    }

    func withLibrary(_ profile: LegacyProfile, use: (HeldLibrary) throws -> Void) throws {
        try profile.requireCurrent()
        let workspace = try makePrivateDirectory(bundles.temporary, prefix: "source-")
        let identity = try requireDirectory(workspace, owner: getuid(), forbidden: 0o077)
        defer { removePrivateDirectory(workspace, identity: identity) }
        let library = try HeldLibrary(resources: bundles.resources, home: home, profile: profile, workspace: workspace)
        try use(library)
        // Publication has completed. A late source release error does not
        // undo or report failure for an already verified installed library.
        try? library.release()
    }

    func waitForApproval(_ receiver: String, updatingNative: Bool = false) async throws {
        let app = parentPath(parentPath(parentPath(receiver)))
        while true {
            _ = try bundles.verifyNative(app)
            do {
                let result = try bundles.run(receiver, ["--check-macos-upgrade-launch"], timeout: 30)
                guard result == "TAVERN_BORN_MAC_LAUNCH_OK\n" else {
                    throw InstallerFailure.invalid("The new app did not confirm that it could open.")
                }
                return
            } catch InstallerFailure.system(let error) where error == EACCES || error == EPERM {
                // Gatekeeper denied the process launch.
            } catch InstallerFailure.status(_, let status) where status == SIGKILL {
                // Gatekeeper killed the launch probe.
            } catch InstallerFailure.timeout(_) {
                // Gatekeeper can hold the probe while its notice is open.
            }
            guard await requestApproval(for: app, updatingNative: updatingNative) else {
                throw InstallerFailure.canceled
            }
        }
    }

    func place(_ receiver: String, source: InstallerSocket? = nil) throws {
        let flags = source == nil ? ["--place-macos-bundle"] : ["--place-macos-bundle", "--retain-electron-source-fd"]
        let child = try InstallerProcess(receiver, flags, timeout: 30, home: home, source: source)
        child.channel.finishWriting()
        _ = try child.finish(limit: 64 * 1024)
    }

    func finishSwap(_ original: String, receiver: String, intent: SwapIntent, library: PreparedLibrary,
                    requireUnchanged: () throws -> Void) throws {
        try library.promote(receiver, intent: intent, requireCurrent: requireUnchanged)
        guard let publication = try bundles.findPublication(original), publication.published,
              publication.intent.nativeInode == intent.nativeInode,
              publication.intent.electronInode == intent.electronInode else {
            throw InstallerFailure.invalid("The app replacement could not be confirmed.")
        }
        try library.promote(installerPath(original, appExecutable)) {
            try verifyDirectory(original, identity: publication.originalIdentity)
        }
    }

    func install(at original: String) async throws {
        let selected = try source()
        try await withStagedPayload(at: original, previous: nil) { receiver, identity, _ in
            try await waitForApproval(receiver)
            guard let selected else {
                guard try source() == nil else {
                    throw InstallerFailure.invalid("An Electron profile appeared during installation.")
                }
                try place(receiver)
                return
            }
            try withLibrary(selected) { held in
                let library = try held.prepare(receiver, resume: true)
                try held.requireSource()
                try place(receiver, source: held.control)
                try verifyDirectory(original, identity: identity)
                _ = try bundles.verifyNative(original)
                try library.promote(installerPath(original, appExecutable)) {
                    try verifyDirectory(original, identity: identity)
                }
            }
        }
    }

    func updateNative(at original: String) async throws {
        let previous = try bundles.inspectNative(original)
        if previous.digest != bundles.digests.nativeExecutable {
            try await withStagedPayload(at: original, previous: previous.identity) { receiver, identity, _ in
                try await waitForApproval(receiver, updatingNative: true)
                let current = try bundles.inspectNative(original)
                guard current.digest == previous.digest, sameFile(previous.identity, current.identity) else {
                    throw InstallerFailure.invalid("The installed app changed during update approval.")
                }
                let app = parentPath(parentPath(parentPath(receiver)))
                _ = try bundles.verifyNative(app)
                try verifyDirectory(app, identity: identity)
                _ = try bundles.run(receiver, [
                    "--refresh-macos-bundle", String(previous.identity.st_ino), String(identity.st_ino),
                ], timeout: 30)
            }
        }
        if let publication = try bundles.findPublication(original), !publication.published {
            throw InstallerFailure.invalid("The previous macOS replacement is inconsistent.")
        }
        let installed = try bundles.inspectNative(original)
        let receiver = try bundles.verifyNative(original)
        try await waitForApproval(receiver)
        let request = Data("{\"installed\":true,\"classify\":true}".utf8)
        let prefix = "TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 \(sha256(request)) "
        let response = try receive(receiver, "--probe-electron-profile", request, home: home)
        if response == prefix + "pending\n" {
            if let profile = try source() {
                try withLibrary(profile) { held in
                    let library = try held.prepare(receiver, resume: true)
                    try library.promote(receiver) { try verifyDirectory(original, identity: installed.identity) }
                }
            }
        } else if response != prefix + "transferred\n" && response != prefix + "existing\n" {
            throw InstallerFailure.invalid("The installed library could not be classified.")
        }
    }

    func upgradeElectron(at original: String) async throws {
        let location = try bundles.requireLocation(original)
        if location.shared && access("/Applications", W_OK) != 0 {
            if errno == EACCES || errno == EPERM {
                throw InstallerAttention(message: "This account needs permission to update the app in Applications. Ask your Mac administrator to grant access, then retry from this account.")
            }
            throw InstallerFailure.system(errno)
        }
        guard let profile = try source() else {
            throw InstallerFailure.invalid("No Electron profile was found.")
        }
        if let publication = try bundles.findPublication(original) {
            guard !publication.published else {
                throw InstallerFailure.invalid("The app and replacement journal disagree.")
            }
            let app = installerPath(publication.stage, appName)
            let receiver = installerPath(app, appExecutable)
            try await waitForApproval(receiver)
            try withLibrary(profile) { held in
                let library = try held.prepare(receiver, legacyProof: publication.intent.verificationSha256)
                try finishSwap(original, receiver: receiver, intent: publication.intent, library: library) {
                    try verifyDirectory(original, identity: publication.originalIdentity)
                    try verifyDirectory(publication.stage, identity: publication.stageIdentity,
                                        owner: getuid(), forbidden: 0o077)
                    try verifyDirectory(app, identity: publication.replacementIdentity)
                }
            }
        } else {
            let rendererHash = try bundles.digest(installerPath(original, electronRenderer))
            guard bundles.digests.electronRenderers.contains(rendererHash) else {
                throw InstallerFailure.invalid("This installer supports the released Electron builds only.")
            }
            try await withStagedPayload(at: original, previous: location.app) { receiver, identity, stage in
                let stageIdentity = try requireDirectory(stage, owner: getuid(), forbidden: 0o077)
                let app = installerPath(stage, appName)
                try await waitForApproval(receiver)
                try withLibrary(profile) { held in
                    guard try bundles.findPublication(original) == nil else {
                        throw InstallerAttention(message: "Another update attempt prepared the replacement. Reopen the installer to resume that update.")
                    }
                    try bundles.verifyLegacy(original, renderHash: rendererHash)
                    let library = try held.prepare(receiver)
                    let intent = SwapIntent(legacy: location.app, native: identity, renderer: rendererHash)
                    try finishSwap(original, receiver: receiver, intent: intent, library: library) {
                        try verifyDirectory(parentPath(original), identity: location.parent)
                        try verifyDirectory(original, identity: location.app)
                        try verifyDirectory(stage, identity: stageIdentity, owner: getuid(), forbidden: 0o077)
                        try verifyDirectory(app, identity: identity)
                    }
                }
            }
        }
    }

    private func withStagedPayload(
        at original: String, previous: stat?, use: (String, stat, String) async throws -> Void
    ) async throws {
        try await bundles.withPayload { candidate in
            try await bundles.withStage(for: original, candidate: candidate, previous: previous, place: use)
        }
    }

    func run() async throws {
        let shared = "/Applications/" + appName
        let personal = installerPath(home, "Applications/" + appName)
        let sharedApp = try fileInfo(shared)
        let personalApp = try fileInfo(personal)
        guard sharedApp == nil || personalApp == nil else {
            throw InstallerAttention(message: "Tavern Born found apps in both Applications folders. Keep the copy you use in its Applications folder, then retry.")
        }
        let original = sharedApp == nil ? personal : shared
        if sharedApp == nil && personalApp == nil {
            try await install(at: original)
        } else if try fileInfo(installerPath(original, electronRenderer)) != nil {
            try await upgradeElectron(at: original)
        } else {
            try await updateNative(at: original)
        }
        guard try bundles.inspectNative(original).digest == bundles.digests.nativeExecutable else {
            throw InstallerFailure.invalid("The installed app differs from the verified payload.")
        }
        _ = try bundles.run("/usr/bin/open", ["-a", original], timeout: 30)
    }
}
