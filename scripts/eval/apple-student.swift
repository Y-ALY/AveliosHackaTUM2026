import Foundation
import FoundationModels

// One request per line keeps Swift startup outside the interview timings.
struct Request: Decodable {
    let instructions: String
    let prompt: String
    let seed: UInt64
}

let schema = try GenerationSchema(root: .init(name: "InterviewerQuestion", properties: [
    .init(name: "question", description: "The entire student's spoken turn in the requested style, including any reflection and a follow-up question ending with a question mark.",
          schema: .init(type: String.self))
]), dependencies: [])

while let line = readLine() {
    let output: [String: String]
    do {
        let request = try JSONDecoder().decode(Request.self, from: Data(line.utf8))
        let model = SystemLanguageModel.default
        guard case .available = model.availability else {
            throw NSError(domain: "Apple model unavailable: \(model.availability)", code: 1)
        }
        let session = LanguageModelSession(model: model, instructions: request.instructions)
        let options = GenerationOptions(sampling: .random(top: 12, seed: request.seed),
                                        maximumResponseTokens: 110)
        let line = try await session.respond(to: request.prompt, schema: schema, options: options)
        output = ["text": try line.content.value(String.self, forProperty: "question")]
    } catch {
        output = ["error": String(describing: error)]
    }
    let data = try JSONEncoder().encode(output)
    FileHandle.standardOutput.write(data + Data([10]))
}
