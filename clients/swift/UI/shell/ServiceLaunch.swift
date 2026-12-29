import CryptoKit
import Darwin
import Foundation
import OmpClient

struct ServiceLaunch: Sendable {
    let root: URL
    let workspace: URL
    let branch: String
    let defaults: DesktopDefaults
    enum Mode: Equatable, Sendable { case browse, loopback(UInt16), kimi, kimiPro }
    let mode: Mode
    private var contents: URL { Bundle.main.bundleURL.appendingPathComponent("Contents") }
    var assets: URL { contents.appendingPathComponent("Resources/desktop") }

    static func current() throws -> ServiceLaunch {
        let args = Array(CommandLine.arguments.dropFirst())
        let env = ProcessInfo.processInfo.environment
        if args == ["--loopback"] {
            guard let root = env["V5_ROOT"], let path = env["V5_WORKSPACE"],
                  let port = UInt16(env["V5_MODEL_PORT"] ?? ""), port != 0 else { throw ClientError.unsafeProfile }
            return try ServiceLaunch(root: directory(root), workspace: directory(path), mode: .loopback(port))
        }
        guard let path = env["HOME"] else { throw ClientError.unsafeProfile }
        let home = try directory(path)
        if args == ["--kimi-pro"] {
            guard home.path.hasPrefix("/private/tmp/") || home.path.hasPrefix("/private/var/folders/")
            else { throw ClientError.unsafeProfile }
            return try local(home: home, project: nil, kimiMode: .kimiPro)
        }
        let project: URL?
        if args.isEmpty {
            let cwd = try directory(FileManager.default.currentDirectoryPath)
            project = cwd.path == "/" || cwd == home || insideBundle(cwd) ? nil : cwd
        } else {
            guard args.count == 2, args[0] == "--workspace" else { throw ClientError.unsafeProfile }
            project = try directory(args[1])
        }
        return try local(home: home, project: project)
    }

    static func local(home: URL, project: URL?, kimiMode: Mode = .kimi) throws -> ServiceLaunch {
        func location(_ name: String) -> URL {
            let support = home.appendingPathComponent("Library/Application Support/omp-bot")
            return fitsSocket(support.appendingPathComponent(name)) ? support : home.appendingPathComponent(".omp-bot")
        }
        let personal = location("kimi").appendingPathComponent("kimi", isDirectory: true)
        var st = stat()
        if project == nil && lstat(personal.path, &st) == 0 {
            let base = try privateDirectory(personal.deletingLastPathComponent())
            let root = try privateDirectory(base.appendingPathComponent("kimi"))
            guard root.path == personal.path else { throw ClientError.unsafeProfile }
            let space = try privateDirectory(root.appendingPathComponent("workspace"))
            return try ServiceLaunch(root: root, workspace: space, mode: kimiMode)
        }
        guard kimiMode == .kimi else { throw ClientError.unsafeProfile }
        let standard = try? directory(location("default").appendingPathComponent("default/workspace").path)
        let external = project == standard ? nil : project
        let name = external.map {
            SHA256.hash(data: Data($0.path.utf8)).prefix(12).map { String(format: "%02x", $0) }.joined()
        } ?? "default"
        let base = try privateDirectory(location(name))
        let root = try privateDirectory(base.appendingPathComponent(name))
        let workspace = try external ?? privateDirectory(root.appendingPathComponent("workspace"))
        return try ServiceLaunch(root: root, workspace: workspace, mode: .browse)
    }

    static func directory(_ path: String) throws -> URL {
        var st = stat()
        guard path.hasPrefix("/"), lstat(path, &st) == 0, st.st_mode & S_IFMT == S_IFDIR,
              let resolved = realpath(path, nil) else { throw ClientError.unsafeProfile }
        defer { free(resolved) }
        return URL(fileURLWithPath: String(cString: resolved), isDirectory: true)
    }

    private static func privateDirectory(_ url: URL) throws -> URL {
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        var st = stat()
        guard lstat(url.path, &st) == 0, st.st_uid == geteuid(), st.st_mode & 0o077 == 0
        else { throw ClientError.unsafeProfile }
        return try directory(url.path)
    }

    private static func insideBundle(_ url: URL) -> Bool {
        let path = Bundle.main.bundleURL.path
        return url.path == path || url.path.hasPrefix(path + "/")
    }

    private static func fitsSocket(_ root: URL) -> Bool {
        root.path.utf8.count + "/server.sock".utf8.count <= 102
    }

    init(root: URL, workspace: URL, mode: Mode) throws {
        var st = stat()
        guard Self.fitsSocket(root),
              lstat(root.path, &st) == 0, st.st_uid == geteuid(), st.st_mode & 0o077 == 0,
              try Self.directory(root.path).path == root.path,
              workspace.path != "/", !Self.insideBundle(workspace),
              try Self.directory(workspace.path).path == workspace.path else { throw ClientError.unsafeProfile }
        if case .loopback(let port) = mode {
            guard port > 0, root.path.hasPrefix("/private/tmp/") || root.path.hasPrefix("/private/var/folders/")
            else { throw ClientError.unsafeProfile }
        }
        for name in ["home", "tmp", "bot", "agent", "daemon"] {
            _ = try Self.privateDirectory(root.appendingPathComponent(name))
        }
        self.root = root
        self.workspace = workspace
        self.mode = mode
        self.defaults = DesktopDefaults(root: root)
        self.branch = Self.gitBranch(in: workspace)
    }

