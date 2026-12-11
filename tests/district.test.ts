import { describe, expect, it } from "vitest";
import { canonicalFields, readAreaCsv } from "@/lib/area";

describe("District records from CSV", () => {
  it("maps common column names to the canonical ones", () => {
    expect(canonicalFields({ "Service Number": "12345", Name: "Harbor Group", City: "San Pedro", Status: "Active" })).toEqual({
      "Group ID": "12345",
      "Group Name": "Harbor Group",
      "Group City": "San Pedro",
      "Group Status": "Active",
    });
  });

  it("reads a CSV export, BOM and all", () => {
    const csv = "﻿GSO #,Group Name,City,District\n000123456,Wilmington Serenity,Wilmington,04\n,No Number,Carson,04\n";
    const records = readAreaCsv(csv);
    expect(records).toHaveLength(2);
    expect(records[0].fields).toMatchObject({ "Group ID": "000123456", "Group Name": "Wilmington Serenity", "Group City": "Wilmington", District: "04" });
  });
});
