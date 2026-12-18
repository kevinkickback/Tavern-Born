import Darwin
import Foundation

private struct CapturedBackup {
    struct Header: Decodable {
        struct Payload: Decodable {
            let kind: String
            let version: Int
            let id: String
        }
        let payload: Payload
    }

    let contents: Data
    let payload: Data
    let id: String
    let digest: String

    init(_ contents: Data) throws {
        let decoded = try JSONDecoder().decode(Header.self, from: contents)
        let header = decoded.payload
        // Both the released coordinator and the bundled reader wrap the exact
        // compact payload as the last member. Preserve its original UTF-8 bytes.
        let marker = Data(",\"payload\":".utf8)
        guard contents.starts(with: Data("{\"revision\":".utf8)),
              let field = contents.range(of: marker), contents.last == 125,
              contents[field.upperBound] == 123,
              header.kind == "tavern-born-library-handoff", (1...4).contains(header.version),
              isTransferUUID(header.id) else {
            throw InstallerFailure.invalid("Invalid retained Electron backup.")
        }
        self.contents = contents
        self.payload = Data(contents[field.upperBound..<contents.index(before: contents.endIndex)])
        self.id = header.id
        self.digest = sha256(payload)
    }

    func proof(_ revision: String, expectedDigest: String) -> Data {
        Data("{\"revision\":\"\(revision)\",\"payload\":".utf8)
            + payload + Data(",\"expectedDigest\":\"\(expectedDigest)\"}".utf8)
    }
}

struct HandoffReceipt {
    let id: String
    let digest: String
    let revision: String

    init(_ fields: [Substring]) throws {
        guard fields.count == 3, isTransferUUID(String(fields[0])),
              isDigest(String(fields[1])), isTransferUUID(String(fields[2])) else {
            throw InstallerFailure.invalid("Invalid staged library receipt.")
        }
        id = String(fields[0])
        digest = String(fields[1])
        revision = String(fields[2])
    }
}

func receive(
    _ executable: String, _ flag: String, _ request: Data, home: String,
    source: InstallerSocket? = nil, ready: String? = nil, approve: () throws -> Void = {}
) throws -> String {
    let arguments = source == nil ? [flag] : [flag, "--retain-electron-source-fd"]
    let child = try InstallerProcess(executable, arguments, timeout: 120, home: home, source: source)
    try child.channel.frame(request, deadline: child.deadline)
    if let ready {
        let line = try child.channel.line(limit: 512, deadline: child.deadline)
        let receipt = String(decoding: line, as: UTF8.self)
        guard receipt.hasPrefix(ready), receipt.hasSuffix("\n") else {
            throw InstallerFailure.invalid("Invalid library promotion request.")
        }
        let challenge = String(receipt.dropFirst(ready.count).dropLast())
        guard isTransferUUID(challenge) else {
            throw InstallerFailure.invalid("Invalid library promotion challenge.")
        }
        try child.channel.requireNoBufferedOutput()
        try source?.requireQuiet()
        try approve()
        try child.channel.frame(Data("TAVERN_BORN_HANDOFF_GRANT_V1 \(challenge)".utf8), deadline: child.deadline)
    }
    child.channel.finishWriting()
    return String(decoding: try child.finish(limit: 512), as: UTF8.self)
}

final class HeldLibrary {
    let control: InstallerSocket
    private let reader: InstallerProcess
    private let selected: LegacyProfile
    private var profile: String { selected.path }
    private let home: String
    private let python: String
    private let script: String
    private let workspace: String
    private let captured: CapturedBackup

