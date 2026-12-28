import Darwin
import Foundation

final class LocalSocket: Sendable {
    static let frameLimit = 512 * 1024
    private let fd: Int32
    private let writes = DispatchQueue(label: "omp.client.write", qos: .userInitiated)

    private static func check(_ url: URL, _ type: mode_t) throws -> stat {
        var attributes = stat()
        guard lstat(url.path, &attributes) == 0 else { throw ClientError.disconnected }
        guard attributes.st_mode & S_IFMT == type, attributes.st_uid == geteuid(),
              attributes.st_mode & 0o077 == 0 else { throw ClientError.unsafeProfile }
        return attributes
    }

    private static func credential(_ url: URL) throws -> String {
        let expected = try check(url, S_IFREG)
        let file = Darwin.open(url.path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK)
        guard file >= 0 else { throw ClientError.unsafeProfile }
        defer { Darwin.close(file) }
        var actual = stat()
        guard fstat(file, &actual) == 0, expected.st_dev == actual.st_dev, expected.st_ino == actual.st_ino,
              actual.st_nlink == 1, actual.st_size == 64, actual.st_mode & 0o077 == 0,
              actual.st_uid == geteuid() else { throw ClientError.unsafeProfile }
        var data = [UInt8](repeating: 0, count: 65)
        guard Darwin.read(file, &data, data.count) == 64 else { throw ClientError.unsafeProfile }
        data.removeLast()
        guard data.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
        else { throw ClientError.unsafeProfile }
        return String(decoding: data, as: UTF8.self)
    }

    static func open(root: URL) throws -> (LocalSocket, String) {
        guard root.isFileURL, let resolved = realpath(root.path, nil) else { throw ClientError.unsafeProfile }
        defer { free(resolved) }
        guard root.path == String(cString: resolved) else { throw ClientError.unsafeProfile }
        let bot = root.appendingPathComponent("bot")
        let endpoint = root.appendingPathComponent("server.sock")
        _ = try check(root, S_IFDIR)
        _ = try check(bot, S_IFDIR)
        let token = try credential(bot.appendingPathComponent("server.token"))
        let before = try check(endpoint, S_IFSOCK)
        let socket = try LocalSocket(path: endpoint.path)
        let after = try check(endpoint, S_IFSOCK)
        guard before.st_dev == after.st_dev, before.st_ino == after.st_ino else { throw ClientError.unsafeProfile }
        return (socket, token)
    }

    private init(path: String) throws {
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        let size = socklen_t(MemoryLayout<sockaddr_un>.size)
        address.sun_len = UInt8(size)
        let bytes = path.utf8CString.map(UInt8.init(bitPattern:))
        guard bytes.count <= MemoryLayout.size(ofValue: address.sun_path) else { throw ClientError.unsafeProfile }
        withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: bytes) }
        let handle = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
        guard handle >= 0 else { throw ClientError.disconnected }
        var yes: Int32 = 1
        var timeout = timeval(tv_sec: 5, tv_usec: 0)
        guard fcntl(handle, F_SETFD, FD_CLOEXEC) == 0,
              setsockopt(handle, SOL_SOCKET, SO_NOSIGPIPE, &yes, socklen_t(MemoryLayout.size(ofValue: yes))) == 0,
              setsockopt(handle, SOL_SOCKET, SO_SNDTIMEO, &timeout, socklen_t(MemoryLayout.size(ofValue: timeout))) == 0,
              withUnsafePointer(to: &address, { pointer in
                  pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.connect(handle, $0, size) }
              }) == 0 else {
            Darwin.close(handle)
            throw ClientError.disconnected
        }
        var uid: uid_t = 0
        var gid: gid_t = 0
        guard getpeereid(handle, &uid, &gid) == 0, uid == geteuid() else {
            Darwin.close(handle)
            throw ClientError.unsafeProfile
        }
        fd = handle
    }

    deinit { Darwin.close(fd) }
    func stop() { Darwin.shutdown(fd, SHUT_RDWR) }

    func send(_ bytes: Data, completion: @escaping @MainActor @Sendable (Bool) -> Void) {
        writes.async { [self] in
            let sent = bytes.withUnsafeBytes { buffer in
                var offset = 0
                while offset < buffer.count {
                    let n = Darwin.write(fd, buffer.baseAddress!.advanced(by: offset), buffer.count - offset)
                    if n < 0 && errno == EINTR { continue }
                    guard n > 0 else { return false }
                    offset += n
                }
                return true
            }
            DispatchQueue.main.async { completion(sent) }
        }
    }

    func read(_ receive: @escaping @MainActor @Sendable (Result<Data, ClientError>) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async { [self] in
            var pending = Data()
            var buffer = [UInt8](repeating: 0, count: 64 * 1024)
            while true {
                let count = Darwin.read(fd, &buffer, buffer.count)
                if count < 0 && errno == EINTR { continue }
                guard count > 0 else {
                    let error: ClientError = pending.isEmpty ? .disconnected : .invalidFrame
                    DispatchQueue.main.async { receive(.failure(error)) }
                    return
                }
                var start = 0
                while start < count {
                    let end = buffer[start..<count].firstIndex(of: 10) ?? count
                    guard pending.count + end - start < Self.frameLimit else {
                        DispatchQueue.main.async { receive(.failure(.invalidFrame)) }
                        return
                    }
                    pending.append(contentsOf: buffer[start..<end])
                    if end < count {
                        let line = pending
                        pending = Data()
                        DispatchQueue.main.sync { receive(.success(line)) }
                    }
                    start = end + 1
                }
            }
        }
    }
}
