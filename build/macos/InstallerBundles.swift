import Darwin
import Foundation

struct InstallerDigests: Decodable {
    let archive: String
    let electronRenderers: [String]
    let nativeExecutable: String
}

struct SwapIntent: Decodable {
    let version: Int
    let electronInode: String
    let nativeInode: String
    let electronRendererSha256: String
    let verificationSha256: String?

    init(legacy: stat, native: stat, renderer: String) {
        version = 2
        electronInode = String(legacy.st_ino)
        nativeInode = String(native.st_ino)
        electronRendererSha256 = renderer
        verificationSha256 = nil
    }

    func request(proof: Data) -> Data {
        Data(("{\"electronInode\":\"\(electronInode)\",\"nativeInode\":\"\(nativeInode)\","
              + "\"electronRendererSha256\":\"\(electronRendererSha256)\",\"verification\":").utf8)
            + proof + Data("}".utf8)
    }
}

struct InstallerBundles {
    let home: String
    let resources: String
    let temporary: String
    let digests: InstallerDigests

    func run(_ tool: String, _ arguments: [String], timeout: Int, limit: Int = 64 * 1024) throws -> String {
        let child = try InstallerProcess(tool, arguments, timeout: timeout, home: home)
        child.channel.finishWriting()
        return String(decoding: try child.finish(limit: limit), as: UTF8.self)
    }

    func requireACL(_ path: String, directory: Bool = true, allowDenials: Bool = false) throws {
        let output = try run("/bin/ls", ["-Bdlen", path], timeout: 10)
        let lines = output.drop(while: { $0 == "\n" }).split(separator: "\n")
        guard let entry = lines.first,
              entry.range(of: directory ? #"^d[rwxstST-]{9}[ @+]"# : #"^-[rwxstST-]{9}[ @+]"#,
                          options: .regularExpression) != nil,
              lines.count == 1 || (allowDenials && lines.dropFirst().allSatisfy({
                  $0.range(of: #"^\s*\d+: (?:user|group):\S+ (?:inherited )?deny [a-z_,]+$"#,
                           options: .regularExpression) != nil
              })) else {
            throw InstallerFailure.invalid("The macOS install location has unsupported access controls.")
        }
    }

    func digest(_ path: String) throws -> String {
        guard let data = try readInstallerFile(path, limit: 512 * 1024 * 1024, owned: false),
              !data.isEmpty else { throw InstallerFailure.invalid("Invalid app bundle file.") }
        return sha256(data)
    }

