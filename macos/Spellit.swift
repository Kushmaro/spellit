import Foundation
import Security

typealias Message = [String: Any]

enum Failure: String, Error {
    case invalid, keychain, missing, network
}

// Chrome starts one process per sendNativeMessage. Never log the input,
// return a secret to Chrome, or accept an endpoint from the caller.
func readExactly(_ count: Int) throws -> Data {
    var data = Data()
    while data.count < count {
        guard let part = try FileHandle.standardInput.read(upToCount: count - data.count),
              !part.isEmpty else { throw Failure.invalid }
        data.append(part)
    }
    return data
}

func readMessage() throws -> Message {
    let length = try readExactly(4).withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) }
    guard length > 0, length <= 128 * 1024,
          let message = try JSONSerialization.jsonObject(with: readExactly(Int(length))) as? Message
    else { throw Failure.invalid }
    return message
}

func reply(_ message: Message) {
    guard let json = try? JSONSerialization.data(withJSONObject: message),
          json.count < 1024 * 1024 else { return }
    var length = UInt32(json.count)
    var frame = Data(bytes: &length, count: 4)
    frame.append(json)
    FileHandle.standardOutput.write(frame)
}

struct Credential {
    let account: String
    var query: Message {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "com.kushmaro.spellit.openai",
         kSecAttrAccount as String: account,
         kSecAttrSynchronizable as String: false]
    }

    func read() throws -> Data {
        var search = query
        search[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(search as CFDictionary, &item)
        if status == errSecItemNotFound { throw Failure.missing }
        guard status == errSecSuccess, let bytes = item as? Data else { throw Failure.keychain }
        return bytes
    }

    func save(_ value: String) throws {
        guard !value.isEmpty, value.utf8.count <= 4096,
              value.utf8.allSatisfy({ (33...126).contains($0) }) else { throw Failure.invalid }
        let bytes = Data(value.utf8)
        var item = query
        item[kSecValueData as String] = bytes
        item[kSecAttrLabel as String] = "Spellit OpenAI API key"
        var status = SecItemAdd(item as CFDictionary, nil)
        if status == errSecDuplicateItem {
            status = SecItemUpdate(query as CFDictionary, [kSecValueData: bytes] as CFDictionary)
        }
        guard status == errSecSuccess, try read() == bytes else { throw Failure.keychain }
    }

    func forget() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure.keychain }
    }
}

final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

func proofread(_ body: Message, credential: Credential) async throws -> Message {
    guard let input = body["input"] as? String, input.utf16.count <= 4000,
          body["model"] as? String == "gpt-6-luna", body["store"] as? Bool == false,
          body["max_output_tokens"] as? Int == 6000,
          Set(body.keys).isSubset(of: ["model", "store", "input", "instructions", "reasoning", "text", "max_output_tokens"])
    else { throw Failure.invalid }
    let key = String(decoding: try credential.read(), as: UTF8.self)
    var request = URLRequest(url: URL(string: "https://api.openai.com/v1/responses")!)
    request.httpMethod = "POST"
    request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONSerialization.data(withJSONObject: body)
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForResource = 60
    let session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    guard let (data, response) = try? await session.data(for: request),
          let http = response as? HTTPURLResponse else { throw Failure.network }
    // OpenAI error bodies can include parts of the supplied API key.
    guard http.statusCode == 200 else { return ["status": http.statusCode] }
    guard let json = try? JSONSerialization.jsonObject(with: data) as? Message else { throw Failure.network }
    return ["status": 200, "data": json]
}

func handle(_ message: Message) async throws -> Message {
    guard CommandLine.arguments.count >= 2,
          CommandLine.arguments[1].range(of: #"^chrome-extension://[a-p]{32}/$"#, options: .regularExpression) != nil,
          let account = message["account"] as? String, let id = UUID(uuidString: account)
    else { throw Failure.invalid }
    let credential = Credential(account: id.uuidString)
    switch message["action"] as? String {
    case "save":
        guard let key = message["key"] as? String else { throw Failure.invalid }
        try credential.save(key)
    case "forget":
        try credential.forget()
    case "status":
        do { _ = try credential.read() } catch Failure.missing { return ["connected": false] }
        return ["connected": true]
    case "proofread":
        guard let body = message["body"] as? Message else { throw Failure.invalid }
        return try await proofread(body, credential: credential)
    default:
        throw Failure.invalid
    }
    return ["ok": true]
}

@main
struct Spellit {
    static func main() async {
        do {
            reply(try await handle(readMessage()))
        } catch let failure as Failure {
            reply(["error": failure.rawValue])
        } catch {
            reply(["error": "invalid"])
        }
    }
}
