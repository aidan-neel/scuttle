import Foundation
import Testing
@testable import ScuttleCore

struct PhotoAttachmentTests {
    @Test func imageOnlyTurnUsesMultipartAndSendsTheUploadedReference() async throws {
        let bytes = Data([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
        let client = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: "fixture",
            transport: MockTransport { request in
                #expect(request.url?.path == "/api/attachments")
                #expect(request.httpMethod == "POST")
                #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer fixture")
                #expect(request.value(forHTTPHeaderField: "Content-Type")?.hasPrefix("multipart/form-data; boundary=") == true)
                let body = try #require(request.httpBody)
                #expect(body.range(of: bytes) != nil)
                #expect(body.range(of: Data("name=\"file\"".utf8)) != nil)
                let json = """
                {"id":"photo-1","kind":"image","name":"photo.jpg","mimeType":"image/jpeg","sizeBytes":8,"url":"/api/attachments/photo-1"}
                """
                return HTTPResponseData(statusCode: 201, data: Data(json.utf8))
            })

        let uploaded = try await client.uploadPhoto(PhotoUpload(data: bytes, format: .jpeg))
        let turn = SendTurnPayload(prompt: "", attachments: [uploaded])
        let body = try JSONEncoder().encode(turn)
        let object = try #require(JSONSerialization.jsonObject(with: body) as? [String: Any])
        #expect(object["prompt"] as? String == "")
        #expect((object["attachments"] as? [[String: Any]])?.first?["id"] as? String == "photo-1")
        #expect(object["content"] == nil)
    }
}
