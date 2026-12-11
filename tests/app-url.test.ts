import { afterEach, describe, expect, it } from "vitest";
import { appUrl, appUrlIsLocal } from "@/lib/format";

const saved = { APP_URL: process.env.APP_URL, BASE_PATH: process.env.BASE_PATH, NEXT_PUBLIC_BASE_PATH: process.env.NEXT_PUBLIC_BASE_PATH };
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("appUrl", () => {
  it("adds BASE_PATH when APP_URL leaves it off, and not twice", () => {
    process.env.BASE_PATH = "/intergroup";
    process.env.APP_URL = "https://ls-l.work";
    expect(appUrl("/auth/verify?token=x")).toBe("https://ls-l.work/intergroup/auth/verify?token=x");
    process.env.APP_URL = "https://ls-l.work/intergroup/";
    expect(appUrl("/submit")).toBe("https://ls-l.work/intergroup/submit");
  });

  it("knows a localhost APP_URL is local", () => {
    process.env.APP_URL = "http://localhost:3100";
    expect(appUrlIsLocal()).toBe(true);
    process.env.APP_URL = "https://ls-l.work/intergroup";
    expect(appUrlIsLocal()).toBe(false);
    delete process.env.APP_URL;
    expect(appUrlIsLocal()).toBe(true);
  });
});
