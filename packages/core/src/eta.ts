import type { City } from "./domain.js";

export interface LatLng {
  lat: number;
  lng: number;
}

/** Default delivery point for users who only gave a city (e.g. eval-token users). */
export const CITY_CENTRES: Record<City, LatLng> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

const EARTH_RADIUS_KM = 6371;
/** Average rider speed in city traffic. */
export const RIDER_KMPH = 20;
/** Pickup + handover overhead added to every trip. */
export const HANDOVER_MINUTES = 5;

export function haversineKm(a: LatLng, b: LatLng): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

export function travelMinutes(from: LatLng, to: LatLng): number {
  return Math.round((haversineKm(from, to) / RIDER_KMPH) * 60) + HANDOVER_MINUTES;
}

/** Delivery ETA = prep time (slowest item) + distance-based travel time. */
export function etaMinutes(prepMinutes: number, restaurant: LatLng, user: LatLng): number {
  return prepMinutes + travelMinutes(restaurant, user);
}