    func verifyNative(_ app: String) throws -> String {
        _ = try run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app], timeout: 60)
        let executable = installerPath(app, appExecutable)
        guard try digest(executable) == digests.nativeExecutable else {
            throw InstallerFailure.invalid("The native executable is different from the verified payload.")
        }
        return executable
    }

    func requireLocation(_ app: String) throws -> (parent: stat, app: stat, shared: Bool) {
        let parent = parentPath(app)
        let parentInfo = try requireDirectory(parent)
        let appInfo = try requireDirectory(app)
        let shared = parent == "/Applications" && parentInfo.st_uid == 0 &&
            parentInfo.st_mode & 0o002 == 0 &&
            (parentInfo.st_mode & 0o020 == 0 || parentInfo.st_gid == 80)
        guard appInfo.st_dev == parentInfo.st_dev,
              shared || (parentInfo.st_uid == getuid() && appInfo.st_uid == getuid()
                         && parentInfo.st_mode & 0o022 == 0) else {
            throw InstallerFailure.invalid("The macOS Applications directory is unsuitable for replacement.")
        }
        try requireACL(parent, allowDenials: shared)
        return (parentInfo, appInfo, shared)
    }

    func inspectNative(_ app: String) throws -> (identity: stat, digest: String) {
        let location = try requireLocation(app)
        var owners: Set<uid_t> = [getuid()]
        if location.shared { owners.insert(0) }
        for (relative, directory) in [("", true), ("Contents", true), ("Contents/MacOS", true), (appExecutable, false)] {
            let path = relative.isEmpty ? app : installerPath(app, relative)
            guard let info = try fileInfo(path), info.st_mode & S_IFMT == (directory ? S_IFDIR : S_IFREG),
                  info.st_mode & 0o022 == 0 else {
                throw InstallerFailure.invalid("The installed app has an invalid or writable component.")
            }
            if !owners.contains(info.st_uid) {
                guard location.shared,
                      try run("/usr/bin/id", ["-G", String(info.st_uid)], timeout: 10)
                          .split(whereSeparator: \.isWhitespace).contains("80") else {
                    throw InstallerFailure.invalid("The installed app has an unexpected owner.")
                }
                owners.insert(info.st_uid)
            }
            try requireACL(path, directory: directory)
        }
        _ = try run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app], timeout: 60)
        let hash = try digest(installerPath(app, appExecutable))
        try verifyDirectory(app, identity: location.app)
        return (location.app, hash)
    }

    func withPayload<T>(_ use: (String) async throws -> T) async throws -> T {
        let archive = installerPath(resources, "tauri-migration/Tavern-Born.app.zip")
        guard try digest(archive) == digests.archive else {
            throw InstallerFailure.invalid("The embedded application archive changed.")
        }
        let unpacked = try makePrivateDirectory(temporary, prefix: "payload-")
        let identity = try requireDirectory(unpacked, owner: getuid(), forbidden: 0o077)
        defer { removePrivateDirectory(unpacked, identity: identity) }
        _ = try run("/usr/bin/ditto", ["-x", "-k", archive, unpacked], timeout: 120)
        let candidate = installerPath(unpacked, appName)
        _ = try verifyNative(candidate)
        return try await use(candidate)
    }

    func withStage(
        for app: String, candidate: String, previous: stat?,
        place: (String, stat, String) async throws -> Void
    ) async throws {
        let parent = parentPath(app)
        let applications: stat
        if let previous {
            let current = try requireLocation(app)
            guard sameFile(current.app, previous) else {
                throw InstallerFailure.invalid("The installed app changed before staging.")
            }
            applications = current.parent
        } else {
            if mkdir(parent, 0o755) != 0 && errno != EEXIST { throw InstallerFailure.system(errno) }
            applications = try requireDirectory(parent, owner: getuid(), forbidden: 0o022)
            try requireACL(parent)
        }
        let stage = try makePrivateDirectory(parent, prefix: stagePrefix)
        let identity = try requireDirectory(stage, owner: getuid(), forbidden: 0o077)
        let replacement = installerPath(stage, appName)
        var native: stat?
        var placing = false
        var finished = false
        defer {
            // A journal or an exchanged bundle means this directory can hold
            // the only rollback app. Cleanup owns only the original candidate.
            do {
                let journal = try fileInfo(installerPath(stage, "bundle-swap.json"))
                let current = try fileInfo(replacement)
                if journal == nil && (!placing || finished || current == nil ||
                    (current.flatMap { observed in native.map { sameFile(observed, $0) } } == true)) {
                    removePrivateDirectory(stage, identity: identity)
                }
            } catch { /* Preserve staging if ownership cannot be confirmed. */ }
        }
        try requireACL(stage)
        _ = try run("/usr/bin/ditto", [candidate, replacement], timeout: 120)
        let copied = try requireDirectory(replacement, owner: getuid(), forbidden: 0o022)
        native = copied
        guard copied.st_dev == applications.st_dev else {
            throw InstallerFailure.invalid("The staged app is on another volume.")
        }
        let executable = try verifyNative(replacement)
        try verifyDirectory(parent, identity: applications)
        placing = true
        try await place(executable, copied, stage)
        guard try inspectNative(app).digest == digests.nativeExecutable else {
            throw InstallerFailure.invalid("The installed app differs from the verified payload.")
        }
        finished = true
    }

    struct Publication {
        let intent: SwapIntent
        let stage: String
        let stageIdentity: stat
        let originalIdentity: stat
        let replacementIdentity: stat
        let published: Bool
    }

    func findPublication(_ original: String) throws -> Publication? {
        let location = try requireLocation(original)
        let parent = parentPath(original)
        let inode = String(location.app.st_ino)
        var result: Publication?
        for name in try installerFiles.contentsOfDirectory(atPath: parent)
            where name.hasPrefix(stagePrefix) && isTransferUUID(String(name.dropFirst(stagePrefix.count))) {
            let stage = installerPath(parent, name)
            guard let info = try fileInfo(stage), isDirectory(info), info.st_uid == getuid(),
                  info.st_mode & 0o077 == 0, info.st_dev == location.app.st_dev else { continue }
            try requireACL(stage)
            guard let record = try readInstallerFile(
                installerPath(stage, "bundle-swap.json"), limit: 512, owned: true
            ) else { continue }
            let intent = try JSONDecoder().decode(SwapIntent.self, from: record)
            let keys = (try JSONSerialization.jsonObject(with: record) as? [String: Any]).map { Set($0.keys) }
            var expected: Set<String> = ["version", "electronInode", "nativeInode", "electronRendererSha256"]
            if intent.version == 1 { expected.insert("verificationSha256") }
            guard intent.version == 1 || intent.version == 2,
                  keys == expected,
                  (intent.version == 1) == (intent.verificationSha256 != nil),
                  intent.verificationSha256.map(isDigest) ?? true,
                  UInt64(intent.electronInode).map({ String($0) == intent.electronInode && $0 > 0 }) == true,
                  UInt64(intent.nativeInode).map({ String($0) == intent.nativeInode && $0 > 0 }) == true else {
                throw InstallerFailure.invalid("Invalid macOS bundle replacement journal.")
            }
            guard intent.electronInode == inode || intent.nativeInode == inode else { continue }
            guard result == nil, digests.electronRenderers.contains(intent.electronRendererSha256) else {
                throw InstallerFailure.invalid("The app has no single matching replacement journal.")
            }
            let stagedApp = installerPath(stage, appName)
            let replacement = try requireDirectory(stagedApp)
            let published = intent.nativeInode == inode
            guard String(replacement.st_ino) == (published ? intent.electronInode : intent.nativeInode),
                  replacement.st_dev == location.app.st_dev, !sameFile(replacement, location.app) else {
                throw InstallerFailure.invalid("The two apps no longer match the recorded replacement.")
            }
            let native = published ? original : stagedApp
            let legacy = published ? stagedApp : original
            _ = try verifyNative(native)
            try verifyLegacy(legacy, renderHash: intent.electronRendererSha256)
            try verifyDirectory(original, identity: location.app)
            try verifyDirectory(stagedApp, identity: replacement)
            try verifyDirectory(stage, identity: info, owner: getuid(), forbidden: 0o077)
            result = Publication(intent: intent, stage: stage, stageIdentity: info,
                                 originalIdentity: location.app, replacementIdentity: replacement, published: published)
        }
        return result
    }

    func verifyLegacy(_ app: String, renderHash: String) throws {
        let info = installerPath(app, "Contents/Info.plist")
        let executable = installerPath(app, appExecutable)
        guard let contents = try readInstallerFile(info, limit: 64 * 1024, owned: false),
              let plist = try PropertyListSerialization.propertyList(from: contents, format: nil) as? [String: Any],
              plist["CFBundleIdentifier"] as? String == "com.tavernborn.app",
              let executableInfo = try fileInfo(executable), executableInfo.st_mode & S_IFMT == S_IFREG,
              try canonical(executable) == executable, access(executable, X_OK) == 0,
              try digest(installerPath(app, electronRenderer)) == renderHash else {
            throw InstallerFailure.invalid("The Electron app does not match the rollback bundle.")
        }
    }
}
