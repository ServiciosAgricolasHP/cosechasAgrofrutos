import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "../../firebase";
import { CATALOG_DEFAULTS } from "../utils/harvestCombos";

// Metadata compartida por todos los pesajes: los catálogos de calidad/envase y
// los prefijos de QR. Son colecciones chicas y que casi no cambian, así que se
// leen una sola vez por sesión y se cachean acá.
//
// La traducción de códigos a etiquetas vive en utils/harvestCombos.js, que no
// depende de Firebase. Acá solo está la lectura.

let cached = null;
let inFlight = null;

async function readCatalog(name) {
  try {
    const snap = await getDoc(doc(db, "catalogs", name));
    const entries = snap.exists() ? snap.data()?.entries : null;
    return Array.isArray(entries) && entries.length ? entries : CATALOG_DEFAULTS[name];
  } catch {
    // Sin permisos o sin red: los defaults dejan la app usable con las
    // etiquetas históricas en vez de mostrar "Calidad 0 / Envase 1".
    return CATALOG_DEFAULTS[name];
  }
}

async function readPrefixes() {
  const map = new Map();
  try {
    const snap = await getDocs(collection(db, "qrPrefixes"));
    snap.forEach((d) => map.set(d.id, { id: d.id, ...d.data() }));
  } catch {
    // Sin prefijos el mapeo cae a identidad y la ubicación muestra el código
    // crudo — degradado, pero los kilos siguen siendo correctos.
  }
  return map;
}

export async function loadHarvestMeta() {
  if (cached) return cached;
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const [qualities, containers, prefixes] = await Promise.all([
      readCatalog("qualities"),
      readCatalog("containers"),
      readPrefixes(),
    ]);
    cached = { qualities, containers, prefixes };
    inFlight = null;
    return cached;
  })();
  return inFlight;
}
