/**
 * ESTILOS LIMPOS DA CASA PARA O GOOGLE MAPS — sem marca/estilo do Fleetbase.
 *
 * Valores da direção de design F0 (§2.2): claro #f1f0ec / escuro #17191b, vias,
 * água, parque e rótulos neutros; sem POIs comerciais. Em F1 o mesmo conjunto
 * vira Map ID/estilo no console Google Cloud; aqui fica o estilo inline da POC.
 */
export const ESTILO_GOOGLE_CLARO = [
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "landscape", elementType: "geometry", stylers: [{ color: "#f1f0ec" }] },
  { featureType: "landscape.manipulation", elementType: "geometry", stylers: [{ color: "#e8e5de" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#e4eadf" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#ffffff" }] },
  { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: "#f7f1dc" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#f7f1dc" }] },
  { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: "#525252" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#d6e4ea" }] },
  { featureType: "administrative", elementType: "labels.text.fill", stylers: [{ color: "#525252" }] },
];

export const ESTILO_GOOGLE_ESCURO = [
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "landscape", elementType: "geometry", stylers: [{ color: "#17191b" }] },
  { featureType: "landscape.manipulation", elementType: "geometry", stylers: [{ color: "#202326" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#1a241c" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#282b2e" }] },
  { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: "#3b362b" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#3b362b" }] },
  { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: "#a8a8a8" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#16262d" }] },
  { featureType: "administrative", elementType: "labels.text.fill", stylers: [{ color: "#a8a8a8" }] },
];
