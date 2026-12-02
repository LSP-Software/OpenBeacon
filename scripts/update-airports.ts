const SOURCE = "https://davidmegginson.github.io/ourairports-data/airports.csv";
const OUTPUT = new URL("../packages/client-core/src/airportData.ts", import.meta.url);

const parseCsvLine = (line: string) => {
  const fields: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (quoted) {
      if (character === '"' && line[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ",") {
      fields.push(field);
      field = "";
    } else {
      field += character;
    }
  }
  fields.push(field);
  return fields;
};

export const scheduledAirports = (csv: string) => {
  const [header = "", ...lines] = csv.split("\n").filter((line) => line.trim() !== "");
  const columns = parseCsvLine(header);
  const column = (name: string) => columns.indexOf(name);
  const [type, name, latitude, longitude, scheduled, iata] = [
    "type",
    "name",
    "latitude_deg",
    "longitude_deg",
    "scheduled_service",
    "iata_code",
  ].map(column);
  return lines
    .map(parseCsvLine)
    .filter(
      (fields) =>
        (fields[type ?? -1] === "large_airport" || fields[type ?? -1] === "medium_airport") &&
        fields[scheduled ?? -1] === "yes" &&
        /^[A-Z]{3}$/.test(fields[iata ?? -1] ?? "") &&
        !/[|;]/.test(fields[name ?? -1] ?? ""),
    )
    .map((fields): [string, string, number, number] => [
      fields[iata ?? -1] ?? "",
      fields[name ?? -1] ?? "",
      Math.round(Number(fields[latitude ?? -1]) * 1e4) / 1e4,
      Math.round(Number(fields[longitude ?? -1]) * 1e4) / 1e4,
    ])
    .filter(([, , lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon))
    .sort((first, second) => first[0].localeCompare(second[0]));
};

if (import.meta.main) {
  const response = await fetch(Bun.argv[2] ? `file://${Bun.argv[2]}` : SOURCE);
  const airports = scheduledAirports(await response.text());
  const rows = airports.map((airport) => airport.join("|")).join(";");
  await Bun.write(OUTPUT, `export const AIRPORT_DATA =\n  ${JSON.stringify(rows)};\n`);
  console.log(`Wrote ${airports.length} airports.`);
}