    init(resources: String, home: String, profile: LegacyProfile, workspace: String) throws {
        struct Report: Decodable { let profile: String; let sha256: String }
        self.workspace = workspace
        self.selected = profile
        self.home = home
        let root = installerPath(resources, "tauri-migration/macos-source-reader")
        python = installerPath(root, "python/bin/python3")
        script = installerPath(root, "macos_source.py")
        let (control, lockOwner) = try InstallerSocket.pair()
        self.control = control
        reader = try InstallerProcess(
            python, ["-I", "-B", script, profile.path, workspace],
            timeout: 900, home: home, standardInput: lockOwner
        )
        let line = try reader.channel.line(limit: 32 * 1024, deadline: .now() + .seconds(120))
        let report = try JSONDecoder().decode(Report.self, from: line)
        guard report.profile == profile.path,
              let contents = try readInstallerFile(
                  installerPath(workspace, "macos-source.json"), limit: backupLimit, owned: true
              ), sha256(contents) == report.sha256 else {
            throw InstallerFailure.invalid("The browser-free capture does not match the active profile.")
        }
        captured = try CapturedBackup(contents)
        try requireSource()
    }

    func requireSource() throws {
        try selected.requireCurrent()
        try control.requireQuiet()
    }

    func release() throws {
        try control.write(Data("TAVERN_BORN_RELEASE_SOURCE_V1\n".utf8), deadline: .now() + .seconds(10))
        control.finishWriting()
        _ = try reader.finish(limit: 0)
    }

    private func equivalent(_ retained: CapturedBackup) throws -> Bool {
        if retained.contents == captured.contents { return true }
        let directory = try makePrivateDirectory(workspace, prefix: "compare-")
        let identity = try requireDirectory(directory, owner: getuid(), forbidden: 0o077)
        defer { removePrivateDirectory(directory, identity: identity) }
        try retainBackup(retained.contents, at: installerPath(directory, "retained.json"))
        try retainBackup(captured.contents, at: installerPath(directory, "current.json"))
        let child = try InstallerProcess(
            python, ["-I", "-B", script, "--compare-backups", directory], timeout: 30, home: home
        )
        child.channel.finishWriting()
        switch String(decoding: try child.finish(limit: 32), as: UTF8.self) {
        case "same\n": return true
        case "different\n": return false
        default: throw InstallerFailure.invalid("Invalid backup comparison result.")
        }
    }

