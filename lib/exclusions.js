import { randomUUID } from "node:crypto";
import { unzipSync, strFromU8 } from "fflate";
import { SOURCES, alertText } from "@/lib/exclusions-labels";

// Exclusion monitoring (pedido 2026-12-13): OIG's LEIE and SAM.gov's public
// exclusions, downloaded as the files each agency publishes for that purpose —
// never scraped — and kept in cred_exclusion_records. Matching happens in the
// database (cred_check_provider_exclusion), so a new provider is checked the
// moment it is saved, against the last copy.
//
// Called a lookup or exclusion monitoring, never primary source verification:
// a name match is only ever a possible match until a person confirms it.
//
// Cron only (service role), from app/api/cron/exclusions.

export { SOURCES };

const OIG_URL = "https://oig.hhs.gov/exclusions/downloadables/UPDATED.csv";
const SAM_LIST = "https://sam.gov/api/prod/fileextractservices/v1/api/listfiles?domain=Exclusions%2FPublic%20V2&privacy=Public";
const SAM_FILE = (name) => `https://sam.gov/api/prod/fileextractservices/v1/api/download/Exclusions/Public%20V2/${encodeURIComponent(name)}?privacy=Public`;

// RFC 4180 CSV → array of rows (arrays of strings). Quoted fields, doubled
// quotes, commas and newlines inside quotes.
export function parseCsv(text) {
  const rows = [];
  const n = text.length;
  let row = [];
  let i = 0;
  while (i < n) {
    let field;
    if (text.charCodeAt(i) === 34) {
      let j = i + 1;
      field = "";
      for (;;) {
        const q = text.indexOf('"', j);
        if (q < 0) {
          field += text.slice(j);
          i = n;
          break;
        }
        field += text.slice(j, q);
        if (text.charCodeAt(q + 1) === 34) {
          field += '"';
          j = q + 2;
        } else {
          i = q + 1;
          break;
        }
      }
    } else {
      let j = i;
      while (j < n) {
        const c = text.charCodeAt(j);
        if (c === 44 || c === 10 || c === 13) break;
        j++;
      }
      field = text.slice(i, j);
      i = j;
    }
    row.push(field);
    if (text.charCodeAt(i) === 44) {
      i++;
      if (i === n) row.push("");
      continue;
    }
    if (text.charCodeAt(i) === 13) i++;
    if (text.charCodeAt(i) === 10) i++;
    if (row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
  }
  if (row.length) rows.push(row);
  return rows;
}

const clean = (s) => {
  const v = String(s ?? "").trim();
  return v && v.toUpperCase() !== "NULL" ? v : null;
};
const npiOf = (s) => (/^\d{10}$/.test(String(s ?? "").trim()) && !/^0+$/.test(String(s).trim()) ? String(s).trim() : null);
// "20200319" or "2024-10-09" → "2020-03-19"; zeros → null.
function dateOf(s) {
  const v = String(s ?? "").trim();
  if (/^\d{8}$/.test(v) && v !== "00000000") return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
  return m ? `${m[3]}-${m[1]}-${m[2]}` : null;
}

// LEIE: individuals only (a business has no first/last name).
export function oigRows(text) {
  const [head, ...rows] = parseCsv(text);
  const at = (name) => head.indexOf(name);
  const I = { last: at("LASTNAME"), first: at("FIRSTNAME"), mid: at("MIDNAME"), general: at("GENERAL"), spec: at("SPECIALTY"), upin: at("UPIN"), npi: at("NPI"), city: at("CITY"), state: at("STATE"), type: at("EXCLTYPE"), date: at("EXCLDATE") };
  if (Object.values(I).some((i) => i < 0)) throw new Error("LEIE: unexpected columns " + head.join(","));
  return rows
    .filter((r) => clean(r[I.last]) && clean(r[I.first]))
    .map((r) => ({
      last_name: clean(r[I.last]),
      first_name: clean(r[I.first]),
      middle_name: clean(r[I.mid]),
      npi: npiOf(r[I.npi]),
      city: clean(r[I.city]),
      state: clean(r[I.state]),
      description: [clean(r[I.general]), clean(r[I.spec])].filter(Boolean).join(" · ") || null,
      excl_type: clean(r[I.type]),
      excl_date: dateOf(r[I.date]),
      ref: clean(r[I.upin]),
    }));
}

// SAM.gov public extract: active individual records only.
export function samRows(text) {
  const [head, ...rows] = parseCsv(text);
  const at = (name) => head.indexOf(name);
  const I = { cls: at("Classification"), first: at("First"), mid: at("Middle"), last: at("Last"), city: at("City"), state: at("State / Province"), agency: at("Excluding Agency"), type: at("Exclusion Type"), active: at("Active Date"), status: at("Record Status"), sam: at("SAM Number"), npi: at("NPI") };
  if (Object.values(I).some((i) => i < 0)) throw new Error("SAM: unexpected columns " + head.join(","));
  return rows
    .filter((r) => r[I.cls] === "Individual" && clean(r[I.last]) && clean(r[I.first]) && (!clean(r[I.status]) || r[I.status] === "Active"))
    .map((r) => ({
      last_name: clean(r[I.last]),
      first_name: clean(r[I.first]),
      middle_name: clean(r[I.mid]),
      npi: npiOf(r[I.npi]),
      city: clean(r[I.city]),
      state: clean(r[I.state]),
      description: clean(r[I.agency]),
      excl_type: clean(r[I.type]),
      excl_date: dateOf(r[I.active]),
      ref: clean(r[I.sam]),
    }));
}

async function load(admin, source, rows, { fileName, fileDate }) {
  const batch = randomUUID();
  const SIZE = 2000;
  const chunks = [];
  for (let i = 0; i < rows.length; i += SIZE) chunks.push(rows.slice(i, i + SIZE));
  // Four requests at a time: fast enough, gentle on the database.
  for (let i = 0; i < chunks.length; i += 4) {
    await Promise.all(
      chunks.slice(i, i + 4).map(async (chunk) => {
        const { error } = await admin.from("cred_exclusion_records").insert(chunk.map((r) => ({ ...r, source, batch })));
        if (error) throw new Error(`${source} insert: ${error.message}`);
      })
    );
  }
  const { error } = await admin.rpc("cred_finish_exclusion_import", { p_source: source, p_batch: batch, p_file_name: fileName, p_file_date: fileDate, p_rows: rows.length });
  if (error) throw new Error(`${source} finish: ${error.message}`);
  return rows.length;
}

async function current(admin, source) {
  const { data } = await admin.from("cred_exclusion_lists").select("file_name, file_date, row_count, imported_at").eq("source", source).maybeSingle();
  return data;
}

// The whole LEIE file, whenever OIG has published a new one (monthly).
export async function refreshOig(admin, { force = false } = {}) {
  const head = await fetch(OIG_URL, { method: "HEAD", signal: AbortSignal.timeout(20000) });
  if (!head.ok) throw new Error(`LEIE HEAD ${head.status}`);
  const modified = new Date(head.headers.get("last-modified") ?? Date.now());
  const fileName = `UPDATED.csv@${modified.toISOString()}`;
  const have = await current(admin, "oig");
  if (!force && have?.file_name === fileName) return { source: "oig", skipped: "unchanged", file: fileName };
  const res = await fetch(OIG_URL, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`LEIE GET ${res.status}`);
  const rows = oigRows(await res.text());
  if (rows.length < 10000) throw new Error(`LEIE looks truncated (${rows.length} rows)`);
  const n = await load(admin, "oig", rows, { fileName, fileDate: modified.toISOString().slice(0, 10) });
  return { source: "oig", imported: n, file: fileName };
}

// SAM.gov's newest daily public extract.
export async function refreshSam(admin, { force = false } = {}) {
  const list = await fetch(SAM_LIST, { signal: AbortSignal.timeout(30000) });
  if (!list.ok) throw new Error(`SAM list ${list.status}`);
  const names = ((await list.json())?._embedded?.customS3ObjectSummaryList ?? [])
    .map((x) => x.displayKey)
    .filter((k) => /^SAM_Exclusions_Public_Extract_V2_\d{5}\.ZIP$/i.test(k))
    .sort();
  const fileName = names.at(-1);
  if (!fileName) throw new Error("SAM: no extract listed");
  const have = await current(admin, "sam");
  if (!force && have?.file_name === fileName) return { source: "sam", skipped: "unchanged", file: fileName };
  const res = await fetch(SAM_FILE(fileName), { signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`SAM GET ${res.status}`);
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()), { filter: (f) => /\.csv$/i.test(f.name) });
  const csv = Object.values(files)[0];
  if (!csv) throw new Error("SAM: no CSV in the extract");
  const rows = samRows(strFromU8(csv));
  if (rows.length < 10000) throw new Error(`SAM extract looks truncated (${rows.length} rows)`);
  // Julian date in the name: _26347 = 2026, day 347.
  const m = /_(\d{2})(\d{3})\.ZIP$/i.exec(fileName);
  const fileDate = m ? new Date(Date.UTC(2000 + Number(m[1]), 0, Number(m[2]))).toISOString().slice(0, 10) : null;
  const n = await load(admin, "sam", rows, { fileName, fileDate });
  return { source: "sam", imported: n, file: fileName };
}

// Every active provider against both lists. Returns the newly flagged.
export async function checkAll(admin, { orgId = null } = {}) {
  const out = [];
  for (const source of Object.keys(SOURCES)) {
    const { data, error } = await admin.rpc("cred_check_all_exclusions", { p_source: source, p_org_id: orgId });
    if (error) throw new Error(`check ${source}: ${error.message}`);
    out.push(...(data ?? []).map((r) => ({ ...r, source })));
  }
  return out;
}

export { alertText };
