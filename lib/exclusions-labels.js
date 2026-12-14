// The lists' names and official searches, for screens (no server-only imports).
export const SOURCES = {
  oig: { label: "OIG", long: "OIG exclusions (LEIE)", search: "https://exclusions.oig.hhs.gov/", confirmOn: "the OIG search" },
  sam: { label: "SAM.gov", long: "SAM.gov exclusions", search: "https://sam.gov/search/?index=ex&sfm%5Bstatus%5D%5Bis_active%5D=true", confirmOn: "SAM.gov" },
};

// "Possible OIG exclusion match for Jane Doe. Confirm on the OIG search before acting."
export function alertText(source, providerName) {
  const s = SOURCES[source];
  return `Possible ${s.label} exclusion match for ${providerName}. Confirm on ${s.confirmOn} before acting.`;
}
