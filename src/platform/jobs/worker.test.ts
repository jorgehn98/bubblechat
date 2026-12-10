import { describe, expect, it } from "vitest";

import { InvalidRecordError } from "@/platform/events/codes";

import { sendJob } from "./worker";

describe("sendJob payload", () => {
  it("rejects personal data before touching the queue", async () => {
    await expect(sendJob("knowledge.ingest", { documentId: "doc_1", email: "ana@example.com" })).rejects.toThrow(
      InvalidRecordError,
    );
  });
});