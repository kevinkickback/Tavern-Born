import CryptoKit
import Darwin
import Foundation

let installerFiles = FileManager.default
let appName = "Tavern-Born.app"
let appExecutable = "Contents/MacOS/Tavern-Born"
let electronRenderer = "Contents/Resources/app.asar"
let stagePrefix = ".tavern-born-upgrade-"
let backupLimit = 124 * 1024 * 1024 + 1024

func installerPath(_ parent: String, _ child: String) -> String { parent + "/" + child }

func parentPath(_ path: String) -> String { (path as NSString).deletingLastPathComponent }

func sha256(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}

func fileInfo(_ path: String) throws -> stat? {
    var info = stat()
    if lstat(path, &info) == 0 { return info }
    if errno == ENOENT { return nil }
    throw InstallerFailure.system(errno)
}

func sameFile(_ left: stat, _ right: stat) -> Bool {
    left.st_dev == right.st_dev && left.st_ino == right.st_ino
}

func canonical(_ path: String) throws -> String {
    guard let resolved = realpath(path, nil) else { throw InstallerFailure.system(errno) }
    defer { free(resolved) }
    return String(cString: resolved)
}

func isDirectory(_ info: stat) -> Bool { info.st_mode & S_IFMT == S_IFDIR }

func requireDirectory(_ path: String, owner: uid_t? = nil, forbidden: mode_t = 0) throws -> stat {
    guard let info = try fileInfo(path), isDirectory(info),
          info.st_mode & forbidden == 0, owner == nil || owner == info.st_uid,
          try canonical(path) == path else {
        throw InstallerFailure.invalid("Invalid installer directory.")
    }
    return info
}

func verifyDirectory(_ path: String, identity: stat, owner: uid_t? = nil, forbidden: mode_t = 0) throws {
    guard try sameFile(identity, requireDirectory(path, owner: owner, forbidden: forbidden)) else {
        throw InstallerFailure.invalid("An installer directory changed during the operation.")
    }
}

func makePrivateDirectory(_ parent: String, prefix: String) throws -> String {
    let stage = installerPath(parent, prefix + UUID().uuidString.lowercased())
    guard mkdir(stage, 0o700) == 0 else { throw InstallerFailure.system(errno) }
    return stage
}

func removePrivateDirectory(_ path: String, identity: stat) {
    guard let current = try? requireDirectory(path, owner: getuid(), forbidden: 0o077),
          sameFile(current, identity) else { return }
    try? installerFiles.removeItem(atPath: path)
}

func readInstallerFile(_ path: String, limit: Int, owned: Bool) throws -> Data? {
    let descriptor = open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
    if descriptor < 0 {
        if errno == ENOENT { return nil }
        throw InstallerFailure.system(errno)
    }
    let file = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
    defer { try? file.close() }
    var before = stat()
    guard fstat(descriptor, &before) == 0, before.st_mode & S_IFMT == S_IFREG,
          before.st_size >= 0, before.st_size <= limit,
          !owned || (before.st_uid == getuid() && before.st_mode & 0o022 == 0),
          try canonical(path) == path else {
        throw InstallerFailure.invalid("Invalid installer file.")
    }
    var bytes = Data()
    while bytes.count <= before.st_size {
        let next = try file.read(upToCount: min(1024 * 1024, Int(before.st_size) + 1 - bytes.count))
        guard let next, !next.isEmpty else { break }
        bytes.append(next)
    }
    guard let after = try fileInfo(path), sameFile(before, after), bytes.count == before.st_size,
          before.st_size == after.st_size,
          before.st_mtimespec.tv_sec == after.st_mtimespec.tv_sec,
          before.st_mtimespec.tv_nsec == after.st_mtimespec.tv_nsec,
          before.st_ctimespec.tv_sec == after.st_ctimespec.tv_sec,
          before.st_ctimespec.tv_nsec == after.st_ctimespec.tv_nsec else {
        throw InstallerFailure.invalid("An installer file changed while being read.")
    }
    return bytes
}

func syncDirectory(_ path: String) throws {
    let fd = open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
    guard fd >= 0 else { throw InstallerFailure.system(errno) }
    defer { Darwin.close(fd) }
    guard fsync(fd) == 0 else { throw InstallerFailure.system(errno) }
}

func retainBackup(_ data: Data, at destination: String) throws {
    let temporary = destination + "." + UUID().uuidString.lowercased() + ".pending"
    let descriptor = open(temporary, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0o600)
    guard descriptor >= 0 else { throw InstallerFailure.system(errno) }
    let file = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
    defer {
        try? file.close()
        unlink(temporary)
    }
    try file.write(contentsOf: data)
    try file.synchronize()
    if link(temporary, destination) != 0 && errno != EEXIST {
        throw InstallerFailure.system(errno)
    }
    guard try readInstallerFile(destination, limit: backupLimit, owned: true) == data else {
        throw InstallerFailure.invalid("The retained backup does not match the staged library.")
    }
    try syncDirectory(parentPath(destination))
}

func isTransferUUID(_ value: String) -> Bool {
    value == value.lowercased() && UUID(uuidString: value)?.uuidString.lowercased() == value
}

func isDigest(_ value: String) -> Bool {
    value.utf8.count == 64 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
}

struct LegacyProfile {
    let path: String
    let identity: stat
    let storage: [String: stat]

    private static let paths = [
        "IndexedDB", "IndexedDB/file__0.indexeddb.leveldb", "IndexedDB/file__0.indexeddb.blob",
        "Local Storage", "Local Storage/leveldb",
    ]

    private static func inspectStorage(_ profile: String) throws -> [String: stat] {
        var storage: [String: stat] = [:]
        for relative in paths {
            let path = installerPath(profile, relative)
            if try fileInfo(path) != nil {
                storage[path] = try requireDirectory(path, owner: getuid(), forbidden: 0o022)
            }
        }
        return storage
    }

    init(path: String, identity: stat) throws {
        self.path = path
        self.identity = identity
        storage = try Self.inspectStorage(path)
        let indexed = installerPath(path, Self.paths[1])
        let local = installerPath(path, Self.paths[4])
        let database = storage[indexed] != nil ? indexed : local
        guard storage[database] != nil,
              let marker = try fileInfo(installerPath(database, "CURRENT")),
              marker.st_mode & S_IFMT == S_IFREG, marker.st_uid == getuid(), marker.st_size > 0 else {
            throw InstallerFailure.invalid("The Electron profile has no complete database.")
        }
    }

    func requireCurrent() throws {
        try verifyDirectory(path, identity: identity, owner: getuid(), forbidden: 0o022)
        let observed = try Self.inspectStorage(path)
        guard observed.count == storage.count,
              storage.allSatisfy({ entry in observed[entry.key].map { sameFile(entry.value, $0) } == true }) else {
            throw InstallerFailure.invalid("The Electron storage changed while approval was pending.")
        }
    }
}
