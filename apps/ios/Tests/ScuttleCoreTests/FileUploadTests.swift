import Foundation
import Testing
@testable import ScuttleCore

struct FileUploadTests {
    @Test func sendsBinaryMultipartAndRollsBackOnlyConfirmedUploadsOnFailure() async throws {
        actor Recorder {
            var methods: [String] = []
            func record(_ method: String) { methods.append(method) }
        }

        let recorder = Recorder()
        let bytes = Data([0, 255, 42])
        let file = AttachmentUpload(data: bytes, name: "a.pdf", mimeType: "application/pdf")
        let client = EnvironmentClient(baseURL: "https://example.invalid", authToken: "fixture", transport: MockTransport { request in
            await recorder.record(request.httpMethod ?? "")
            if request.httpMethod == "DELETE" {
                #expect(request.url?.path == "/api/attachments/doc")
                return HTTPResponseData(statusCode: 204, data: Data())
            }

            let body = try #require(request.httpBody)
            if body.range(of: bytes) == nil { return HTTPResponseData(statusCode: 413, data: Data()) }
            #expect(request.httpMethod == "POST")
            #expect(request.url?.path == "/api/attachments")
            #expect(body.range(of: Data("name=\"file\"; filename=\"a.pdf\"\r\nContent-Type: application/pdf\r\n\r\n".utf8)) != nil)
            let json = #"{"id":"doc","kind":"file","name":"a.pdf","mimeType":"application/pdf","sizeBytes":3}"#
            return HTTPResponseData(statusCode: 201, data: Data(json.utf8))
        })

        let photo = AttachmentUpload(data: Data([1]), format: .jpeg)
        await #expect(throws: APIError.self) { try await client.uploadAttachments([file, photo]) }
        #expect(await recorder.methods == ["POST", "POST", "DELETE"])
    }

    @Test func rejectsEmptyOversizedAndUnsafeUploadsBeforeSending() async {
        let client = EnvironmentClient(baseURL: "https://example.invalid", authToken: nil, transport: MockTransport { _ in
            Issue.record("Invalid upload reached transport")
            return HTTPResponseData(statusCode: 500, data: Data())
        })

        for file in [
            AttachmentUpload(data: Data(), format: .jpeg),
            AttachmentUpload(data: Data(count: 20 * 1024 * 1024 + 1), name: "big", mimeType: "text/plain"),
            AttachmentUpload(data: Data([1]), name: "bad\r\nheader", mimeType: "text/plain"),
            AttachmentUpload(data: Data([1]), name: "file", mimeType: "text/plain\r\nbad")
        ] {
            await #expect(throws: APIError.self) { try await client.uploadFile(file) }
        }
    }

    @Test func fetchesOnlyValidatedAuthenticatedAttachmentAndLocalImageRoutes() async throws {
        let client = EnvironmentClient(baseURL: "https://example.invalid", authToken: "token", transport: MockTransport { request in
            #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer token")
            #expect(request.httpMethod == "GET")
            return HTTPResponseData(statusCode: 200, data: Data((request.url?.absoluteString ?? "").utf8))
        })

        let file = try await client.attachmentData("a-1")
        #expect(String(decoding: file, as: UTF8.self) == "https://example.invalid/api/attachments/a-1")
        let path = "/api/threads/t/local-image?path=foo%20bar.png"
        let image = try await client.localImageData(path)
        #expect(String(decoding: image, as: UTF8.self) == "https://example.invalid" + path)

        await #expect(throws: APIError.self) { try await client.attachmentData("../settings") }
        await #expect(throws: APIError.self) { try await client.localImageData("//example.org/image") }
    }
}
