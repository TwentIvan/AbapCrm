import { describe, expect, it } from "vitest";
import {
  createRateCounter,
  generateApiToken,
  hashApiToken,
  isDeniedForToken,
  readBearerApiToken,
} from "./api-tokens";

describe("generateApiToken", () => {
  it("produce un token nel formato atteso", () => {
    const { token } = generateApiToken();
    expect(token).toMatch(/^thu_[A-Za-z0-9_-]{43}$/);
  });

  it("calcola hash e prefisso coerenti", () => {
    const { token, hash, prefix } = generateApiToken();
    expect(hash).toBe(hashApiToken(token));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(prefix).toBe(token.slice(4, 12));
  });

  it("produce token diversi a ogni chiamata", () => {
    expect(generateApiToken().token).not.toBe(generateApiToken().token);
  });
});

describe("readBearerApiToken", () => {
  const { token } = generateApiToken();

  it("restituisce il token per un header Bearer valido", () => {
    expect(readBearerApiToken("Bearer " + token)).toBe(token);
  });

  it.each([
    undefined,
    "Bearer abc",
    "Basic " + token,
    "Bearer thu_short",
    "bearer " + token,
  ])("restituisce null per %s", (header) => {
    expect(readBearerApiToken(header)).toBeNull();
  });
});

describe("isDeniedForToken", () => {
  it.each([
    ["GET", "/api/ai/models"],
    ["GET", "/api/ai"],
    ["POST", "/api/organizations"],
    ["PATCH", "/api/mcp/catalog/5"],
    ["POST", "/api/mcp/catalog/sync"],
    ["GET", "/api/hubup/jobs/next"],
    ["POST", "/api/hubup/jobs/abc/result"],
    ["POST", "/api/hubup/discovery/inventory"],
    ["GET", "/api/sap-systems/abc/credentials/active"],
    ["GET", "/api/vpn-credentials/5"],
    ["DELETE", "/api/account/api-tokens/3"],
    ["GET", "/api/account/api-tokens/3/writes"],
    ["POST", "/api/logout"],
    ["GET", "/API/AI/models"],
    ["GET", "/Api/Sap-Systems/x/Credentials"],
    ["POST", "/api/customer-invoices/abc/issue"],
    ["POST", "/api/customer-invoices/abc/cancel"],
    ["POST", "/API/Customer-Invoices/abc/Issue/"],
    ["POST", "/api/timesheets/abc/approve"],
    ["POST", "/api/timesheets/abc/reject"],
    ["POST", "/api/timesheets/abc/reopen"],
    ["POST", "/api/time-entries/approval"],
  ])("vieta %s %s", (method, path) => {
    expect(isDeniedForToken(method, path)).toBe(true);
  });

  it.each([
    ["GET", "/api/ai-learning-patterns"],
    ["GET", "/api/organizations"],
    ["GET", "/api/mcp/catalog"],
    ["GET", "/api/sap-systems/abc"],
    ["GET", "/api/projects"],
    ["POST", "/api/comments"],
    ["GET", "/api/email-training-selections"],
    ["GET", "/api/user"],
    ["GET", "/API/Projects"],
    ["GET", "/api/customer-invoices"],
    ["GET", "/api/customer-invoices/schedule"],
    ["POST", "/api/customer-invoices"],
    ["PUT", "/api/customer-invoices/abc"],
    ["POST", "/api/customer-invoices/abc/payments"],
    ["GET", "/api/time-entries/billability"],
    ["PUT", "/api/time-entries/abc"],
    ["GET", "/api/projects/abc/financials"],
    ["GET", "/api/projects/batch-financials"],
    ["GET", "/api/resource-planner"],
    ["GET", "/api/resource-planner/earliest-start"],
    ["GET", "/api/projects/abc/plan"],
    ["POST", "/api/task-dependencies"],
    ["POST", "/api/projects/abc/baselines"],
    ["POST", "/api/resource-time-off"],
    ["POST", "/api/organization-holidays/national"],
    ["PUT", "/api/resource-allocations/abc"],
  ])("ammette %s %s", (method, path) => {
    expect(isDeniedForToken(method, path)).toBe(false);
  });
});

describe("createRateCounter", () => {
  it("limita per chiave a finestra fissa", () => {
    const counter = createRateCounter(2, 60000);
    expect(counter.consume("a", 0)).toBe(true);
    expect(counter.consume("a", 0)).toBe(true);
    expect(counter.consume("a", 0)).toBe(false);
    expect(counter.consume("b", 0)).toBe(true);
    expect(counter.consume("a", 60001)).toBe(true);
  });
});
