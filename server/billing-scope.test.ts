import { describe, it, expect } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { rateAgreementsInOrganization, timesheetInOrganization } from "./billing-scope";

const dialect = new PgDialect();
const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("perimetro per organizzazione (punti 10 e 11 t36)", () => {
  it("accordi: dell'utente e dell'organizzazione, o senza organizzazione (precedenti)", () => {
    const q = dialect.sqlToQuery(rateAgreementsInOrganization("u1", ORG));
    expect(q.sql).toBe('("rate_agreements"."user_id" = $1 and ("rate_agreements"."organization_id" = $2 or "rate_agreements"."organization_id" is null))');
    expect(q.params).toEqual(["u1", ORG]);
    const many = dialect.sqlToQuery(rateAgreementsInOrganization(["u1", "u2"], ORG));
    expect(many.sql).toContain('"rate_agreements"."user_id" in ($1, $2)');
    expect(many.params).toEqual(["u1", "u2", ORG]);
  });

  it("timesheet: id, utente e organizzazione (o senza organizzazione)", () => {
    const q = dialect.sqlToQuery(timesheetInOrganization("ts", { userId: "u1", organizationId: ORG }));
    expect(q.sql).toBe('("timesheets"."id" = $1 and "timesheets"."user_id" = $2 and ("timesheets"."organization_id" = $3 or "timesheets"."organization_id" is null))');
    expect(q.params).toEqual(["ts", "u1", ORG]);
  });
});