    private static func gitBranch(in workspace: URL) -> String {
        func line(_ url: URL) -> String? {
            guard let data = localFile(url, limit: 4096),
                  let value = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .newlines),
                  !value.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains)
            else { return nil }
            return value
        }
        let git = workspace.appendingPathComponent(".git")
        var folder = git
        if let pointer = line(git), pointer.hasPrefix("gitdir: ") {
            let target = URL(fileURLWithPath: String(pointer.dropFirst(8)), relativeTo: workspace).path
            guard let resolved = try? directory(target),
                  resolved.deletingLastPathComponent().path.hasSuffix("/.git/worktrees"),
                  line(resolved.appendingPathComponent("gitdir")) == git.path else { return "无分支" }
            folder = resolved
        }
        guard let checked = try? directory(folder.path),
              let head = line(checked.appendingPathComponent("HEAD")) else { return "无分支" }
        let prefix = "ref: refs/heads/"
        if head.hasPrefix(prefix), head.count > prefix.count { return String(head.dropFirst(prefix.count)) }
        return [40, 64].contains(head.count) && head.allSatisfy(\.isHexDigit) ? "已分离" : "无分支"
    }

    enum Entry: String { case main, selftest }

    func child(_ entry: Entry) throws -> ServiceChild {
        let home = root.path + "/home"
        let tmp = root.path + "/tmp"
        let sdk = contents.path + "/Resources/sdk"
        let process = Process()
        process.executableURL = contents.appendingPathComponent("Helpers/bun")
        process.currentDirectoryURL = root.appendingPathComponent("home")
        var arguments = ["--no-env-file", "--no-install", "--config=" + sdk + "/bunfig.toml",
                         contents.path + "/Resources/service/host/" + entry.rawValue + ".ts"]
        var env = [
            "PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "LANG": "en_US.UTF-8",
            "HOME": home, "USERPROFILE": home, "TEMP": tmp, "TMP": tmp, "TMPDIR": tmp, "BUN_TMPDIR": tmp,
            "OMP_BOT_HOME": root.path + "/bot", "PI_CODING_AGENT_DIR": root.path + "/agent",
            "OMP_DAEMON_DIR": root.path + "/daemon", "BUN_CONFIG_NO_INSTALL": "1",
            "BUN_INSTALL_CACHE_DIR": tmp + "/cache", "BUN_RUNTIME_TRANSPILER_CACHE_PATH": "0",
            "XDG_CACHE_HOME": home + "/.cache", "XDG_CONFIG_HOME": home + "/.config", "XDG_DATA_HOME": home + "/.data",
            "V5_ROOT": root.path, "V5_WORKSPACE": workspace.path, "V5_SDK_ROOT": sdk
        ]
        switch mode {
        case .browse: break
        case .loopback(let port):
            arguments.append("--loopback")
            env["V5_MODEL_PORT"] = String(port)
        case .kimi, .kimiPro:
            guard entry == .main else { throw ClientError.unsafeProfile }
            arguments.append(mode == .kimiPro ? "--kimi-pro" : "--kimi")
        }
        process.environment = env
        process.arguments = arguments
        return try ServiceChild(process)
    }

    func start() async throws {
        struct Ready: Decodable { let version: Int; let epoch: Int }
        try await Task.detached {
            let host = try child(.main)
            try host.finish()
            let response = try host.read(Ready.self)
            guard response.version == 1, response.epoch > 0 else { throw ClientError.incompatible }
        }.value
    }
}

final class ServiceChild {
    private let process: Process
    private let input = Pipe()
    private let output = Pipe()
    private let exited = DispatchSemaphore(value: 0)

    init(_ process: Process) throws {
        self.process = process
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        process.terminationHandler = { [exited] _ in exited.signal() }
        try process.run()
    }

    func read<T: Decodable>(_ type: T.Type) throws -> T {
        let handle = output.fileHandleForReading
        var source = pollfd(fd: handle.fileDescriptor, events: Int16(POLLIN), revents: 0)
        guard poll(&source, 1, 10_000) > 0 else { throw ClientError.timeout }
        var bytes = [UInt8](repeating: 0, count: 4096)
        let count = Darwin.read(handle.fileDescriptor, &bytes, bytes.count)
        guard count > 0, count < bytes.count, bytes[count - 1] == 10 else { throw ClientError.invalidFrame }
        return try JSONDecoder().decode(type, from: Data(bytes.prefix(count)))
    }

    func finish() throws {
        try input.fileHandleForWriting.close()
        if exited.wait(timeout: .now() + 12) == .timedOut {
            if process.isRunning { kill(process.processIdentifier, SIGKILL) }
            throw ClientError.timeout
        }
        guard process.terminationReason == .exit, process.terminationStatus == 0
        else { throw ClientError.service("service_start_failed") }
    }
}

private func localFile(_ url: URL, limit: Int) -> Data? {
    let fd = Darwin.open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
    guard fd >= 0 else { return nil }
    let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    var st = stat()
    guard fstat(fd, &st) == 0, st.st_mode & S_IFMT == S_IFREG, st.st_size <= limit,
          st.st_uid == geteuid(), st.st_nlink == 1 else { return nil }
    return try? file.read(upToCount: limit)
}

@MainActor
final class DesktopDefaults {
    private let file: URL
    private lazy var values: [String: Any] = {
        guard let data = localFile(file, limit: 1_048_576),
              let values = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any]
        else { return [:] }
        return values
    }()

    nonisolated init(root: URL) { file = root.appendingPathComponent("desktop.plist") }
    func string(forKey key: String) -> String? { values[key] as? String }
    func data(forKey key: String) -> Data? { values[key] as? Data }
    func removeObject(forKey key: String) { set(nil, forKey: key) }
    func set(_ value: Any?, forKey key: String) {
        values[key] = value
        guard let data = try? PropertyListSerialization.data(fromPropertyList: values, format: .binary, options: 0)
        else { return }
        try? data.write(to: file, options: .atomic)
    }
}
