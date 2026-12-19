import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GOOGLE_SCOPE,
  GOOGLE_SCOPES,
  DEV_PICKER_URL,
  OPENID_SCOPE,
  PICKER_API_KEY,
  PICKER_APP_ID,
  PICKER_URL,
  PROD_PICKER_URL,
  PRODUCT_NAME,
  REPO_URL,
  SITE_REQUEST_URL,
  ADD_SITE_URL,
  SITE_URL,
} from "@/config";

describe("config", () => {
  it("names the product", () => {
    expect(PRODUCT_NAME).toBe("Stillhunt");
  });
  it("has site and repo URLs", () => {
    expect(SITE_URL).toMatch(/^https:\/\//);
    expect(REPO_URL).toBe(
      "https://github.com/denis-osochenko/stillhunt-chrome",
    );
  });
  it("links the job site request form and the contributor guide", () => {
    expect(SITE_REQUEST_URL).toBe(
      `${REPO_URL}/issues/new?template=job_site_request.yml`,
    );
    expect(ADD_SITE_URL).toBe(
      `${REPO_URL}/blob/main/CONTRIBUTING.md#adding-a-job-site`,
    );
  });
  it("has the Google scope and Picker settings with defaults", () => {
    expect(GOOGLE_SCOPE).toBe("https://www.googleapis.com/auth/drive.file");
    expect(OPENID_SCOPE).toBe("openid");
    expect(GOOGLE_SCOPES).toEqual([OPENID_SCOPE, GOOGLE_SCOPE]);
    expect(typeof PICKER_URL).toBe("string");
    expect(PICKER_URL.length).toBeGreaterThan(0);
    expect(typeof PICKER_API_KEY).toBe("string");
    expect(typeof PICKER_APP_ID).toBe("string");
  });
});

describe("PICKER_URL default", () => {
  afterEach(() => vi.unstubAllEnvs());
  async function load(command: string, url: string) {
    vi.stubEnv("COMMAND", command);
    vi.stubEnv("WXT_PICKER_URL", url);
    vi.resetModules();
    return (await import("@/config")).PICKER_URL;
  }
  it("is the published page in a build", async () => {
    expect(await load("build", "")).toBe(PROD_PICKER_URL);
  });
  it("is localhost in dev", async () => {
    expect(await load("serve", "")).toBe(DEV_PICKER_URL);
  });
  it("lets an explicit value win", async () => {
    expect(await load("build", "https://p.example/")).toBe(
      "https://p.example/",
    );
  });
});
