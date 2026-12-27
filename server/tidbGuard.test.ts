import { describe, expect, it } from "vitest";
import { joinSubquery } from "./_core/tidbGuard";

describe("SQL that TiDB refuses", () => {
  it("finds a subquery inside ON, however it is written", () => {
    for (const on of ["b.id = a.id and exists (select 1 from c)", "(b.id = a.id and (b.x is null or NOT EXISTS (\n SELECT 1 from c)))", "b.id = (select max(id) from c)"])
      expect(joinSubquery(`select 1 from a inner join b on ${on} where a.id = 1`)).toContain("on ");
  });
  it("allows subqueries everywhere else", () => {
    expect(joinSubquery("select (select 1), 'join x on (select' from a left join b on b.id = a.id where exists (select 1 from c join d on d.id = c.id) order by a.id")).toBeNull();
    expect(joinSubquery("select 1 from a join (select id from b) t on t.id = a.id where t.id in (select 2)")).toBeNull();
    expect(joinSubquery("select 1 from a join b on b.id = coalesce(a.id, 0) for update")).toBeNull();
  });
});
