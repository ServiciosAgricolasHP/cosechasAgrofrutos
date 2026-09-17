import {
  collection,
  query,
  where,
  limit,
  getDocs,
  getDoc,
  doc,
} from "firebase/firestore";
import { db } from "../../firebase";
import { loadHarvestMeta } from "./harvestCatalogs";
import {
  comboKey,
  qualityLabel,
  containerLabel,
  mapCodes,
} from "../utils/harvestCombos";

// Los pesajes viven en `harvestWeights`: una colección plana, un documento por
// pesaje, con `rut` + `dateKey` como campos. Antes eran `weightIn/{fecha}/entry/*`
// (el día era un nivel del árbol y había que leerlo del path del documento).
//
// Ojo con los dos ejes, que cambiaron de nombre Y de orden respecto del modelo
// viejo: ahí era `quality: [envase, producto]`; acá `weightProcess` es la
// calidad/producto y `weightType` el envase. Invertirlos hace que los kilos de
// Exportación salgan etiquetados como Bandejas sin que nada falle.

function normalizeRut(rut) {
  let clean = rut.replace(/\./g, "").replace(/\s/g, "").toUpperCase();
  if (!clean.includes("-") && /[0-9K]$/i.test(clean)) {
    clean = clean.slice(0, -1) + "-" + clean.slice(-1);
  }
  return clean;
}

function detectSearchType(input) {
  const cleanInput = input.replace(/[.\s]/g, "").toUpperCase();
  const rutPattern = /^\d{7,8}-[0-9K]$/i;
  const qrPattern = /^[A-Z]{2}-\d+$/i;
  if (rutPattern.test(cleanInput)) {
    return { type: "rut", value: cleanInput };
  } else if (qrPattern.test(cleanInput)) {
    return { type: "qr", value: cleanInput };
  } else {
    return { type: "rut", value: cleanInput };
  }
}

const emptyResult = (message) => ({
  error: true,
  message,
  worker: null,
  totals: [],
  locations: [],
  locationLabels: {},
  firstDate: null,
  lastDate: null,
  days: [],
});

async function findWorkerByQr(qrCode) {
  const q = query(collection(db, "worker"), where("idQr", "array-contains", qrCode));
  const snap = await getDocs(q);
  if (snap.empty) return null;
  const d = snap.docs[0];
  return { id: d.id, ...d.data() };
}

// El docId del trabajador es el rut con el que se creó y se trata como un id
// estable; el campo `rut` es el legal actual y puede divergir (típico al pasar
// de una cédula provisoria -B/-H a un rut definitivo). Por eso se busca por las
// dos vías: primero el docId, después el campo.
async function findWorkerByRut(rut) {
  const byId = await getDoc(doc(db, "worker", rut));
  if (byId.exists()) return { id: byId.id, ...byId.data() };
  const snap = await getDocs(
    query(collection(db, "worker"), where("rut", "==", rut), limit(1)),
  );
  if (snap.empty) return null;
  const d = snap.docs[0];
  return { id: d.id, ...d.data() };
}

export async function getWorkerWeightsOptimized(searchInput, dateRange = {}) {
  const { startDate, endDate } = dateRange;
  const searchType = detectSearchType(searchInput);

  let workerDoc = null;
  if (searchType.type === "qr") {
    workerDoc = await findWorkerByQr(searchType.value);
    if (!workerDoc) {
      return emptyResult(`No se encontró trabajador con código QR: ${searchType.value}`);
    }
  } else {
    const rut = normalizeRut(searchType.value);
    workerDoc = await findWorkerByRut(rut);
    if (!workerDoc) {
      return emptyResult(`No se encontró trabajador con RUT: ${rut}`);
    }
  }

  const worker = {
    rut: workerDoc.rut || workerDoc.id,
    workerId: workerDoc.id,
    name: workerDoc.name || "Unknown",
    idQr: workerDoc.idQr || [],
  };

  const meta = await loadHarvestMeta();

  // Los pesajes se guardan contra el rut que escaneó la app. Ese valor puede ser
  // el docId o el rut actual si el trabajador cambió de cédula, así que se
  // buscan los dos de una con `in` en vez de hacer dos consultas.
  const candidateRuts = [...new Set([workerDoc.id, workerDoc.rut].filter(Boolean))];
  const filters = [
    candidateRuts.length > 1
      ? where("rut", "in", candidateRuts)
      : where("rut", "==", candidateRuts[0]),
  ];
  // El rango es opcional: la pantalla filtra en el cliente para poder mostrar el
  // "rango disponible" completo. Si algún día se filtra del lado del servidor,
  // esto ya funciona (pide índice compuesto rut + dateKey).
  if (startDate) filters.push(where("dateKey", ">=", startDate));
  if (endDate) filters.push(where("dateKey", "<=", endDate));

  const weightsSnap = await getDocs(query(collection(db, "harvestWeights"), ...filters));

  const totalsMap = new Map();
  const daysMap = new Map();
  const locationCodes = new Set();
  const locationLabels = {};
  const allCombinations = new Set();

  weightsSnap.forEach((docSnap) => {
    const w = docSnap.data();
    const date = w.dateKey;
    if (!date) return;

    const prefixId = w.prefix || "N/A";
    const prefix = meta.prefixes.get(prefixId) || null;
    const { x, y } = mapCodes(prefix, w);
    const key = comboKey(x, y);
    const productName = qualityLabel(meta, x);
    const unitName = containerLabel(meta, y);
    const amount = Number(w.amount) || 0;

    locationCodes.add(prefixId);
    locationLabels[prefixId] = prefix?.label || prefixId;
    allCombinations.add(key);

    if (!totalsMap.has(key)) {
      totalsMap.set(key, { key, productCode: x, unitCode: y, productName, unitName, amount: 0, count: 0 });
    }
    const totalEntry = totalsMap.get(key);
    totalEntry.amount += amount;
    totalEntry.count++;

    if (!daysMap.has(date)) {
      daysMap.set(date, { date, totals: new Map(), entries: [], locations: new Set() });
    }
    const day = daysMap.get(date);
    if (!day.totals.has(key)) {
      day.totals.set(key, { key, productCode: x, unitCode: y, productName, unitName, amount: 0, count: 0 });
    }
    const dayTotal = day.totals.get(key);
    dayTotal.amount += amount;
    dayTotal.count++;

    day.entries.push({
      amount,
      locationCode: prefixId,
      locationLabel: prefix?.label || prefixId,
      // `supervisor` / `paid` no son parte del modelo documentado de
      // harvestWeights; se pasan si el scan los escribe y la UI los omite si no.
      supervisor: w.supervisor || "",
      paid: w.paid || false,
      quality: {
        product: productName,
        unit: unitName,
        productCode: x,
        unitCode: y,
      },
    });
    day.locations.add(prefixId);
  });

  const byCombo = (a, b) =>
    a.productCode !== b.productCode ? a.productCode - b.productCode : a.unitCode - b.unitCode;

  const round = (t) => ({ ...t, amount: Number(t.amount.toFixed(2)) });

  const totals = Array.from(totalsMap.values()).map(round).sort(byCombo);

  const days = Array.from(daysMap.values())
    .map((day) => ({
      date: day.date,
      totals: Array.from(day.totals.values()).map(round).sort(byCombo),
      entries: day.entries,
      locations: Array.from(day.locations),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    error: false,
    worker,
    totals,
    locations: Array.from(locationCodes),
    locationLabels,
    allCombinations: Array.from(allCombinations),
    firstDate: days[0]?.date || null,
    lastDate: days[days.length - 1]?.date || null,
    days,
    searchType: searchType.type,
  };
}
