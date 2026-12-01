// La consulta pública de la cosecha (`harvestLookup`, una función de TeRRa):
// el visor no lee la base, le pregunta a la función, que contesta solo lo que
// se muestra. `VITE_HARVEST_LOOKUP_URL` la apunta a otra dirección, como el
// emulador de functions.
const LOOKUP_URL =
  import.meta.env.VITE_HARVEST_LOOKUP_URL ||
  "https://us-central1-arandanos-hp.cloudfunctions.net/harvestLookup";

const MESSAGES = {
  tooManyRequests: "Demasiadas consultas seguidas. Espera un minuto e intenta de nuevo.",
  badRequest: "La búsqueda no tiene la forma de un RUT ni de un código QR.",
};
const GENERIC = "No se pudo hacer la consulta. Intenta de nuevo en un momento.";
const OFFLINE = "No se pudo conectar. Revisa la conexión e intenta de nuevo.";

// Le pide a la función lo que dicen `params` (los vacíos no se mandan) y
// devuelve su respuesta, o null si lo buscado no existe. Cualquier otro
// problema lanza un error con un mensaje para mostrar.
export async function harvestLookup(params) {
  const url = new URL(LOOKUP_URL);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
  }

  let response;
  try {
    response = await fetch(url);
  } catch {
    throw new Error(OFFLINE);
  }

  const body = await response.json().catch(() => null);
  if (response.status === 404 && body?.error === "notFound") return null;
  if (!response.ok || !body) throw new Error(MESSAGES[body?.error] || GENERIC);
  return body;
}
