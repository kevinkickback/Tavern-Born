import Darwin
import Foundation

enum InstallerFailure: Error {
    case invalid(String)
    case system(Int32)
    case status(String, Int32)
    case timeout(String)
    case canceled
}

/// The reader and the Rust receiver share a bidirectional control socket.
/// Each inheriting process keeps it alive until its part of the transaction ends.
final class InstallerSocket {
    let fd: Int32
    private var buffer = Data()

    private init(_ fd: Int32) { self.fd = fd }
    deinit { Darwin.close(fd) }

    static func pair() throws -> (InstallerSocket, InstallerSocket) {
        var descriptors = [Int32](repeating: -1, count: 2)
        guard socketpair(AF_UNIX, SOCK_STREAM, 0, &descriptors) == 0 else {
            throw InstallerFailure.system(errno)
        }
        defer { descriptors.forEach { Darwin.close($0) } }
        func duplicate(_ index: Int) throws -> InstallerSocket {
            // Leave the child's standard streams and the receiver's fd 3 free.
            let fd = fcntl(descriptors[index], F_DUPFD_CLOEXEC, 4)
            guard fd >= 0 else { throw InstallerFailure.system(errno) }
            return InstallerSocket(fd)
        }
        return (try duplicate(0), try duplicate(1))
    }

    func requireQuiet() throws {
        var item = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
        guard poll(&item, 1, 0) == 0 else {
            throw InstallerFailure.invalid("The Electron source lock is unavailable.")
        }
    }

    func finishWriting() { shutdown(fd, SHUT_WR) }

    private func wait(_ event: Int32, deadline: DispatchTime) throws {
        var item = pollfd(fd: fd, events: Int16(event), revents: 0)
        while true {
            let now = DispatchTime.now().uptimeNanoseconds
            guard now < deadline.uptimeNanoseconds else { throw InstallerFailure.timeout("transfer") }
            let milliseconds = Int32(clamping: (deadline.uptimeNanoseconds - now + 999_999) / 1_000_000)
            let result = poll(&item, 1, milliseconds)
            if result > 0 { return }
            if result == 0 { throw InstallerFailure.timeout("transfer") }
            if errno != EINTR { throw InstallerFailure.system(errno) }
        }
    }

    func write(_ data: Data, deadline: DispatchTime) throws {
        try data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
            guard let base = bytes.baseAddress else { return }
            var offset = 0
            while offset < bytes.count {
                try wait(POLLOUT, deadline: deadline)
                let count = send(fd, base + offset, bytes.count - offset, MSG_DONTWAIT)
                if count > 0 { offset += count }
                else if count == 0 || (errno != EINTR && errno != EAGAIN) {
                    throw InstallerFailure.system(errno)
                }
            }
        }
    }

    func frame(_ data: Data, deadline: DispatchTime) throws {
        guard let length = UInt32(exactly: data.count) else {
            throw InstallerFailure.invalid("The library transfer is oversized.")
        }
        var size = length.bigEndian
        try write(withUnsafeBytes(of: &size) { Data($0) }, deadline: deadline)
        try write(data, deadline: deadline)
    }

    private func read(deadline: DispatchTime) throws -> Data {
        var bytes = [UInt8](repeating: 0, count: 4096)
        let capacity = bytes.count
        while true {
            try wait(POLLIN, deadline: deadline)
            let count = recv(fd, &bytes, capacity, MSG_DONTWAIT)
            if count >= 0 { return Data(bytes.prefix(count)) }
            if errno != EINTR && errno != EAGAIN { throw InstallerFailure.system(errno) }
        }
    }

    func line(limit: Int, deadline: DispatchTime) throws -> Data {
        while true {
            if let newline = buffer.firstIndex(of: 10) {
                let count = buffer.distance(from: buffer.startIndex, to: newline) + 1
                guard count <= limit else { break }
                let line = Data(buffer.prefix(count))
                buffer.removeFirst(count)
                return line
            }
            guard buffer.count < limit else { break }
            let next = try read(deadline: deadline)
            guard !next.isEmpty else { break }
            buffer.append(next)
        }
        throw InstallerFailure.invalid("Incomplete or oversized transfer receipt.")
    }

    func requireNoBufferedOutput() throws {
        guard buffer.isEmpty else {
            throw InstallerFailure.invalid("Unexpected output before the transfer grant.")
        }
    }

    func output(limit: Int, deadline: DispatchTime) throws -> Data {
        var data = buffer
        buffer.removeAll()
        while true {
            let next = try read(deadline: deadline)
            guard data.count + next.count <= limit else {
                throw InstallerFailure.invalid("Oversized installer subprocess output.")
            }
            if next.isEmpty { return data }
            data.append(next)
        }
    }
}

