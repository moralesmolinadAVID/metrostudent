// Pega aquí tu API key de Google Maps (ver LEEME.md).
// Debe tener habilitadas: Maps JavaScript API, Routes API y Places API (New).
window.METROSTUDENT_CONFIG = {
  GOOGLE_MAPS_API_KEY: "AIzaSyAgSnIPGs8ymdQF_f3daQVxFRwKpMic22U",
  // Servidor en la nube (Supabase): alertas reales, invitaciones y notificaciones push.
  // Déjalo vacío ("") para usar el servidor local server.py.
  API_URL: "https://liemydtvbazelyyknyzb.supabase.co/functions/v1/api",
  // Cada cuántos segundos se revisa el estado del Metro
  INTERVALO_SEGUNDOS: 15,
};