    func prepare(_ receiver: String, legacyProof: String? = nil, resume: Bool = false) throws -> PreparedLibrary {
        try requireSource()
        func probe(resume: Bool = false) throws -> HandoffReceipt? {
            let request = Data((resume ? "{\"resume\":true}" : "{}").utf8)
            let prefix = "TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 \(sha256(request)) "
            let response = try receive(receiver, "--probe-electron-profile", request, home: home, source: control)
            guard response.hasPrefix(prefix), response.hasSuffix("\n") else {
                throw InstallerFailure.invalid("Invalid library probe receipt.")
            }
            let fields = response.dropFirst(prefix.count).dropLast().split(separator: " ")
            return fields == ["empty"] ? nil : try HandoffReceipt(fields)
        }
        let previous = try probe(resume: resume || legacyProof != nil)
        let directory = installerPath(profile, "tauri-migration")
        if mkdir(directory, 0o700) != 0 && errno != EEXIST { throw InstallerFailure.system(errno) }
        let shelf = try requireDirectory(directory, owner: getuid(), forbidden: 0o022)
        let firstPath = installerPath(directory, "library-backup.json")
        let first = try readInstallerFile(firstPath, limit: backupLimit, owned: true).map(CapturedBackup.init)
        let backup: CapturedBackup
        let path: String
        func findBackup(_ receipt: HandoffReceipt) throws -> (CapturedBackup, String) {
            if let first, first.id == receipt.id { return (first, firstPath) }
            // Python and the renderer can encode equivalent JSON differently.
            for key in [receipt.id, receipt.digest] {
                let path = installerPath(directory, "library-backup-\(key).json")
                if let bytes = try readInstallerFile(path, limit: backupLimit, owned: true) {
                    let backup = try CapturedBackup(bytes)
                    guard backup.id == receipt.id else {
                        throw InstallerFailure.invalid("The staged library backup changed.")
                    }
                    return (backup, path)
                }
            }
            throw InstallerFailure.invalid("The staged library has no retained backup.")
        }
        if legacyProof != nil {
            guard let previous else { throw InstallerFailure.invalid("The interrupted upgrade has no staged library.") }
            (backup, path) = try findBackup(previous)
            guard backup.digest == previous.digest, try equivalent(backup) else {
                throw InstallerFailure.invalid("The Electron library changed after the interrupted upgrade.")
            }
        } else if let first, try equivalent(first) {
            (backup, path) = (first, firstPath)
        } else {
            backup = captured
            path = first == nil ? firstPath : installerPath(directory, "library-backup-\(captured.id).json")
            try retainBackup(backup.contents, at: path)
        }
        func requireBackup() throws {
            try requireSource()
            try verifyDirectory(directory, identity: shelf, owner: getuid(), forbidden: 0o022)
            guard try readInstallerFile(path, limit: backupLimit, owned: true) == backup.contents else {
                throw InstallerFailure.invalid("The retained Electron backup changed.")
            }
        }
        try requireBackup()
        let receipt: HandoffReceipt
        if let previous, previous.id == backup.id {
            receipt = previous
        } else {
            var stagedRequest = backup.payload
            if let previous {
                let (prior, _) = try findBackup(previous)
                stagedRequest = Data("{\"payload\":".utf8) + backup.payload
                    + Data(",\"previous\":{\"revision\":\"\(previous.revision)\",\"payload\":".utf8)
                    + prior.payload + Data("}}".utf8)
            }
            let staged = try receive(receiver, "--stage-electron-profile", stagedRequest, home: home, source: control)
            let prefix = "TAVERN_BORN_POSIX_HANDOFF_STAGE_V1 \(backup.id) \(sha256(stagedRequest)) "
            guard staged.hasPrefix(prefix), staged.hasSuffix("\n") else {
                throw InstallerFailure.invalid("Invalid library staging receipt.")
            }
            let revision = String(staged.dropFirst(prefix.count).dropLast())
            guard isTransferUUID(revision), let confirmed = try probe(),
                  confirmed.id == backup.id, confirmed.revision == revision else {
                throw InstallerFailure.invalid("The staged library changed before verification.")
            }
            receipt = confirmed
        }
        let revision = receipt.revision
        let proof = backup.proof(revision, expectedDigest: receipt.digest)
        let proofDigest = sha256(proof)
        if let legacyProof, proofDigest != legacyProof {
            throw InstallerFailure.invalid("The exact interrupted transfer frame changed.")
        }
        try requireBackup()
        let verification = try receive(receiver, "--verify-electron-profile", proof, home: home, source: control)
        guard verification == "TAVERN_BORN_POSIX_HANDOFF_VERIFY_V1 \(backup.id) \(proofDigest) \(revision)\n" else {
            throw InstallerFailure.invalid("The staged library could not be cold-verified.")
        }
        try syncDirectory(directory)
        try syncDirectory(profile)
        FileHandle.standardOutput.write(Data("Browser-free macOS source retained for native transfer.\n".utf8))
        return PreparedLibrary(
            proof: proof, id: backup.id, revision: revision, source: control, home: home,
            requireBackup: requireBackup
        )
    }
}

struct PreparedLibrary {
    let proof: Data
    let id: String
    let revision: String
    let source: InstallerSocket
    let home: String
    let requireBackup: () throws -> Void

    func promote(_ receiver: String, intent: SwapIntent? = nil, requireCurrent: () throws -> Void) throws {
        let proofHash = sha256(proof)
        let response = try receive(
            receiver, intent == nil ? "--promote-electron-profile" : "--publish-electron-macos-bundle",
            intent?.request(proof: proof) ?? proof, home: home, source: source,
            ready: "TAVERN_BORN_HANDOFF_READY_V1 \(id) \(proofHash) \(revision) "
        ) {
            try requireBackup()
            try requireCurrent()
        }
        let tag = intent == nil ? "TAVERN_BORN_POSIX_HANDOFF_COMMIT_V1" : "TAVERN_BORN_MAC_HANDOFF_PUBLISH_V1"
        guard response == "\(tag) \(id) \(proofHash) \(revision)\n" else {
            throw InstallerFailure.invalid("The transferred library could not be confirmed.")
        }
    }
}
