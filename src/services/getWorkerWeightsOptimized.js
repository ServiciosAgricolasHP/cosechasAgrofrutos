import { harvestLookup } from "./harvestLookup";
import {
  CATALOG_DEFAULTS,
  comboKey,
  qualityLabel,
  containerLabel,
  mapCodes,
} from "../utils/harvestCombos";

// Los pesajes de una persona, agrupados por día y por combinación de calidad y
// envase. Los trae la consulta pública `harvestLookup` (`./harvestLookup.js`),
// con la faena y los catálogos para nombrarlos.
//
// `weightProcess` es la calidad/producto y `weightType` el envase: invertirlos
// hace que los kilos de Exportación salgan etiquetados como Bandejas sin que
// nada falle.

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
  const qrPattern = /^[A-Z]{1,5}-\d{1,10}$/i;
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

export async function getWorkerWeightsOptimized(searchInput, dateRange = {}) {
  const { startDate, endDate } = dateRange;
  const searchType = detectSearchType(searchInput);
  const value = searchType.type === "qr" ? searchType.value : normalizeRut(searchType.value);

  // La función busca la ficha por su id o por su RUT legal, que difieren al
  // pasar de una cédula provisoria (-B/-H) al RUT definitivo, y trae los
  // pesajes de los dos. El rango es opcional: sin él vienen todos, y la
  // pantalla filtra en el cliente para mostrar el "rango disponible" completo.
  const found = await harvestLookup({
    [searchType.type]: value,
    from: startDate,
    to: endDate,
  });
  if (!found) {
    return emptyResult(
      searchType.type === "qr"
        ? `No se encontró trabajador con código QR: ${value}`
        : `No se encontró trabajador con RUT: ${value}`,
    );
  }

  const worker = {
    rut: found.worker.rut,
    name: found.worker.name || "Sin nombre",
    idQr: found.worker.idQr || [],
  };

  // Sin catálogos en la base quedan las etiquetas históricas, en vez de
  // "Calidad 0 / Envase 1".
  const meta = {
    qualities: found.catalogs?.qualities?.length ? found.catalogs.qualities : CATALOG_DEFAULTS.qualities,
    containers: found.catalogs?.containers?.length ? found.catalogs.containers : CATALOG_DEFAULTS.containers,
    prefixes: new Map(Object.entries(found.prefixes || {})),
  };

  const totalsMap = new Map();
  const daysMap = new Map();
  const locationCodes = new Set();
  const locationLabels = {};
  const allCombinations = new Set();

  found.weights.forEach((w) => {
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
    // La función corta en un máximo de pesajes por consulta; con un rango más
    // corto vienen todos.
    truncated: !!found.truncated,
  };
}