final class InstallerProcess {
    let channel: InstallerSocket
    let deadline: DispatchTime
    let operation: String
    private let pid: pid_t
    private var finished = false

    init(
        _ executable: String, _ arguments: [String], timeout: Int, home: String,
        source: InstallerSocket? = nil, standardInput: InstallerSocket? = nil
    ) throws {
        operation = URL(fileURLWithPath: executable).lastPathComponent
        deadline = .now() + .seconds(timeout)
        let (channel, child) = try InstallerSocket.pair()
        self.channel = channel
        var actions: posix_spawn_file_actions_t?
        var attributes: posix_spawnattr_t?
        try Self.check(posix_spawn_file_actions_init(&actions))
        defer { posix_spawn_file_actions_destroy(&actions) }
        try Self.check(posix_spawnattr_init(&attributes))
        defer { posix_spawnattr_destroy(&attributes) }
        try Self.check(posix_spawn_file_actions_adddup2(&actions, (standardInput ?? child).fd, STDIN_FILENO))
        try Self.check(posix_spawn_file_actions_adddup2(&actions, child.fd, STDOUT_FILENO))
        try Self.check(posix_spawn_file_actions_addinherit_np(&actions, STDERR_FILENO))
        if let source {
            try Self.check(posix_spawn_file_actions_adddup2(&actions, source.fd, 3))
        }
        try Self.check(posix_spawnattr_setflags(
            &attributes, Int16(POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_CLOEXEC_DEFAULT)
        ))
        try Self.check(posix_spawnattr_setpgroup(&attributes, 0))
        let env = [
            "HOME=\(home)", "PATH=/usr/bin:/bin:/usr/sbin:/sbin", "LC_ALL=C",
            "TMPDIR=\(FileManager.default.temporaryDirectory.path)",
        ]
        var argv = ([executable] + arguments).map { strdup($0) } + [nil]
        var envp = env.map { strdup($0) } + [nil]
        defer {
            argv.forEach { free($0) }
            envp.forEach { free($0) }
        }
        guard argv.dropLast().allSatisfy({ $0 != nil }), envp.dropLast().allSatisfy({ $0 != nil }) else {
            throw InstallerFailure.system(ENOMEM)
        }
        var pid: pid_t = 0
        try Self.check(posix_spawn(&pid, executable, &actions, &attributes, &argv, &envp))
        self.pid = pid
    }

    private static func check(_ result: Int32) throws {
        guard result == 0 else { throw InstallerFailure.system(result) }
    }

    deinit {
        if !finished {
            kill(-pid, SIGKILL)
            var status: Int32 = 0
            while waitpid(pid, &status, 0) == -1 && errno == EINTR {}
        }
    }

    func finish(limit: Int) throws -> Data {
        let data = try channel.output(limit: limit, deadline: deadline)
        var status: Int32 = 0
        while true {
            let result = waitpid(pid, &status, WNOHANG)
            if result == pid {
                finished = true
                guard status == 0 else { throw InstallerFailure.status(operation, status) }
                return data
            }
            if result == -1 && errno != EINTR { throw InstallerFailure.system(errno) }
            guard DispatchTime.now() < deadline else { throw InstallerFailure.timeout(operation) }
            usleep(10_000)
        }
    }
}
