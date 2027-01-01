import CryptoKit
import Darwin
import Foundation
import OmpClient

struct ServiceLaunch: Sendable {
    let root: URL
    let workspace: URL
    let branch: String
    let defaults: DesktopDefaults
    private let profiles: URL
    private var contents: URL { Bundle.main.bundleURL.appendingPathComponent("Contents") }
    var assets: URL { contents.appendingPathComponent("Resources/desktop") }

    static func current(_ args: [String] = Array(CommandLine.arguments.dropFirst()),
                        environment env: [String: String] = ProcessInfo.processInfo.environment) throws -> ServiceLaunch {
        guard let path = env["HOME"] else { throw ClientError.unsafeProfile }
        let home = try directory(path)
        if args.isEmpty { return try local(home: home) }
        guard args.count == 2, args[0] == "--workspace" else { throw ClientError.unsafeProfile }
        return try local(home: home, workspace: directory(args[1]))
    }

    private static func local(home: URL, workspace: URL? = nil) throws -> ServiceLaunch {
        let name = workspace.map(profileName) ?? "default"
        let support = home.appendingPathComponent("Library/Application Support/omp-bot")
        let location = fitsSocket(support.appendingPathComponent(name)) ? support : home.appendingPathComponent(".omp-bot")
        let base = try privateDirectory(location)
        let root = try privateDirectory(base.appendingPathComponent(name))
        let space = try workspace ?? privateDirectory(root.appendingPathComponent("workspace"))
        return try ServiceLaunch(root: root, workspace: space, profiles: base)
    }

    private static func profileName(_ workspace: URL) -> String {
        SHA256.hash(data: Data(workspace.path.utf8)).prefix(12).map { String(format: "%02x", $0) }.joined()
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

    init(root: URL, workspace: URL, profiles: URL? = nil) throws {
        var st = stat()
        guard Self.fitsSocket(root),
              lstat(root.path, &st) == 0, st.st_uid == geteuid(), st.st_mode & 0o077 == 0,
              try Self.directory(root.path).path == root.path,
              workspace.path != "/", !Self.insideBundle(workspace),
              try Self.directory(workspace.path).path == workspace.path else { throw ClientError.unsafeProfile }
        for name in ["home", "tmp", "bot", "agent", "daemon"] {
            _ = try Self.privateDirectory(root.appendingPathComponent(name))
        }
        self.root = root
        self.workspace = workspace
        self.profiles = profiles ?? root
        self.defaults = DesktopDefaults(root: root)
        self.branch = Self.gitBranch(in: workspace)
    }

    func selectingWorkspace(_ url: URL) throws -> ServiceLaunch {
        guard url.isFileURL, url.host?.isEmpty != false, try Self.directory(url.path).path == url.path,
              try Self.directory(profiles.path).path == profiles.path,
              !Self.insideBundle(url) else { throw ClientError.unsafeProfile }
        if url.path == workspace.path { return self }
        let location = profiles.appendingPathComponent(Self.profileName(url), isDirectory: true)
        let safeDescendant = url.path.hasPrefix(workspace.path + "/")
        guard Self.fitsSocket(location), !location.path.hasPrefix(url.path + "/"), location.path != url.path,
              !url.path.hasPrefix(profiles.path + "/") || safeDescendant else {
            throw ClientError.unsafeProfile
        }
        let selected = try Self.privateDirectory(location)
        guard selected.path == location.path else { throw ClientError.unsafeProfile }
        return try ServiceLaunch(root: selected, workspace: url, profiles: profiles)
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
        let arguments = ["--no-env-file", "--no-install", "--config=" + sdk + "/bunfig.toml",
                         contents.path + "/Resources/service/host/" + entry.rawValue + ".ts"]
        let env = [
            "PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "LANG": "en_US.UTF-8",
            "HOME": home, "USERPROFILE": home, "TEMP": tmp, "TMP": tmp, "TMPDIR": tmp, "BUN_TMPDIR": tmp,
            "OMP_BOT_HOME": root.path + "/bot", "PI_CODING_AGENT_DIR": root.path + "/agent",
            "OMP_DAEMON_DIR": root.path + "/daemon", "BUN_CONFIG_NO_INSTALL": "1",
            "BUN_INSTALL_CACHE_DIR": tmp + "/cache", "BUN_RUNTIME_TRANSPILER_CACHE_PATH": "0",
            "XDG_CACHE_HOME": home + "/.cache", "XDG_CONFIG_HOME": home + "/.config", "XDG_DATA_HOME": home + "/.data",
            "V5_ROOT": root.path, "V5_WORKSPACE": workspace.path, "V5_SDK_ROOT": sdk
        ]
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
        guard var latest = try? persisted() else { return }
        latest[key] = value
        try? publish(latest)
    }

    private func persisted() throws -> [String: Any] {
        var st = stat()
        if lstat(file.path, &st) != 0 {
            guard errno == ENOENT else { throw ClientError.unsafeProfile }
            return [:]
        }
        guard let data = localFile(file, limit: 1_048_576),
              let latest = try PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any]
        else { throw ClientError.unsafeProfile }
        return latest
    }

    private func publish(_ latest: [String: Any]) throws {
        let data = try PropertyListSerialization.data(fromPropertyList: latest, format: .binary, options: 0)
        guard data.count <= 1_048_576 else { throw ClientError.unsafeProfile }
        try data.write(to: file, options: .atomic)
        values = latest
    }

    private func options(_ source: [String: Any]) throws -> DesktopOptions {
        var snapshot = DesktopOptions()
        func decode<T: Decodable>(_ key: String, into value: inout T) throws {
            guard let stored = source[key] else { return }
            guard let bytes = stored as? Data else { throw ClientError.unsafeProfile }
            value = try JSONDecoder().decode(T.self, from: bytes)
        }
        try decode(DesktopTheme.preferenceKey, into: &snapshot.theme)
        try decode(DesktopControls.preferenceKey, into: &snapshot.controls)
        guard snapshot.controls.valid else { throw ClientError.unsafeProfile }
        return snapshot
    }

    func reloadOptions() throws -> DesktopOptions? {
        let latest = try persisted()
        let fresh = try options(latest)
        values = latest
        return fresh
    }

    func editPreferences() throws -> Draft { Draft(self, try options(persisted())) }

    @MainActor
    final class Draft {
        private let store: DesktopDefaults
        private(set) var current: DesktopOptions
        var preview: DesktopOptions

        fileprivate init(_ store: DesktopDefaults, _ saved: DesktopOptions) {
            self.store = store
            current = saved
            preview = saved
        }

        func cancel() { preview = current }

        func apply() throws {
            guard preview.controls.valid else { throw ClientError.invalidFrame }
            var latest = try store.persisted()
            guard try store.options(latest) == current else { throw ClientError.staleSelection }
            let encoder = JSONEncoder()
            preview.theme.version = DesktopTheme.currentVersion
            latest[DesktopTheme.preferenceKey] = try encoder.encode(preview.theme)
            latest[DesktopControls.preferenceKey] = try encoder.encode(preview.controls)
            try store.publish(latest)
            current = preview
        }
    }
}
