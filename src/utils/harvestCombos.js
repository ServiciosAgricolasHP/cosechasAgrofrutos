// Traducción de un pesaje crudo de `harvestWeights` a (calidad, envase) con sus
// etiquetas. Sin dependencias de Firebase a propósito: es lógica pura y se puede
// ejercitar con node sin levantar la app.

// Los catálogos preservan la convención numérica de la app de scan, así que el
// mapeo por defecto es identidad. Estos valores son el espejo de
// CATALOG_DEFAULTS en adminAgrofrutos/src/services/catalogsService.js y solo se
// usan si no se pudo leer `catalogs` desde Firestore.
export const CATALOG_DEFAULTS = {
  qualities: [
    { value: 0, label: "Exportación" },
    { value: 1, label: "IQF" },
    { value: 2, label: "Repaso" },
  ],
  containers: [
    { value: 0, label: "kilo" },
    { value: 1, label: "bandeja" },
    { value: 2, label: "capacho" },
    { value: 3, label: "saco" },
  ],
};

export const comboKey = (x, y) => `${x}_${y}`;

export const qualityLabel = (meta, x) =>
  (meta?.qualities || []).find((q) => q.value === x)?.label || `Calidad ${x}`;

export const containerLabel = (meta, y) =>
  (meta?.containers || []).find((c) => c.value === y)?.label || `Envase ${y}`;

// `weightProcess` es la calidad/producto y `weightType` el envase. En el modelo
// viejo (`weightIn/{fecha}/entry`) era un array `quality: [envase, producto]`,
// o sea con los ejes AL REVÉS: confundirlos no rompe nada, solo etiqueta los
// kilos de Exportación como Bandejas.
//
// El remapeo es POR PREFIJO: un trabajador que pesó en dos faenas puede traer
// dos convenciones distintas en la misma consulta, así que cada pesaje se mapea
// con el prefijo que lo originó, nunca con uno global. Sin `qualityMap` /
// `containerMap` el mapeo es identidad.
export function mapCodes(prefix, weight) {
  const x = prefix?.qualityMap?.[String(weight?.weightProcess)] ?? weight?.weightProcess;
  const y = prefix?.containerMap?.[String(weight?.weightType)] ?? weight?.weightType;
  return { x: Number(x) || 0, y: Number(y) || 0 };
}
