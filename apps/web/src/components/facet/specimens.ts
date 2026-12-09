export const specimens = [
  {
    id: "01",
    name: "Obsidian Spire",
    kind: "Intergrown cluster",
    family: "Clusters",
    description: "Seven prisms grow from a shared base. Rotate the cluster to find the smaller points tucked behind its central spire.",
    pieces: 7,
  },
  {
    id: "02",
    name: "Eclipse Core",
    kind: "Faceted solid",
    family: "Solids",
    description: "Broad, irregular planes wrap around a single dark core. A slight turn trades a bright face for a nearly black reflection.",
    pieces: 1,
  },
  {
    id: "03",
    name: "Lunar Bloom",
    kind: "Radial cluster",
    family: "Clusters",
    description: "Eleven crystalline points open around a common center. Seen from above, the outer prisms form an uneven rosette.",
    pieces: 11,
  },
  {
    id: "04",
    name: "Twin Vector",
    kind: "Paired prisms",
    family: "Arrays",
    description: "Two tapered prisms hang at slightly different angles. Turn them edge-on to see the narrow space separating the pair.",
    pieces: 2,
  },
  {
    id: "05",
    name: "Void Ring",
    kind: "Faceted loop",
    family: "Solids",
    description: "Ten cut segments trace an open center. Tilt the loop to see its faceted rim compress into a narrow band.",
    pieces: 10,
  },
  {
    id: "06",
    name: "Drift Array",
    kind: "Linear array",
    family: "Arrays",
    description: "Five detached shards follow a common diagonal. Their different depths become visible as you turn the array.",
    pieces: 5,
  },
] as const;

export type Specimen = (typeof specimens)[number];

export const specimenPicture = (id: Specimen["id"]) => `/facet/form-${id}.webp`;
export const specimenPath = (id: Specimen["id"], from?: "dashboard" | "collection") =>
  `/atlas/specimens/${id}${from ? `?from=${from}` : ""}`;
export const specimenCode = (id: Specimen["id"]) => `FC–${id}`;
