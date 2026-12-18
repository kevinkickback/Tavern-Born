import Darwin
import Foundation

@main
struct InstallerProtocolCheck {
    static let challenge = "3573d68d-73e2-4000-9af2-bafcd0039297"
    static let ready = "TAVERN_BORN_HANDOFF_READY_V1 test "

    static func frame() -> Data {
        let input = FileHandle.standardInput
        let header = input.readData(ofLength: 4)
        precondition(header.count == 4)
        let length = header.reduce(0) { (size, byte) in (size << 8) | Int(byte) }
        precondition(length <= 512)
        return input.readData(ofLength: length)
    }

    static func fixture(_ mode: String) {
        precondition(frame() == Data("prepared".utf8))
        var info = stat()
        precondition(fstat(3, &info) == 0 && info.st_mode & S_IFMT == S_IFSOCK)
        let candidate = mode == "--bad-challenge" ? "invalid" : challenge
        FileHandle.standardOutput.write(Data((ready + candidate + "\n").utf8))
        precondition(frame() == Data("TAVERN_BORN_HANDOFF_GRANT_V1 \(challenge)".utf8))
        precondition(FileHandle.standardInput.readData(ofLength: 1).isEmpty)
        FileHandle.standardOutput.write(Data("committed\n".utf8))
    }

    static func main() throws {
        if CommandLine.arguments.count > 1 {
            fixture(CommandLine.arguments[1])
            return
        }
        signal(SIGPIPE, SIG_IGN)
        let (control, peer) = try InstallerSocket.pair()
        try withExtendedLifetime(peer) {
            let test = CommandLine.arguments[0]
            let request = Data("prepared".utf8)
            let home = NSHomeDirectory()
            var granted = false
            let committed = try receive(test, "--accept", request, home: home, source: control, ready: ready) {
                granted = true
            }
            precondition(granted && committed == "committed\n")

            do {
                _ = try receive(test, "--bad-challenge", request, home: home, source: control, ready: ready) {
                    preconditionFailure("A malformed challenge reached approval.")
                }
                preconditionFailure("A malformed challenge was accepted.")
            } catch InstallerFailure.invalid(_) {}

            do {
                _ = try receive(test, "--accept", request, home: home, source: control, ready: ready) {
                    throw InstallerFailure.canceled
                }
                preconditionFailure("The canceled transfer continued.")
            } catch InstallerFailure.canceled {}
        }
        print("Native installer protocol passed descriptor custody, validation, and cancellation.")
    }
}
