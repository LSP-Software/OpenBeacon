import { expect, test } from "bun:test";
import { scheduledAirports } from "./update-airports.ts";

test("keeps only large and medium airports with scheduled flights and an IATA code", () => {
  const csv = [
    '"id","ident","type","name","latitude_deg","longitude_deg","scheduled_service","iata_code"',
    '1,"EGLL","large_airport","London Heathrow Airport",51.4706,-0.461941,"yes","LHR"',
    '2,"EGPH","medium_airport","Edinburgh Airport",55.950145,-3.372288,"yes","EDI"',
    '3,"EGLW","heliport","London Heliport",51.469,-0.179,"no",',
    '4,"EGKR","small_airport","Redhill Aerodrome",51.2136,-0.1386,"no","KRH"',
    '5,"XXXX","medium_airport","Closed Field, ""Old""",10,10,"no","OLD"',
    '6,"YYYY","large_airport","Pipe | Airport",10,10,"yes","PIP"',
  ].join("\n");
  expect(scheduledAirports(csv)).toEqual([
    ["EDI", "Edinburgh Airport", 55.9501, -3.3723],
    ["LHR", "London Heathrow Airport", 51.4706, -0.4619],
  ]);
});
