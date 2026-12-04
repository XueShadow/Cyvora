import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { readLimitedJson, RequestBodyError } from "@/lib/admin/request-body";

describe("readLimitedJson", () => {
  it("parses a bounded JSON request body", async () => {
    const request = new NextRequest("https://admin.example.test/api", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "review" }),
    });

    await expect(readLimitedJson(request, 128)).resolves.toEqual({ action: "review" });
  });

  it("rejects oversized declared bodies before parsing", async () => {
    const request = new NextRequest("https://admin.example.test/api", {
      method: "POST",
      headers: { "content-length": "512" },
      body: "{}",
    });

    await expect(readLimitedJson(request, 128)).rejects.toMatchObject({
      name: "RequestBodyError",
      status: 413,
    } satisfies Partial<RequestBodyError>);
  });

  it("rejects malformed JSON", async () => {
    const request = new NextRequest("https://admin.example.test/api", {
      method: "POST",
      body: "{",
    });

    await expect(readLimitedJson(request, 128)).rejects.toMatchObject({ status: 400 });
  });
});
